"""Builds the synthetic scans of the OCR eval group (evals/bim/ocr.json, LM22).

All data is made up. Each image is a table, a title block or a note drawn with DejaVu Sans, then
turned a little, blurred and given grain so it looks like a scan. Run from the repo root:

    uv run --project apps/knowledge-py python evals/bim/ocr/make-images.py

It writes evals/bim/ocr/*.png. The same seed gives the same files.
"""

from __future__ import annotations

import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
FONT_DIRS = [Path("/usr/share/fonts/truetype/dejavu"), Path("C:/Windows/Fonts")]


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    names = ["DejaVuSans-Bold.ttf", "arialbd.ttf"] if bold else ["DejaVuSans.ttf", "arial.ttf"]
    for d in FONT_DIRS:
        for n in names:
            if (d / n).exists():
                return ImageFont.truetype(str(d / n), size)
    raise SystemExit("DejaVu Sans (or Arial) is needed to draw the scans")


def scan(img: Image.Image, seed: int, angle: float) -> Image.Image:
    """A slight turn, blur and grain, in grey."""
    rnd = random.Random(seed)
    g = img.convert("L").rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=245)
    g = g.filter(ImageFilter.GaussianBlur(0.6))
    px = g.load()
    w, h = g.size
    for _ in range(w * h // 60):
        x, y = rnd.randrange(w), rnd.randrange(h)
        px[x, y] = max(0, min(255, px[x, y] + rnd.randint(-70, 40)))
    return g


def table(title: str, head: list[str], rows: list[list[str]], widths: list[int]) -> Image.Image:
    f, fb, ft = font(22), font(22, True), font(28, True)
    rh = 44
    w = sum(widths) + 80
    h = 120 + rh * (len(rows) + 1) + 40
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    d.text((40, 30), title, font=ft, fill="black")
    y0 = 90
    for r, row in enumerate([head, *rows]):
        x = 40
        y = y0 + r * rh
        for c, cell in enumerate(row):
            d.rectangle([x, y, x + widths[c], y + rh], outline="black", width=2)
            d.text((x + 10, y + 10), cell, font=fb if r == 0 else f, fill="black")
            x += widths[c]
    return img


def title_block(fields: list[tuple[str, str]]) -> Image.Image:
    f, fb = font(20), font(26, True)
    w, rh = 760, 70
    img = Image.new("RGB", (w, 60 + rh * len(fields)), "white")
    d = ImageDraw.Draw(img)
    for i, (k, v) in enumerate(fields):
        y = 30 + i * rh
        d.rectangle([30, y, w - 30, y + rh], outline="black", width=2)
        d.text((44, y + 6), k, font=f, fill="black")
        d.text((44, y + 32), v, font=fb, fill="black")
    return img


def note(lines: list[str]) -> Image.Image:
    f = font(24)
    img = Image.new("RGB", (1100, 80 + 42 * len(lines)), "white")
    d = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        d.text((40, 40 + i * 42), line, font=f, fill="black")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    doors = table(
        "DOOR SCHEDULE - LEVEL 1",
        ["Mark", "Width (mm)", "Height (mm)", "Fire rating"],
        [["D-101", "900", "2100", "-"], ["D-102", "1000", "2100", "EI30"], ["D-103", "1200", "2400", "EI60"], ["D-104", "850", "2100", "EI60"], ["D-105", "1800", "2400", "EI90"]],
        [140, 200, 210, 200],
    )
    rooms = table(
        "ROOM SCHEDULE - LEVEL 2",
        ["No.", "Name", "Area (m²)"],
        [["201", "Office", "24.5"], ["202", "Meeting", "18.2"], ["203", "Store", "6.8"], ["204", "Corridor", "31.0"]],
        [120, 280, 200],
    )
    tb = title_block([("Project", "Riverside Tower B"), ("Drawing title", "Level 2 Floor Plan"), ("Sheet number", "RTB-ARC-DR-A-2102"), ("Revision / Date", "C03 / 2026-11-20"), ("Scale", "1:100 @ A1")])
    vi_rooms = table(
        "BẢNG THỐNG KÊ PHÒNG - TẦNG 3",
        ["Số", "Tên phòng", "Diện tích (m²)"],
        [["301", "Phòng khách", "28,4"], ["302", "Phòng ngủ 1", "14,6"], ["303", "Phòng ngủ 2", "11,9"], ["304", "Bếp", "9,3"]],
        [110, 300, 240],
    )
    vi_tb = title_block([("Công trình", "Chung cư Hoa Sen"), ("Tên bản vẽ", "Mặt bằng tầng 3"), ("Số bản vẽ", "HS-KT-305"), ("Lần sửa / Ngày", "B02 / 15-10-2026"), ("Tỷ lệ", "1:100")])
    vi_note = note([
        "GHI CHÚ PCCC:",
        "1. Tường ngăn cháy giữa các khoang cháy: giới hạn chịu lửa EI 60.",
        "2. Cửa đi trên lối thoát nạn: chiều rộng thông thủy không nhỏ hơn 1,2 m.",
        "3. Ống gió đi qua tường ngăn cháy phải có van ngăn cháy.",
    ])
    for name, img, seed, angle in [("door-schedule", doors, 1, 0.8), ("room-schedule", rooms, 2, -1.1), ("title-block", tb, 3, 0.5), ("vi-room-schedule", vi_rooms, 4, -0.7), ("vi-title-block", vi_tb, 5, 1.2), ("vi-fire-note", vi_note, 6, -0.4)]:
        scan(img, seed, angle).save(OUT / f"{name}.png", optimize=True)
        print(name)


if __name__ == "__main__":
    main()
