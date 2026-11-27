"""Scanned tables, stage 1 (scan_tables.py): grid detection, borderless fallback, cell assignment,
rotation, and the accuracy on the synthetic fixtures (scan_fixtures.py)."""

import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from scan_fixtures import fixtures, has_unicode_font, match_table, save_pdf, score, truth_json
from t3lab_knowledge.ocr import ocr_page
from t3lab_knowledge.scan_tables import Cell, Table, TextBox, assign, borderless_tables, find_tables, grid_rows, header_rows, ruled_tables, skew_angle, to_json

DPI = 200


def lines_image(angle: float = 0.0) -> np.ndarray:
    """Ink 255 on 0: a 4 x 3 grid of 300 x 80 px cells whose first row merges columns 1 and 2."""
    img = Image.new("L", (1400, 900), 0)
    d = ImageDraw.Draw(img)
    x0, y0, cw, rh = 200, 200, 300, 80
    for r in range(5):
        y = y0 + r * rh
        d.line([(x0, y), (x0 + 3 * cw, y)], fill=255, width=3)
    for c in range(4):
        x = x0 + c * cw
        # The line between columns 1 and 2 stops below the first row: a merged header cell.
        top = y0 + rh if c == 2 else y0
        d.line([(x, top), (x, y0 + 4 * rh)], fill=255, width=3)
    if angle:
        img = img.rotate(-angle, resample=Image.Resampling.BILINEAR, fillcolor=0)
    return (np.asarray(img) > 127).astype(np.uint8) * 255


def test_grid_from_ruling_lines_with_a_merged_cell() -> None:
    tables = ruled_tables(lines_image(), DPI)
    assert len(tables) == 1
    t = tables[0]
    assert (t.rows, t.cols) == (4, 3)
    spans = {(c.r, c.c): (c.rs, c.cs) for c in t.cells}
    assert spans[(0, 1)] == (1, 2)  # merged over columns 1 and 2
    assert (0, 2) not in spans
    assert len(t.cells) == 11


def test_skew_angle_of_ruling_lines() -> None:
    assert skew_angle(lines_image(), DPI) == pytest.approx(0, abs=0.1)
    assert skew_angle(lines_image(2.0), DPI) == pytest.approx(2.0, abs=0.25)


def test_line_art_without_text_is_not_a_table() -> None:
    img = np.full((900, 1400, 3), 255, np.uint8)
    img[lines_image() > 0] = 0
    assert find_tables(img, [], DPI) == []  # cells without text: a drawing, not a table


def box(x0: float, y0: float, x1: float, y1: float, text: str, score: float = 0.95) -> TextBox:
    return TextBox(x0, y0, x1, y1, text, score)


def test_cell_assignment_by_overlap_multiline_and_reread() -> None:
    t = Table("ruled", [Cell(0, 0, 1, 1, 0, 0, 100, 100), Cell(0, 1, 1, 1, 100, 0, 200, 100), Cell(1, 0, 1, 2, 0, 100, 200, 160)], 2, 2, 0, 0, 200, 160)
    outside = box(300, 10, 340, 30, "NOTE")
    boxes = [
        box(10, 10, 80, 30, "Phòng"), box(10, 40, 70, 60, "khách"),  # two lines of one cell
        box(90, 110, 160, 140, "16,2 m²", 0.92),  # all of it in the merged cell
        box(50, 20, 150, 40, "A B"),  # straddles cells 0 and 1: both are read again
        outside,
    ]
    calls: list[tuple[int, int]] = []

    def reader(crop: np.ndarray, cls: bool) -> list[TextBox]:
        calls.append(crop.shape[:2])
        return [box(5, 5, 40, 20, "re-read", 0.99)]

    rest = assign(t, boxes, None, reader, np.full((200, 400, 3), 255, np.uint8))
    assert rest == [outside]
    texts = {(c.r, c.c): c.text for c in t.cells}
    assert texts[(0, 0)] == "re-read" and texts[(0, 1)] == "re-read"
    assert texts[(1, 0)] == "16,2 m²"
    assert t.cells[2].conf == pytest.approx(0.92, abs=0.01)  # score x share inside (all of it here)
    assert len(calls) == 2  # the two straddled cells

    # Without a reader the lines of a cell are joined top to bottom.
    t2 = Table("ruled", [Cell(0, 0, 1, 1, 0, 0, 100, 100), Cell(0, 1, 1, 1, 100, 0, 200, 100), Cell(1, 0, 1, 1, 0, 100, 100, 160), Cell(1, 1, 1, 1, 100, 100, 200, 160)], 2, 2, 0, 0, 200, 160)
    assign(t2, [box(10, 40, 70, 60, "khách"), box(10, 10, 80, 30, "Phòng"), box(120, 10, 180, 30, "4500", 0.9)])
    assert t2.cells[0].text == "Phòng khách"
    assert t2.cells[1].conf == pytest.approx(0.9)
    assert t2.cells[2].text == "" and t2.cells[2].conf == 1.0  # empty and no ink: sure


def test_borderless_columns_from_whitespace() -> None:
    rows = [["Mark", "Width", "Height"], ["W-01", "1200 mm", "1500 mm"], ["W-02", "600 mm", "600 mm"], ["W-03", "2400 mm", "1500 mm"]]
    xs = [100, 400, 700]
    boxes = [box(x, 100 + r * 50, x + 20 * len(t), 130 + r * 50, t) for r, row in enumerate(rows) for x, t in zip(xs, row)]
    boxes.append(box(100, 20, 900, 50, "A paragraph above the table that is one line"))
    tables = borderless_tables(boxes, DPI)
    assert len(tables) == 1
    t = tables[0]
    assert (t.rows, t.cols, t.detection) == (4, 3, "borderless")
    rest = assign(t, boxes)
    assert [b.text for b in rest] == ["A paragraph above the table that is one line"]
    j = to_json(t, 1, DPI / 72)
    assert grid_rows(j) == rows
    assert j["confidence"] < 0.95 * 0.96  # borderless guesses count less


def test_header_rows_from_merged_first_row() -> None:
    t = Table("ruled", [Cell(0, 0, 2, 1, 0, 0, 1, 1), Cell(0, 1, 1, 2, 0, 0, 1, 1), Cell(1, 1, 1, 1, 0, 0, 1, 1), Cell(1, 2, 1, 1, 0, 0, 1, 1), Cell(2, 0, 1, 1, 0, 0, 1, 1)], 4, 3, 0, 0, 1, 1)
    assert header_rows(t, None) == 2


@pytest.fixture(scope="module")
def results(tmp_path_factory: pytest.TempPathFactory) -> list[dict]:
    d = tmp_path_factory.mktemp("scan-tables")
    out = []
    for fx in fixtures():
        pdf = save_pdf(fx, d / f"{fx.name}.pdf")
        r = ocr_page(str(pdf), 1)
        truth = truth_json(fx)
        out.append({"fx": fx, "r": r, "score": score(match_table(r["tables"], truth), truth)})
    return out


def test_ocr_page_returns_the_tables(results: list[dict]) -> None:
    for x in results:
        s = x["score"]
        assert s["found"], x["fx"].name
        assert s["grid"] and s["header"], (x["fx"].name, s)
        assert s["spans"] == s["cells"], (x["fx"].name, s)  # merged cells found everywhere
        # Only the table: the title and the notes around it stay page text.
        assert len(x["r"]["tables"]) == 1, x["fx"].name


def test_skewed_and_sideways_pages(results: list[dict]) -> None:
    by = {x["fx"].name: x for x in results}
    t = match_table(by["ruled-noisy-skewed"]["r"]["tables"], truth_json(by["ruled-noisy-skewed"]["fx"]))
    assert t["skew"] == pytest.approx(1.5, abs=0.3)
    side = match_table(by["ruled-sideways"]["r"]["tables"], truth_json(by["ruled-sideways"]["fx"]))
    assert side["rotated"] == 90
    assert any(c["text"] == "Sàn BTCT" for c in side["cells"])


@pytest.mark.skipif(not has_unicode_font(), reason="needs a font with Vietnamese letters")
def test_stage1_accuracy_floor(results: list[dict]) -> None:
    """Cell accuracy of stage 1. Measured on 2026-11-27: 72/97 cells exact (74%), 77/97 folded (79%),
    all spans right. The misses are RapidOCR's small model (horn letters and some tone marks lost,
    "x" read as "×", a lone "-" not found); docs/architecture.md 8.1 has the numbers."""
    cells = sum(x["score"]["cells"] for x in results)
    exact = sum(x["score"]["exact"] for x in results)
    folded = sum(x["score"]["folded"] for x in results)
    print(json.dumps([{k: v for k, v in x["score"].items() if k != "misses"} for x in results], ensure_ascii=False))
    assert exact / cells >= 0.65
    assert folded / cells >= 0.7
    borderless = next(x for x in results if x["fx"].name == "borderless-units")["score"]
    assert borderless["exact"] == borderless["cells"]  # plain Latin text and units read fully


def test_worker_scan_tables_from_cached_items(results: list[dict], tmp_path: Path) -> None:
    x = next(x for x in results if x["fx"].name == "borderless-units")
    pdf = save_pdf(x["fx"], tmp_path / "b.pdf")
    msg = {"id": 1, "method": "scan_tables", "params": {"path": str(pdf), "page": 1, "items": x["r"]["items"]}}
    p = subprocess.run([sys.executable, "-m", "t3lab_knowledge"], input=json.dumps(msg) + "\n", capture_output=True, text=True, timeout=300, check=True)
    out = [json.loads(l) for l in p.stdout.splitlines() if l.strip()]
    tables = out[1]["result"]["tables"]
    assert len(tables) == 1 and tables[0]["detection"] == "borderless"
    assert grid_rows(tables[0])[1][:2] == ["W-01", "1200 mm"]
    assert not math.isnan(tables[0]["confidence"])


def test_table_crop_is_clamped_to_the_provider_limits(results: list[dict], tmp_path: Path) -> None:
    import base64
    import io

    from t3lab_knowledge.ocr import table_crop

    x = next(x for x in results if x["fx"].name == "ruled-merged-vi")
    pdf = save_pdf(x["fx"], tmp_path / "m.pdf")
    box = match_table(x["r"]["tables"], truth_json(x["fx"]))["box"]
    big = table_crop(str(pdf), 1, box)
    assert big["mediaType"] == "image/png" and max(big["width"], big["height"]) <= 1568
    small = table_crop(str(pdf), 1, box, max_side=500, max_bytes=60_000)
    assert max(small["width"], small["height"]) <= 500
    raw = base64.b64decode(small["data"])
    assert len(raw) <= 60_000
    assert Image.open(io.BytesIO(raw)).size == (small["width"], small["height"])
