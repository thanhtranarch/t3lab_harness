"""OCR for scanned drawing sheets (docs/architecture.md 2.7 and 8.1).

Large sheets (A1, A0) are rendered at full resolution and cut into overlapping
tiles for text detection, so small notes stay readable while memory stays low.
Boxes of one text line that a tile edge cut in two are joined again, then each
line is read from the full page image.

Coordinates returned are PDF points of the page as shown (rotation applied,
origin top left, y down), the same space as the Core's text layer and the viewer.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pypdfium2 as pdfium

from .threads import default_threads

DEFAULT_DPI = 200
TILE = 1600
OVERLAP = 320
#: Detection works on a copy at this scale; reading uses the full image.
DET_SCALE = 0.6
#: Largest rendered side in pixels; an A0 sheet at 200 dpi is about 9400 px.
MAX_SIDE = 14000


@dataclass
class Box:
    x0: float
    y0: float
    x1: float
    y1: float
    score: float = 1.0

    @property
    def w(self) -> float:
        return self.x1 - self.x0

    @property
    def h(self) -> float:
        return self.y1 - self.y0


def _models_dir() -> Path:
    import rapidocr

    return Path(rapidocr.__file__).parent / "models"


_engine: Any = None


def engine() -> Any:
    """RapidOCR with the models inside the wheel, so it never downloads anything."""
    global _engine
    if _engine is None:
        from rapidocr import RapidOCR

        m = _models_dir()
        _engine = RapidOCR(
            params={
                "Global.log_level": "error",
                # ONNX Runtime would use every logical core; see threads.py.
                "EngineConfig.onnxruntime.intra_op_num_threads": default_threads("ocr"),
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
                "Det.model_path": str(m / "PP-OCRv6_det_small.onnx"),
                "Rec.model_path": str(m / "PP-OCRv6_rec_small.onnx"),
                "Cls.model_path": str(m / "ch_ppocr_mobile_v2.0_cls_mobile.onnx"),
                # PaddleOCR's own detection pre-processing. With the 0.5 default, text in
                # tiles with heavy wall lines and large empty rooms is often missed.
                "Det.mean": [0.485, 0.456, 0.406],
                "Det.std": [0.229, 0.224, 0.225],
            }
        )
    return _engine


def tiles(width: int, height: int, size: int = TILE, overlap: int = OVERLAP) -> list[tuple[int, int, int, int]]:
    """Overlapping tiles (x0, y0, x1, y1) that cover the image; the last row and column end at the edge."""

    def starts(total: int) -> list[int]:
        if total <= size:
            return [0]
        step = size - overlap
        out = list(range(0, total - size, step))
        out.append(total - size)
        return out

    return [(x, y, min(x + size, width), min(y + size, height)) for y in starts(height) for x in starts(width)]


def _same_line(a: Box, b: Box) -> bool:
    """Two pieces of one horizontal line: they overlap or touch, at about the same height."""
    if a.w < a.h or b.w < b.h:  # vertical text is not joined
        return False
    v = min(a.y1, b.y1) - max(a.y0, b.y0)
    if v < 0.6 * min(a.h, b.h):
        return False
    gap = max(a.x0, b.x0) - min(a.x1, b.x1)
    return gap <= 0.15 * min(a.h, b.h)


def _covers(a: Box, b: Box) -> bool:
    """Most of the smaller box lies inside the other: the same text found twice."""
    ix = min(a.x1, b.x1) - max(a.x0, b.x0)
    iy = min(a.y1, b.y1) - max(a.y0, b.y0)
    if ix <= 0 or iy <= 0:
        return False
    return ix * iy >= 0.6 * min(a.w * a.h, b.w * b.h)


def merge_boxes(boxes: list[Box]) -> list[Box]:
    """Joins pieces of one line and drops duplicates from overlapping tiles."""
    out = sorted(boxes, key=lambda b: (b.y0, b.x0))
    changed = True
    while changed:
        changed = False
        merged: list[Box] = []
        for b in out:
            for m in merged:
                if _covers(m, b) or _same_line(m, b):
                    m.x0, m.y0 = min(m.x0, b.x0), min(m.y0, b.y0)
                    m.x1, m.y1 = max(m.x1, b.x1), max(m.y1, b.y1)
                    m.score = max(m.score, b.score)
                    changed = True
                    break
            else:
                merged.append(Box(b.x0, b.y0, b.x1, b.y1, b.score))
        out = merged
    return sorted(out, key=lambda b: (b.y0, b.x0))


def detect(img: np.ndarray, det_scale: float = DET_SCALE) -> list[Box]:
    """Text boxes of a BGR image, tile by tile, in image pixels.

    Detection runs on a reduced copy (text only has to be found, not read), which
    cuts the number of tiles about three times; lines are read later at full size.
    """
    import cv2

    eng = engine()
    small = cv2.resize(img, None, fx=det_scale, fy=det_scale, interpolation=cv2.INTER_AREA) if det_scale != 1 else img
    h, w = small.shape[:2]
    found: list[Box] = []
    for x0, y0, x1, y1 in tiles(w, h):
        part = np.ascontiguousarray(small[y0:y1, x0:x1])
        if part.size == 0 or float(part.min()) > 200:  # blank paper: nothing to find
            continue
        # RapidOCR keeps these flags from the last call, so always give all three.
        r = eng(part, use_det=True, use_cls=False, use_rec=False)
        if r.boxes is None:
            continue
        for quad in r.boxes:
            q = np.asarray(quad, dtype=float) + (x0, y0)
            q /= det_scale
            found.append(Box(q[:, 0].min(), q[:, 1].min(), q[:, 0].max(), q[:, 1].max()))
    return merge_boxes(found)


def recognize(img: np.ndarray, box: Box) -> tuple[str, float]:
    """Reads one line from the full image; tall boxes are vertical text and are turned first."""
    pad = max(2, int(box.h * 0.12)) if box.w >= box.h else max(2, int(box.w * 0.12))
    h, w = img.shape[:2]
    crop = img[max(0, int(box.y0) - pad) : min(h, int(box.y1) + pad), max(0, int(box.x0) - pad) : min(w, int(box.x1) + pad)]
    if crop.size == 0:
        return "", 0.0
    if crop.shape[0] > crop.shape[1] * 1.5:
        crop = np.ascontiguousarray(np.rot90(crop, 1))  # bottom-to-top text, the usual way on drawings
    r = engine()(crop, use_det=False, use_cls=True, use_rec=True)
    txts = r.txts or ()
    scores = r.scores or ()
    if not txts:
        return "", 0.0
    return " ".join(t.strip() for t in txts if t.strip()), float(min(scores)) if scores else 0.0


def render(path: str, page: int, dpi: int = DEFAULT_DPI) -> tuple[np.ndarray, float, float, float]:
    """Page as a BGR image, its size in points as shown, and pixels per point."""
    pdf = pdfium.PdfDocument(path)
    try:
        if page < 1 or page > len(pdf):
            raise ValueError(f"page {page} is outside 1..{len(pdf)}")
        p = pdf[page - 1]
        w, h = p.get_size()  # already as shown: pdfium applies /Rotate
        scale = min(dpi / 72, MAX_SIDE / max(w, h))
        img = np.asarray(p.render(scale=scale).to_pil().convert("RGB"))[:, :, ::-1]
        return np.ascontiguousarray(img), float(w), float(h), scale
    finally:
        pdf.close()


def read_crop(crop: np.ndarray, cls: bool = False) -> list[Any]:
    """Every line of a small crop (a table cell, a turned table): detection, angle and reading in one call."""
    from .scan_tables import TextBox

    if crop.size == 0:
        return []
    pad = 12
    framed = np.full((crop.shape[0] + 2 * pad, crop.shape[1] + 2 * pad, *crop.shape[2:]), 255, dtype=crop.dtype)
    framed[pad : pad + crop.shape[0], pad : pad + crop.shape[1]] = crop
    r = engine()(framed, use_det=True, use_cls=cls, use_rec=True)
    out = []
    for quad, txt, score in zip(r.boxes if r.boxes is not None else [], r.txts or (), r.scores or ()):
        if not str(txt).strip():
            continue
        q = np.asarray(quad, dtype=float) - pad
        out.append(TextBox(q[:, 0].min(), q[:, 1].min(), q[:, 0].max(), q[:, 1].max(), str(txt).strip(), float(score)))
    return out


#: Lines below this score are left out of the page text, but table cells keep them (with their low score).
TABLE_MIN_SCORE = 0.3


def ocr_page(path: str, page: int, dpi: int = DEFAULT_DPI, min_score: float = 0.5, tables: bool = True) -> dict[str, Any]:
    t0 = time.perf_counter()
    img, width, height, scale = render(path, page, dpi)
    items = []
    lines = []
    for b in detect(img):
        text, score = recognize(img, b)
        if text and score >= TABLE_MIN_SCORE:
            lines.append((b, text, score))
        if not text or score < min_score:
            continue
        r = lambda v: round(v / scale, 2)  # noqa: E731
        items.append({"str": text, "x": r(b.x0), "y": r(b.y0), "w": r(b.w), "h": r(b.h), "conf": round(score, 3)})
    out: dict[str, Any] = {"page": page, "width": round(width, 2), "height": round(height, 2), "dpi": round(scale * 72), "items": items}
    if tables:
        t1 = time.perf_counter()
        out["tables"] = page_tables(img, [(b.x0, b.y0, b.x1, b.y1, text, score) for b, text, score in lines], scale)
        out["tablesMs"] = int((time.perf_counter() - t1) * 1000)
    out["ms"] = int((time.perf_counter() - t0) * 1000)
    return out


def page_tables(img: np.ndarray, lines: list[tuple[float, float, float, float, str, float]], scale: float) -> list[dict[str, Any]]:
    """Stage 1 of scanned tables (scan_tables.py) on a rendered page; boxes in pixels, result in points."""
    from .scan_tables import TextBox, find_tables, to_json

    boxes = [TextBox(x0, y0, x1, y1, text, score) for x0, y0, x1, y1, text, score in lines]
    return [to_json(t, i + 1, scale) for i, t in enumerate(find_tables(img, boxes, scale * 72, read_crop))]


def scan_tables(path: str, page: int, items: list[dict[str, Any]] | None = None, dpi: int = DEFAULT_DPI) -> dict[str, Any]:
    """Tables of one page. With `items` (OCR lines in points, from an earlier ocr_page) the page is not read again."""
    if items is None:
        r = ocr_page(path, page, dpi)
        return {"page": page, "tables": r.get("tables", []), "ms": r["ms"]}
    t0 = time.perf_counter()
    img, _w, _h, scale = render(path, page, dpi)
    lines = [(i["x"] * scale, i["y"] * scale, (i["x"] + i["w"]) * scale, (i["y"] + i["h"]) * scale, str(i["str"]), float(i.get("conf", 1.0))) for i in items]
    return {"page": page, "tables": page_tables(img, lines, scale), "ms": int((time.perf_counter() - t0) * 1000)}


def table_crop(path: str, page: int, box: dict[str, float], max_side: int = 1568, max_bytes: int = 4_000_000, pad: float = 6.0) -> dict[str, Any]:
    """A table's area of the page as an image for a vision model: at most `max_side` pixels on the
    long side (the provider's limit) and `max_bytes` (PNG, else JPEG at falling quality)."""
    import base64
    import io

    pdf = pdfium.PdfDocument(path)
    try:
        if page < 1 or page > len(pdf):
            raise ValueError(f"page {page} is outside 1..{len(pdf)}")
        p = pdf[page - 1]
        w, h = p.get_size()
        x0, y0 = max(0.0, box["x"] - pad), max(0.0, box["y"] - pad)
        x1, y1 = min(w, box["x"] + box["w"] + pad), min(h, box["y"] + box["h"] + pad)
        # 200 dpi is enough to read; smaller when the long side would pass the limit.
        scale = min(DEFAULT_DPI / 72, max_side / max(1.0, max(x1 - x0, y1 - y0)))
        full = p.render(scale=scale).to_pil().convert("RGB")
    finally:
        pdf.close()
    img = full.crop((int(x0 * scale), int(y0 * scale), int(x1 * scale), int(y1 * scale)))
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    media = "image/png"
    quality = 90
    while buf.tell() > max_bytes and quality >= 40:
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality)
        media = "image/jpeg"
        quality -= 15
    if buf.tell() > max_bytes:
        raise ValueError(f"The table image is larger than {max_bytes} bytes even as JPEG")
    return {"mediaType": media, "data": base64.b64encode(buf.getvalue()).decode("ascii"), "width": img.width, "height": img.height}
