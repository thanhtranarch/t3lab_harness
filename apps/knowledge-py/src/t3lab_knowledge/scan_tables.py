"""Tables on scanned pages, stage 1 of docs/architecture.md 8.1 "Scanned tables": local and offline.

Input: the page image and the RapidOCR lines read from it. Output: table regions with a cell
grid (row and column spans), the text of each cell and a confidence per cell.

1. **Ruled tables.** Ruling lines are found with morphology (a long horizontal and a long
   vertical kernel). The areas they close off are the cells (a merged cell is one area, as no
   line crosses it). Cells that touch are grouped into tables; their edges, clustered, give
   the grid lines, and each cell's span follows from the grid lines it reaches. A page scanned
   a little crooked is first turned straight by the angle of its long horizontal lines.
2. **Borderless tables.** OCR lines are grouped into rows; a run of rows whose boxes share
   empty vertical gaps (whitespace columns) is a table.
3. **Cell text.** Each OCR box goes to the cell it overlaps most. A box that straddles cells
   (OCR joined text across a line), or a cell with ink but no text, is read again from the
   cell crop alone. Lines of one cell are joined top to bottom.
4. **Rotated text.** A tall box is vertical text (read turned, as in ocr.py); when most of a
   table's text is vertical the table was scanned sideways and is read turned by 90 degrees.
5. **Header rows.** The first row, the rows a merged first-row cell reaches down to or sits
   over, and following rows printed in bold (more ink per box than the body).

Cell confidence = OCR score x the share of the box inside the cell (1.0 for a cell with no ink,
0.2 for ink that could not be read). Coordinates in the result are PDF points of the page as
shown, like ocr_page. No network, no model download: RapidOCR's own models are used.
"""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np

#: A text line: pixel box, text and OCR score.
@dataclass
class TextBox:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    score: float

    @property
    def w(self) -> float:
        return self.x1 - self.x0

    @property
    def h(self) -> float:
        return self.y1 - self.y0

    @property
    def vertical(self) -> bool:
        return self.h > self.w * 1.5 and len(self.text.replace(" ", "")) > 1


#: Reads every line of a small crop (detection and recognition): used for re-reads.
Reader = Callable[[np.ndarray, bool], list[TextBox]]


@dataclass
class Cell:
    r: int
    c: int
    rs: int
    cs: int
    x0: float
    y0: float
    x1: float
    y1: float
    text: str = ""
    conf: float = 1.0
    rotated: bool = False
    boxes: list[tuple[TextBox, float]] = field(default_factory=list)


@dataclass
class Table:
    detection: str  # "ruled" | "borderless"
    cells: list[Cell]
    rows: int
    cols: int
    x0: float
    y0: float
    x1: float
    y1: float
    header_rows: int = 1
    rotated: int = 0
    skew: float = 0.0


MIN_CELLS = 4
MAX_TABLES = 40
#: A cell whose OCR score is below this is read again from its crop alone.
REREAD_BELOW = 0.9


def _gray(img: np.ndarray) -> np.ndarray:
    import cv2

    return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img


def _binary(gray: np.ndarray) -> np.ndarray:
    """Ink as 255 on 0. Adaptive, so grey scans and uneven light still give clean lines."""
    import cv2

    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    return cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 15)


def ruling_lines(bw: np.ndarray, dpi: float) -> tuple[np.ndarray, np.ndarray]:
    """Horizontal and vertical ruling lines: morphological opening with long thin kernels."""
    import cv2

    length = max(15, int(dpi * 0.2))  # 5 mm: longer than any letter stroke
    horiz = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (length, 1)))
    vert = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, length)))
    # Close small breaks (scan noise, dashed segments) along each direction.
    horiz = cv2.dilate(horiz, cv2.getStructuringElement(cv2.MORPH_RECT, (max(3, length // 4), 1)))
    vert = cv2.dilate(vert, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(3, length // 4))))
    return horiz, vert


def skew_angle(bw: np.ndarray, dpi: float) -> float:
    """Angle in degrees of the long near-horizontal lines (0 when there are none). Positive: clockwise."""
    import cv2

    k = max(15, int(dpi * 0.1))
    segs = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 1)))
    # Join the stair steps of a crooked line into one component.
    segs = cv2.dilate(segs, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 5)))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(segs, connectivity=8)
    angles: list[tuple[float, float]] = []
    min_len = max(dpi * 1.5, bw.shape[1] * 0.15)
    for i in range(1, n):
        x, y, w, h, _a = stats[i]
        if w < min_len or h > w * 0.2:
            continue
        ys, xs = np.nonzero(labels[y : y + h, x : x + w] == i)
        if len(xs) < 20:
            continue
        vx, vy, _, _ = cv2.fitLine(np.column_stack([xs, ys]).astype(np.float32), cv2.DIST_L2, 0, 0.01, 0.01).ravel()
        a = math.degrees(math.atan2(float(vy), float(vx)))
        if a > 90:
            a -= 180
        if a < -90:
            a += 180
        if abs(a) < 10:
            angles.append((a, float(w)))
    if not angles:
        return 0.0
    angles.sort()
    total = sum(w for _, w in angles)
    acc = 0.0
    for a, w in angles:  # weighted median
        acc += w
        if acc >= total / 2:
            return a
    return angles[-1][0]


def _rotation(shape: tuple[int, ...], angle: float) -> np.ndarray:
    import cv2

    h, w = shape[:2]
    return cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)


def _move_box(b: TextBox, m: np.ndarray) -> TextBox:
    pts = np.array([[b.x0, b.y0, 1], [b.x1, b.y0, 1], [b.x0, b.y1, 1], [b.x1, b.y1, 1]], dtype=float) @ m.T
    cx, cy = pts[:, 0].mean(), pts[:, 1].mean()
    # Keep the box size: a rotated axis-aligned box only grows, which would hurt the overlap.
    return TextBox(cx - b.w / 2, cy - b.h / 2, cx + b.w / 2, cy + b.h / 2, b.text, b.score)


def _cluster(values: list[float], tol: float) -> list[float]:
    """Sorted values grouped when closer than tol; the mean of each group."""
    out: list[list[float]] = []
    for v in sorted(values):
        if out and v - out[-1][-1] <= tol:
            out[-1].append(v)
        else:
            out.append([v])
    return [sum(g) / len(g) for g in out]


def _nearest(xs: list[float], v: float) -> int:
    return min(range(len(xs)), key=lambda i: abs(xs[i] - v))


def ruled_tables(bw: np.ndarray, dpi: float) -> list[Table]:
    """Cell grids from ruling lines (no text needed)."""
    import cv2

    H, W = bw.shape[:2]
    horiz, vert = ruling_lines(bw, dpi)
    grid = cv2.dilate(cv2.bitwise_or(horiz, vert), np.ones((3, 3), np.uint8))
    n, _labels, stats, _ = cv2.connectedComponentsWithStats(cv2.bitwise_not(grid), connectivity=4)
    min_h, min_w = dpi * 0.1, dpi * 0.15
    boxes: list[tuple[int, int, int, int]] = []
    for i in range(1, n):
        x, y, w, h, area = (int(v) for v in stats[i])
        if x == 0 or y == 0 or x + w >= W or y + h >= H:  # the paper around the tables
            continue
        if h < min_h or w < min_w or (H > dpi * 4 and h > H * 0.3) or (W > dpi * 4 and w > W * 0.7):
            continue
        if area < 0.8 * w * h:  # not a closed rectangle
            continue
        boxes.append((x, y, x + w, y + h))
    if len(boxes) < MIN_CELLS:
        return []
    # Cells that share an edge belong to one table.
    gap = max(10, int(dpi * 0.07))
    parent = list(range(len(boxes)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    order = sorted(range(len(boxes)), key=lambda i: boxes[i][0])
    for a_i, a in enumerate(order):
        ax0, ay0, ax1, ay1 = boxes[a]
        for b in order[a_i + 1 :]:
            bx0, by0, bx1, by1 = boxes[b]
            if bx0 > ax1 + gap:
                break
            near_x = bx0 <= ax1 + gap and ax0 <= bx1 + gap
            near_y = by0 <= ay1 + gap and ay0 <= by1 + gap
            over_x = min(ax1, bx1) - max(ax0, bx0) > 0
            over_y = min(ay1, by1) - max(ay0, by0) > 0
            if near_x and near_y and (over_x or over_y):
                parent[find(a)] = find(b)
    groups: dict[int, list[tuple[int, int, int, int]]] = {}
    for i, b in enumerate(boxes):
        groups.setdefault(find(i), []).append(b)
    tables: list[Table] = []
    tol = max(8, int(dpi * 0.06))
    for cells in groups.values():
        if len(cells) < MIN_CELLS:
            continue
        # A cell's left edge and its neighbour's right edge are one line apart: cluster both.
        xs = _cluster([float(c[0]) for c in cells] + [float(c[2]) for c in cells], tol)
        ys = _cluster([float(c[1]) for c in cells] + [float(c[3]) for c in cells], tol)
        if len(xs) < 3 or len(ys) < 3:
            continue
        out: list[Cell] = []
        taken: set[tuple[int, int]] = set()
        for x0, y0, x1, y1 in sorted(cells, key=lambda c: (c[1], c[0])):
            c0, c1 = _nearest(xs, x0), _nearest(xs, x1)
            r0, r1 = _nearest(ys, y0), _nearest(ys, y1)
            if c1 <= c0 or r1 <= r0 or (r0, c0) in taken:
                continue
            for r in range(r0, r1):
                for c in range(c0, c1):
                    taken.add((r, c))
            out.append(Cell(r0, c0, r1 - r0, c1 - c0, x0, y0, x1, y1))
        rows, cols = len(ys) - 1, len(xs) - 1
        if rows < 2 or cols < 2 or len(out) < MIN_CELLS:
            continue
        tables.append(Table("ruled", out, rows, cols, min(c[0] for c in cells), min(c[1] for c in cells), max(c[2] for c in cells), max(c[3] for c in cells)))
    return sorted(tables, key=lambda t: (t.y0, t.x0))[:MAX_TABLES]


def _overlap(b: TextBox, x0: float, y0: float, x1: float, y1: float) -> float:
    ix = min(b.x1, x1) - max(b.x0, x0)
    iy = min(b.y1, y1) - max(b.y0, y0)
    if ix <= 0 or iy <= 0:
        return 0.0
    return (ix * iy) / max(1.0, b.w * b.h)


def _join(boxes: list[TextBox]) -> str:
    """Lines of one cell, top to bottom and left to right within a line."""
    if not boxes:
        return ""
    lines: list[list[TextBox]] = []
    for b in sorted(boxes, key=lambda b: (b.y0 + b.y1) / 2):
        cy = (b.y0 + b.y1) / 2
        if lines and abs(cy - statistics.mean((x.y0 + x.y1) / 2 for x in lines[-1])) < 0.5 * min(b.h, lines[-1][0].h):
            lines[-1].append(b)
        else:
            lines.append([b])
    return " ".join(" ".join(x.text.strip() for x in sorted(ln, key=lambda b: b.x0)) for ln in lines).strip()


def assign(table: Table, boxes: list[TextBox], bw: np.ndarray | None = None, reader: Reader | None = None, image: np.ndarray | None = None) -> list[TextBox]:
    """Puts OCR boxes into cells by overlap; returns the boxes left outside the table.

    A box that straddles cells (less than 75% inside its best cell), and a cell with ink but
    no text, are read again from the cell crop when a reader is given.
    """
    rest: list[TextBox] = []
    reread: set[int] = set()
    for b in boxes:
        cx, cy = (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2
        if not (table.x0 - 2 <= cx <= table.x1 + 2 and table.y0 - 2 <= cy <= table.y1 + 2):
            rest.append(b)
            continue
        best, share = -1, 0.0
        for i, c in enumerate(table.cells):
            s = _overlap(b, c.x0, c.y0, c.x1, c.y1)
            if s > share:
                best, share = i, s
        if best < 0:
            rest.append(b)
            continue
        table.cells[best].boxes.append((b, share))
        if share < 0.75:
            for i, c in enumerate(table.cells):
                if _overlap(b, c.x0, c.y0, c.x1, c.y1) > 0.15:
                    reread.add(i)
    unsure: set[int] = set()
    for i, c in enumerate(table.cells):
        if not c.boxes and bw is not None and _ink(bw, c) > 0.004:
            reread.add(i)
        elif c.boxes and min(b.score for b, _ in c.boxes) < REREAD_BELOW and not any(b.vertical for b, _ in c.boxes):
            unsure.add(i)  # read again alone; the better reading is kept
    for i in sorted(reread | unsure):
        c = table.cells[i]
        if reader is None or image is None:
            continue
        pad = 4
        crop = image[int(c.y0) + pad : int(c.y1) - pad, int(c.x0) + pad : int(c.x1) - pad]
        if crop.size == 0:
            continue
        got = [TextBox(b.x0 + c.x0 + pad, b.y0 + c.y0 + pad, b.x1 + c.x0 + pad, b.y1 + c.y0 + pad, b.text, b.score) for b in reader(np.ascontiguousarray(crop), False)]
        if not got:
            continue  # keep what OCR had
        if i in unsure and i not in reread and min(b.score for b in got) <= min(b.score for b, _ in c.boxes):
            continue
        c.boxes = [(b, 1.0) for b in got]
    for c in table.cells:
        texts = [b for b, _ in c.boxes if b.text.strip()]
        c.text = _join(texts)
        c.rotated = bool(texts) and sum(1 for b in texts if b.vertical) * 2 > len(texts)
        if texts:
            c.conf = min(b.score * min(1.0, s) for b, s in c.boxes if b.text.strip())
        elif bw is not None and _ink(bw, c) > 0.004:
            c.conf = 0.2
        else:
            c.conf = 1.0
    return rest


def _ink(bw: np.ndarray, c: Cell) -> float:
    pad = 4
    part = bw[int(c.y0) + pad : int(c.y1) - pad, int(c.x0) + pad : int(c.x1) - pad]
    return float(part.mean() / 255) if part.size else 0.0


def _density(bw: np.ndarray, b: TextBox) -> float:
    part = bw[max(0, int(b.y0)) : int(b.y1), max(0, int(b.x0)) : int(b.x1)]
    return float(part.mean() / 255) if part.size else 0.0


def header_rows(table: Table, bw: np.ndarray | None) -> int:
    """First row; rows reached by merged cells of the header; then bold rows."""
    if table.rows < 2:
        return 0
    n = 1
    for c in table.cells:
        if c.r == 0 and c.rs > 1:
            n = max(n, c.rs)
    # A first-row cell over two or more columns heads the columns of the next row.
    if any(c.r == 0 and c.cs > 1 for c in table.cells):
        n = max(n, 2)
    if bw is not None:
        per_row: dict[int, list[float]] = {}
        for c in table.cells:
            for b, _ in c.boxes:
                if b.text.strip():
                    per_row.setdefault(c.r, []).append(_density(bw, b))
        dens = {r: statistics.mean(v) for r, v in per_row.items()}
        body = [v for r, v in dens.items() if r >= n]
        if len(body) >= 2:
            med = statistics.median(body)
            while n < table.rows - 1 and dens.get(n, 0) > med * 1.25:
                n += 1
            # Borderless tables: a plain first row next to a plain body is not a header unless bold.
            if table.detection == "borderless" and n == 1 and dens.get(0, 0) < med * 1.15 and not any(c.r == 0 and c.cs > 1 for c in table.cells):
                return 1  # still the first row: the usual layout of a schedule
    return min(n, table.rows - 1)


def _rows_of(boxes: list[TextBox]) -> list[list[TextBox]]:
    """OCR boxes grouped into visual lines (vertical centres overlap)."""
    lines: list[list[TextBox]] = []
    for b in sorted(boxes, key=lambda b: (b.y0 + b.y1) / 2):
        cy = (b.y0 + b.y1) / 2
        if lines:
            ln = lines[-1]
            ly0, ly1 = min(x.y0 for x in ln), max(x.y1 for x in ln)
            if ly0 <= cy <= ly1 or abs(cy - (ly0 + ly1) / 2) < 0.4 * b.h:
                ln.append(b)
                continue
        lines.append([b])
    return [sorted(ln, key=lambda b: b.x0) for ln in lines]


def borderless_tables(boxes: list[TextBox], dpi: float) -> list[Table]:
    """Tables without ruling lines from the whitespace between OCR boxes."""
    flat = [b for b in boxes if b.text.strip() and not b.vertical]
    lines = _rows_of(flat)
    out: list[Table] = []
    i = 0
    while i < len(lines):
        # A block: consecutive lines no further apart than 2.5 line heights, at least 3 lines with 2+ boxes.
        block = [lines[i]]
        j = i + 1
        while j < len(lines):
            prev, cur = block[-1], lines[j]
            h = statistics.median(b.h for b in prev + cur)
            if min(b.y0 for b in cur) - max(b.y1 for b in prev) > 2.5 * h:
                break
            block.append(cur)
            j += 1
        t = _block_table(block, dpi)
        if t:
            out.append(t)
        i = j
    return out


def _block_table(block: list[list[TextBox]], dpi: float) -> Table | None:
    multi = [ln for ln in block if len(ln) >= 2]
    if len(multi) < 3:
        return None
    # Use only the run from the first to the last line with two or more boxes (titles above are left out).
    first = block.index(multi[0])
    last = len(block) - 1 - block[::-1].index(multi[-1])
    block = block[first : last + 1]
    boxes = [b for ln in block for b in ln]
    h = statistics.median(b.h for b in boxes)
    x0, x1 = min(b.x0 for b in boxes), max(b.x1 for b in boxes)
    # Coverage of x by boxes of lines with 2+ boxes (a wide single box, such as a merged header, does not close a gap).
    cover = np.zeros(int(x1 - x0) + 2, dtype=np.int32)
    for ln in block:
        if len(ln) < 2:
            continue
        for b in ln:
            cover[int(b.x0 - x0) : int(b.x1 - x0) + 1] += 1
    min_gap = max(0.8 * h, dpi * 0.06)
    seps: list[float] = []
    run = 0
    for k, v in enumerate(cover):
        if v == 0:
            run += 1
        else:
            if run >= min_gap and k - run > 0:
                seps.append(x0 + k - run / 2)
            run = 0
    if not seps:
        return None
    xs = [x0 - 2, *seps, x1 + 2]
    cols = len(xs) - 1
    filled = sum(1 for ln in block if len({_col(xs, b) for b in ln}) >= 2)
    if filled < 3 or filled < 0.6 * len(block):
        return None
    # Rows: lines; a line much closer to the previous one than the usual spacing continues its cells.
    gaps = [min(b.y0 for b in cur) - max(b.y1 for b in prev) for prev, cur in zip(block, block[1:])]
    usual = statistics.median(gaps) if gaps else h
    rows: list[list[TextBox]] = [list(block[0])]
    for g, ln in zip(gaps, block[1:]):
        prev_cols = {_col(xs, b) for b in rows[-1]}
        if g < min(0.6 * usual, 0.45 * h) and {_col(xs, b) for b in ln} <= prev_cols and len(rows) > 1:
            rows[-1].extend(ln)
        else:
            rows.append(list(ln))
    ys = [min(b.y0 for b in rows[0]) - 2]
    for prev, cur in zip(rows, rows[1:]):
        ys.append((max(b.y1 for b in prev) + min(b.y0 for b in cur)) / 2)
    ys.append(max(b.y1 for b in rows[-1]) + 2)
    cells: list[Cell] = []
    for r, ln in enumerate(rows):
        spans: dict[int, int] = {}
        for b in ln:
            c0, c1 = _col(xs, b, b.x0 + 1), _col(xs, b, b.x1 - 1)
            if c1 > c0 and (b.x1 - b.x0) > 1.5 * (xs[c0 + 1] - xs[c0]):
                spans[c0] = max(spans.get(c0, 1), c1 - c0 + 1)
        c = 0
        while c < cols:
            cs = spans.get(c, 1)
            cells.append(Cell(r, c, 1, cs, xs[c], ys[r], xs[c + cs], ys[r + 1]))
            c += cs
    return Table("borderless", cells, len(rows), cols, xs[0], ys[0], xs[-1], ys[-1])


def _col(xs: list[float], b: TextBox, at: float | None = None) -> int:
    x = (b.x0 + b.x1) / 2 if at is None else at
    for k in range(len(xs) - 1):
        if x < xs[k + 1]:
            return k
    return len(xs) - 2


def _inside(b: TextBox, t: Table) -> bool:
    cx, cy = (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2
    return t.x0 <= cx <= t.x1 and t.y0 <= cy <= t.y1


def find_tables(image: np.ndarray, boxes: list[TextBox], dpi: float, reader: Reader | None = None, _turned: bool = False) -> list[Table]:
    """All tables of a page image, in the image's pixel space."""
    import cv2

    gray = _gray(image)
    bw = _binary(gray)
    angle = skew_angle(bw, dpi)
    m_back: np.ndarray | None = None
    work_img, work_bw, work_boxes = image, bw, boxes
    if abs(angle) > 0.15:
        m = _rotation(bw.shape, angle)
        m_back = cv2.invertAffineTransform(m)
        h, w = bw.shape[:2]
        work_img = cv2.warpAffine(image, m, (w, h), flags=cv2.INTER_LINEAR, borderValue=(255, 255, 255) if image.ndim == 3 else 255)
        work_bw = _binary(_gray(work_img))
        work_boxes = [_move_box(b, m) for b in boxes]
    tables = ruled_tables(work_bw, dpi)
    rest = list(work_boxes)
    done: list[Table] = []
    for t in tables:
        inside = [b for b in rest if _inside(b, t)]
        if not _turned and inside and sum(1 for b in inside if b.vertical) * 5 >= len(inside) * 3:
            turned = _read_turned(work_img, t, dpi, reader)
            if turned:
                rest = [b for b in rest if not _inside(b, t)]
                done.append(turned)
                continue
        rest = assign(t, rest, work_bw, reader, work_img)
        # Line art (walls, frames) closes cells too: keep a grid only when text fills enough of it.
        with_text = sum(1 for c in t.cells if c.text)
        if with_text < max(3, 0.35 * len(t.cells)):
            rest.extend(b for c in t.cells for b, _ in c.boxes)
            continue
        t.header_rows = header_rows(t, work_bw)
        done.append(t)
    for t in borderless_tables(rest, dpi):
        if any(not (t.x1 < d.x0 or t.x0 > d.x1 or t.y1 < d.y0 or t.y0 > d.y1) for d in done):
            continue
        assign(t, [b for b in rest if _inside(b, t)], None, None, None)
        t.header_rows = header_rows(t, work_bw)
        done.append(t)
    for t in done:
        t.skew = round(angle, 2)
        if m_back is not None and not t.rotated:
            _unrotate(t, m_back)
    return sorted(done, key=lambda t: (t.y0, t.x0))[:MAX_TABLES]


def _unrotate(t: Table, m_back: np.ndarray) -> None:
    def back(x0: float, y0: float, x1: float, y1: float) -> tuple[float, float, float, float]:
        pts = np.array([[x0, y0, 1], [x1, y0, 1], [x0, y1, 1], [x1, y1, 1]], dtype=float) @ m_back.T
        return float(pts[:, 0].min()), float(pts[:, 1].min()), float(pts[:, 0].max()), float(pts[:, 1].max())

    t.x0, t.y0, t.x1, t.y1 = back(t.x0, t.y0, t.x1, t.y1)
    for c in t.cells:
        c.x0, c.y0, c.x1, c.y1 = back(c.x0, c.y0, c.x1, c.y1)


def _read_turned(image: np.ndarray, t: Table, dpi: float, reader: Reader | None) -> Table | None:
    """A table scanned sideways: turn its crop so the text reads left to right and find the grid again."""
    if reader is None:
        return None
    pad = 6
    x0, y0 = max(0, int(t.x0) - pad), max(0, int(t.y0) - pad)
    crop = image[y0 : int(t.y1) + pad, x0 : int(t.x1) + pad]
    best: tuple[float, Table, int] | None = None
    for k in (-1, 1):  # clockwise (text written bottom to top), then anticlockwise
        turned = np.ascontiguousarray(np.rot90(crop, k))
        got = reader(turned, True)
        if not got:
            continue
        inner = find_tables(turned, got, dpi, reader, _turned=True)
        if not inner:
            continue
        score = statistics.mean(b.score for b in got) * sum(1 for c in inner[0].cells if c.text)
        if best is None or score > best[0]:
            best = (score, inner[0], k)
    if best is None:
        return None
    _, inner, k = best
    ch, cw = crop.shape[:2]

    def back(bx0: float, by0: float, bx1: float, by1: float) -> tuple[float, float, float, float]:
        # Undo np.rot90(crop, k) for the corners, then move into page pixels.
        pts = []
        for x, y in ((bx0, by0), (bx1, by1)):
            if k == -1:  # clockwise: (x, y) in turned = (ch - 1 - y_orig, x_orig)
                ox, oy = y, ch - 1 - x
            else:  # anticlockwise: (x, y) in turned = (y_orig, cw - 1 - x_orig)
                ox, oy = cw - 1 - y, x
            pts.append((ox + x0, oy + y0))
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return min(xs), min(ys), max(xs), max(ys)

    inner.x0, inner.y0, inner.x1, inner.y1 = back(inner.x0, inner.y0, inner.x1, inner.y1)
    for c in inner.cells:
        c.x0, c.y0, c.x1, c.y1 = back(c.x0, c.y0, c.x1, c.y1)
    inner.rotated = 90
    return inner


def confidence(t: Table) -> float:
    """Mean cell confidence (cells with text count, empty ones only when nothing has text); lower for borderless guesses."""
    confs = [c.conf for c in t.cells if c.text] or [c.conf for c in t.cells]
    base = statistics.mean(confs) if confs else 0.0
    return round(base * (0.9 if t.detection == "borderless" else 1.0), 3)


def to_json(t: Table, index: int, per_pt: float) -> dict[str, Any]:
    """A table in PDF points (per_pt pixels per point), as the Core stores it."""
    p = lambda v: round(v / per_pt, 2)  # noqa: E731

    def box(x0: float, y0: float, x1: float, y1: float) -> dict[str, float]:
        return {"x": p(x0), "y": p(y0), "w": p(x1 - x0), "h": p(y1 - y0)}

    return {
        "index": index,
        "detection": t.detection,
        "box": box(t.x0, t.y0, t.x1, t.y1),
        "rows": t.rows,
        "cols": t.cols,
        "headerRows": t.header_rows,
        "rotated": t.rotated,
        "skew": t.skew,
        "confidence": confidence(t),
        "cells": [
            {
                "r": c.r, "c": c.c, "rs": c.rs, "cs": c.cs, "text": c.text, "conf": round(c.conf, 3), "box": box(c.x0, c.y0, c.x1, c.y1),
                **({"rotated": True} if c.rotated else {}),
            }
            for c in sorted(t.cells, key=lambda c: (c.r, c.c))
        ],
    }


def grid_rows(t: dict[str, Any]) -> list[list[str]]:
    """The cells of a table JSON as rows; a merged cell's text sits in its top-left slot."""
    out = [["" for _ in range(t["cols"])] for _ in range(t["rows"])]
    for c in t["cells"]:
        if c["r"] < t["rows"] and c["c"] < t["cols"]:
            out[c["r"]][c["c"]] = c["text"]
    return out
