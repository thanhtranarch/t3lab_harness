"""Synthetic scanned tables with known contents, for the stage 1 tests and the accuracy numbers.

Each fixture is an A4 page at 200 dpi saved as an image-only PDF (a scan: no text layer), with a
title and a paragraph around the table so the detector has to keep them out. Contents: Vietnamese
with diacritics, numbers with units, merged headers. Some pages get scan damage (noise, blur, a
small rotation) or are turned by 90 degrees.

    uv run python tests/scan_fixtures.py OUT_DIR    # writes the PDFs and truth.json there
"""

from __future__ import annotations

import json
import random
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFilter, ImageFont

DPI = 200
PAGE = (1654, 2339)  # A4 at 200 dpi
FONTS = {
    False: ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf"],
    True: ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "C:/Windows/Fonts/arialbd.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"],
}


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    for p in FONTS[bold]:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def has_unicode_font() -> bool:
    return any(Path(p).exists() for p in FONTS[False])


@dataclass
class TCell:
    r: int
    c: int
    text: str
    rs: int = 1
    cs: int = 1


@dataclass
class Fixture:
    name: str
    rows: int
    cols: int
    cells: list[TCell]
    header_rows: int
    ruled: bool = True
    col_w: list[int] = field(default_factory=list)
    row_h: int = 70
    noise: bool = False
    skew: float = 0.0
    turned: bool = False
    bold_header: bool = False
    #: Filled by render(): the table's box and each cell's box in page pixels.
    box: tuple[int, int, int, int] = (0, 0, 0, 0)
    cell_boxes: dict[tuple[int, int], tuple[int, int, int, int]] = field(default_factory=dict)


def _grid(rows: list[list[str]]) -> list[TCell]:
    return [TCell(r, c, t) for r, row in enumerate(rows) for c, t in enumerate(row) if t]


def fixtures() -> list[Fixture]:
    rooms = [
        TCell(0, 0, "STT", rs=2), TCell(0, 1, "Tên phòng", rs=2), TCell(0, 2, "Kích thước (mm)", cs=2), TCell(0, 4, "Diện tích", rs=2),
        TCell(1, 2, "Dài"), TCell(1, 3, "Rộng"),
        *[TCell(r + 2, c, t) for r, row in enumerate([
            ["1", "Phòng khách", "4500", "3600", "16,2 m²"],
            ["2", "Phòng ngủ 1", "3600", "3300", "11,9 m²"],
            ["3", "Bếp", "3000", "2400", "7,2 m²"],
            ["4", "Vệ sinh", "2100", "1500", "3,2 m²"],
            ["5", "Hành lang", "6000", "1200", "7,2 m²"],
        ]) for c, t in enumerate(row)],
    ]
    doors = _grid([
        ["Ký hiệu", "Kích thước", "Vật liệu", "Chống cháy"],
        ["D-101", "900 x 2100", "Gỗ", "EI 60"],
        ["D-102", "1000 x 2100", "Thép", "EI 30"],
        ["D-103", "800 x 2100", "Nhôm kính", "-"],
        ["D-104", "1200 x 2400", "Thép", "EI 90"],
        ["D-105", "750 x 2000", "Gỗ", "-"],
    ])
    windows = _grid([
        ["Mark", "Width", "Height", "Sill", "Glass"],
        ["W-01", "1200 mm", "1500 mm", "900 mm", "6 mm"],
        ["W-02", "600 mm", "600 mm", "1800 mm", "4 mm"],
        ["W-03", "2400 mm", "1500 mm", "900 mm", "8 mm"],
        ["W-04", "900 mm", "1200 mm", "1050 mm", "6 mm"],
    ])
    loads = [
        TCell(0, 0, "Tầng", rs=2), TCell(0, 1, "Tải trọng (kN/m²)", cs=2), TCell(0, 3, "Ghi chú", rs=2),
        TCell(1, 1, "Tĩnh tải"), TCell(1, 2, "Hoạt tải"),
        *[TCell(r + 2, c, t) for r, row in enumerate([
            ["Tầng 1", "5,5", "2,0", "Sàn BTCT"],
            ["Tầng 2", "5,0", "1,5", "Sàn BTCT"],
            ["Mái", "3,2", "0,75", "Mái tôn"],
        ]) for c, t in enumerate(row)],
    ]
    return [
        Fixture("ruled-merged-vi", 7, 5, rooms, 2, col_w=[110, 380, 200, 200, 250]),
        Fixture("ruled-noisy-skewed", 6, 4, doors, 1, col_w=[220, 330, 300, 260], noise=True, skew=1.5),
        Fixture("borderless-units", 5, 5, windows, 1, ruled=False, col_w=[200, 250, 250, 250, 200], bold_header=True),
        Fixture("ruled-sideways", 5, 4, loads, 2, col_w=[230, 250, 250, 300], turned=True),
    ]


def _text(d: ImageDraw.ImageDraw, box: tuple[int, int, int, int], text: str, f: ImageFont.ImageFont, center: bool) -> None:
    x0, y0, x1, y1 = box
    l, t, r, b = d.textbbox((0, 0), text, font=f)
    tx = x0 + (x1 - x0 - (r - l)) / 2 - l if center else x0 + 16 - l
    ty = y0 + (y1 - y0 - (b - t)) / 2 - t
    d.text((tx, ty), text, font=f, fill=0)


def render(fx: Fixture) -> Image.Image:
    """The page as a greyscale image; fills fx.box and fx.cell_boxes (page pixels, before any turn)."""
    body = font(30)
    head = font(30, bold=fx.bold_header)
    xs = [0]
    for w in fx.col_w:
        xs.append(xs[-1] + w)
    ys = [i * fx.row_h for i in range(fx.rows + 1)]
    tw, th = xs[-1] + 4, ys[-1] + 4
    table = Image.new("L", (tw, th), 255)
    d = ImageDraw.Draw(table)
    for c in fx.cells:
        box = (xs[c.c], ys[c.r], xs[c.c + c.cs], ys[c.r + c.rs])
        if fx.ruled:
            d.rectangle(box, outline=0, width=3)
        _text(d, box, c.text, head if c.r < fx.header_rows else body, center=c.r < fx.header_rows or fx.ruled)
    if fx.ruled:
        # Empty cells still have their lines.
        filled = {(r, c) for x in fx.cells for r in range(x.r, x.r + x.rs) for c in range(x.c, x.c + x.cs)}
        for r in range(fx.rows):
            for c in range(fx.cols):
                if (r, c) not in filled:
                    d.rectangle((xs[c], ys[r], xs[c + 1], ys[r + 1]), outline=0, width=3)
    page = Image.new("L", PAGE, 255)
    pd = ImageDraw.Draw(page)
    pd.text((150, 150), "BẢNG THỐNG KÊ / SCHEDULE", font=font(44, bold=True), fill=0)
    pd.text((150, 230), "Ghi chú: kích thước tính bằng mm. Notes below the table are not part of it.", font=font(26), fill=0)
    ox, oy = 150, 360
    if fx.turned:
        turned = table.rotate(90, expand=True)  # anticlockwise: the text reads bottom to top
        page.paste(turned, (ox, oy))
        tw2, th2 = turned.size
        fx.box = (ox, oy, ox + tw2, oy + th2)
        for c in fx.cells:
            # rotate(90): (x, y) -> (y, tw - x)
            x0, y0, x1, y1 = xs[c.c], ys[c.r], xs[c.c + c.cs], ys[c.r + c.rs]
            fx.cell_boxes[(c.r, c.c)] = (ox + y0, oy + tw - x1, ox + y1, oy + tw - x0)
        pd.text((150, oy + th2 + 60), "Tổng cộng: 3 tầng.", font=font(28), fill=0)
    else:
        page.paste(table, (ox, oy))
        fx.box = (ox, oy, ox + tw, oy + th)
        for c in fx.cells:
            fx.cell_boxes[(c.r, c.c)] = (ox + xs[c.c], oy + ys[c.r], ox + xs[c.c + c.cs], oy + ys[c.r + c.rs])
        pd.text((150, oy + th + 60), "Tổng cộng: xem bản vẽ A-101.", font=font(28), fill=0)
    if fx.skew:
        page = page.rotate(-fx.skew, resample=Image.Resampling.BICUBIC, fillcolor=255)  # clockwise
    if fx.noise:
        rnd = random.Random(7)
        px = page.load()
        w, h = page.size
        for _ in range(int(w * h * 0.004)):
            x, y = rnd.randrange(w), rnd.randrange(h)
            px[x, y] = 0 if rnd.random() < 0.5 else 255
        page = page.filter(ImageFilter.GaussianBlur(1.1))
    return page


def save_pdf(fx: Fixture, path: Path) -> Path:
    render(fx).save(path, "PDF", resolution=DPI)
    return path


def normalize(s: str) -> str:
    return " ".join(unicodedata.normalize("NFC", s).split())


def fold(s: str) -> str:
    """Case, diacritics, superscripts and spaces ignored (as the Core's search folds text)."""
    s = unicodedata.normalize("NFKD", s.replace("đ", "d").replace("Đ", "D"))
    return "".join(ch for ch in s if not unicodedata.combining(ch) and not ch.isspace()).lower()


def _moved(fx: Fixture, x: float, y: float) -> tuple[float, float]:
    """Where a point of the drawn page lands after the skew (PIL turns about the page centre)."""
    if not fx.skew:
        return x, y
    import math

    a = math.radians(-fx.skew)  # PIL's angle: anticlockwise as seen
    cx, cy = PAGE[0] / 2, PAGE[1] / 2
    dx, dy = x - cx, y - cy
    return cx + dx * math.cos(a) + dy * math.sin(a), cy - dx * math.sin(a) + dy * math.cos(a)


def truth_json(fx: Fixture) -> dict[str, Any]:
    def center(b: tuple[int, int, int, int]) -> list[float]:
        x, y = _moved(fx, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
        return [x * 72 / DPI, y * 72 / DPI]

    return {
        "name": fx.name, "rows": fx.rows, "cols": fx.cols, "headerRows": fx.header_rows,
        "box": {"x": fx.box[0] * 72 / DPI, "y": fx.box[1] * 72 / DPI, "w": (fx.box[2] - fx.box[0]) * 72 / DPI, "h": (fx.box[3] - fx.box[1]) * 72 / DPI},
        "cells": [
            {"r": c.r, "c": c.c, "rs": c.rs, "cs": c.cs, "text": c.text, "center": center(fx.cell_boxes[(c.r, c.c)])}
            for c in fx.cells
        ],
    }


def match_table(tables: list[dict[str, Any]], truth: dict[str, Any]) -> dict[str, Any] | None:
    """The found table that overlaps the true table most."""
    tb = truth["box"]

    def iou(b: dict[str, float]) -> float:
        ix = min(b["x"] + b["w"], tb["x"] + tb["w"]) - max(b["x"], tb["x"])
        iy = min(b["y"] + b["h"], tb["y"] + tb["h"]) - max(b["y"], tb["y"])
        if ix <= 0 or iy <= 0:
            return 0.0
        inter = ix * iy
        return inter / (b["w"] * b["h"] + tb["w"] * tb["h"] - inter)

    best = max(tables, key=lambda t: iou(t["box"]), default=None)
    return best if best is not None and iou(best["box"]) > 0.3 else None


def cell_at(table: dict[str, Any], x: float, y: float) -> dict[str, Any] | None:
    for c in table["cells"]:
        b = c["box"]
        if b["x"] <= x <= b["x"] + b["w"] and b["y"] <= y <= b["y"] + b["h"]:
            return c
    return None


def score(table: dict[str, Any] | None, truth: dict[str, Any]) -> dict[str, Any]:
    """Cell accuracy: exact (NFC, spaces) and folded; structure: grid size, spans and header rows."""
    n = len(truth["cells"])
    if table is None:
        return {"name": truth["name"], "found": False, "cells": n, "exact": 0, "folded": 0, "spans": 0, "grid": False, "header": False, "misses": []}
    exact = folded = spans = 0
    misses = []
    for t in truth["cells"]:
        p = cell_at(table, *t["center"])
        got = p["text"] if p else ""
        if normalize(got) == normalize(t["text"]):
            exact += 1
        else:
            misses.append([t["text"], got])
        if fold(got) == fold(t["text"]):
            folded += 1
        if p and p["rs"] == t["rs"] and p["cs"] == t["cs"]:
            spans += 1
    return {
        "name": truth["name"], "found": True, "cells": n, "exact": exact, "folded": folded, "spans": spans,
        "grid": table["rows"] == truth["rows"] and table["cols"] == truth["cols"], "header": table["headerRows"] == truth["headerRows"],
        "detection": table["detection"], "confidence": table["confidence"], "misses": misses,
    }


def truth_by_cell(table: dict[str, Any], truth: dict[str, Any]) -> dict[str, str]:
    """The true text of each found cell ("r,c" of the found grid), for the Core's fake vision model."""
    out: dict[str, str] = {}
    for t in truth["cells"]:
        p = cell_at(table, *t["center"])
        if p:
            out[f"{p['r']},{p['c']}"] = t["text"]
    for c in table["cells"]:
        out.setdefault(f"{c['r']},{c['c']}", "")
    return out


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    truth = []
    for fx in fixtures():
        save_pdf(fx, out / f"{fx.name}.pdf")
        truth.append(truth_json(fx))
    (out / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
