import json
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image, ImageDraw, ImageFont

from t3lab_knowledge.ocr import Box, merge_boxes, ocr_page, tiles

DPI = 150
FONT_PATHS = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf"]


def font(size: int) -> ImageFont.ImageFont:
    for p in FONT_PATHS:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def has_unicode_font() -> bool:
    return any(Path(p).exists() for p in FONT_PATHS)


def pt(px: float) -> float:
    return px * 72 / DPI


@pytest.fixture(scope="module")
def scanned_pdf(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """An A2 sheet as a scan: one image, no text layer."""
    w, h = 3508, 2480  # A2 at 150 dpi
    img = Image.new("L", (w, h), 255)
    d = ImageDraw.Draw(img)
    d.rectangle([60, 60, w - 60, h - 60], outline=0, width=4)
    d.rectangle([200, 300, 2200, 1900], outline=0, width=8)
    d.line([1200, 300, 1200, 1900], fill=0, width=6)
    # A long note that crosses the edge between two detection tiles.
    d.text((300, 2050), "NOTE 4: ALL FIRE DOORS TO BE SELF CLOSING AND HELD OPEN ON MAGNETIC RELEASES ONLY", font=font(30), fill=0)
    d.text((500, 1000), "PLANT ROOM", font=font(40), fill=0)
    d.text((2800, 2200), "DRAWING NO", font=font(18), fill=0)
    d.text((2800, 2240), "M-201", font=font(56), fill=0)
    # Grid label written bottom to top, as on many drawings.
    label = Image.new("L", (420, 60), 255)
    ImageDraw.Draw(label).text((5, 5), "GRID LINE C", font=font(40), fill=0)
    img.paste(label.rotate(90, expand=True), (2600, 600))
    if has_unicode_font():
        d.text((300, 2150), "GHI CHÚ: KÍCH THƯỚC TÍNH BẰNG MM", font=font(34), fill=0)
    path = tmp_path_factory.mktemp("scan") / "scan.pdf"
    img.save(path, "PDF", resolution=DPI)
    return path


def test_tiles_cover_the_image_with_overlap():
    t = tiles(4000, 1000, size=1600, overlap=320)
    assert t[0] == (0, 0, 1600, 1000)
    assert t[-1][2] == 4000
    xs = [a for a, *_ in t]
    assert all(b - a <= 1600 - 320 for a, b in zip(xs, xs[1:]))
    assert tiles(800, 600) == [(0, 0, 800, 600)]


def test_merge_joins_pieces_of_a_line_and_drops_duplicates():
    left = Box(100, 50, 1700, 80)
    right = Box(1500, 51, 2600, 81)  # same line, found again in the next tile
    dup = Box(102, 52, 1690, 79)
    other_line = Box(100, 120, 900, 150)
    vertical = Box(3000, 100, 3030, 700)
    out = merge_boxes([right, dup, left, other_line, vertical])
    assert [(b.x0, b.x1) for b in out] == [(100, 2600), (3000, 3030), (100, 900)]


def test_reads_a_scanned_sheet(scanned_pdf: Path):
    r = ocr_page(str(scanned_pdf), 1)
    assert r["width"] == pytest.approx(pt(3508), abs=1)
    assert r["height"] == pytest.approx(pt(2480), abs=1)
    texts = [i["str"] for i in r["items"]]
    joined = " | ".join(texts)
    assert "PLANT ROOM" in texts, joined
    assert "M-201" in texts, joined
    assert "DRAWING NO" in texts, joined
    assert any("SELF CLOSING AND HELD OPEN ON MAGNETIC RELEASES" in t for t in texts), joined
    assert any("GRID LINE C" in t for t in texts), joined
    # Boxes are in points of the page as shown.
    m = next(i for i in r["items"] if i["str"] == "M-201")
    assert m["x"] == pytest.approx(pt(2800), abs=6)
    assert m["y"] == pytest.approx(pt(2240), abs=12)
    grid = next(i for i in r["items"] if "GRID LINE C" in i["str"])
    assert grid["h"] > grid["w"] * 3
    if has_unicode_font():
        # Known limit of the small model: plain accents read well, but horn letters
        # (ư, ơ) and some tone marks are lost ("THƯỚC" comes back as "THUC").
        # The Core's drawing search ignores diacritics, so these lines are still found.
        assert any(t.startswith("GHI CHÚ: KÍCH") for t in texts), joined


def test_rotated_page_uses_the_size_as_shown(tmp_path: Path):
    import pypdfium2 as pdfium

    img = Image.new("L", (1200, 600), 255)
    ImageDraw.Draw(img).text((100, 250), "LEVEL 02", font=font(60), fill=0)
    flat = tmp_path / "flat.pdf"
    img.save(flat, "PDF", resolution=DPI)
    pdf = pdfium.PdfDocument(flat)
    pdf[0].set_rotation(90)
    turned = tmp_path / "turned.pdf"
    pdf.save(turned)
    pdf.close()
    r = ocr_page(str(turned), 1)
    assert (r["width"], r["height"]) == (pytest.approx(pt(600), abs=1), pytest.approx(pt(1200), abs=1))
    level = next(i for i in r["items"] if "LEVEL 02" in i["str"])
    # Turned 90 degrees clockwise: (x, y) on the flat page lands at (600 - y, x), and the text runs down the page.
    assert level["h"] > level["w"]
    assert level["x"] == pytest.approx(pt(600 - 320), abs=12)
    assert level["y"] == pytest.approx(pt(100), abs=12)


def test_worker_protocol(scanned_pdf: Path):
    p = subprocess.Popen([sys.executable, "-m", "t3lab_knowledge"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    assert p.stdin and p.stdout
    assert json.loads(p.stdout.readline())["ready"] is True

    def ask(msg: dict) -> dict:
        p.stdin.write(json.dumps(msg) + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    assert ask({"id": 1, "method": "ping"}) == {"id": 1, "result": {"ok": True}}
    assert ask({"id": 2, "method": "info"})["result"]["rapidocr"] == "3.10.0"
    assert "not found" in ask({"id": 3, "method": "ocr_page", "params": {"path": "/no/such.pdf", "page": 1}})["error"]["message"]
    assert "outside" in ask({"id": 4, "method": "ocr_page", "params": {"path": str(scanned_pdf), "page": 9}})["error"]["message"]
    assert "unknown method" in ask({"id": 5, "method": "nope"})["error"]["message"]
    p.stdin.close()
    assert p.wait(timeout=20) == 0
