"""Tables in PDFs with a text layer (docs/architecture.md 8.1, v1 formats). Needs the "formats" extra.

pdfplumber (MIT) finds ruled tables from the lines drawn on the page and reads the words in
each cell. Pages without a text layer (scans) are listed in `scanned`: their tables come from
the OCR of the page (scan_tables.py, called by ocr_page), which finds the cell grid from the
ruling lines in the image and not from the OCR boxes alone. Coordinates are PDF points of the page as shown, origin top left (as the viewer).
"""

from __future__ import annotations

import re
import time
from typing import Any, Callable

MAX_PAGES = 600
MAX_ROWS = 2000
Progress = Callable[[dict[str, Any]], None]


def _cell(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()


def clean_rows(rows: list[list[Any]]) -> list[list[str]]:
    """Cell text without line breaks; empty rows and empty columns dropped."""
    out = [[_cell(c) for c in r] for r in rows if r]
    out = [r for r in out if any(r)]
    if not out:
        return []
    width = max(len(r) for r in out)
    out = [r + [""] * (width - len(r)) for r in out]
    keep = [j for j in range(width) if any(r[j] for r in out)]
    return [[r[j] for j in keep] for r in out]


def extract_tables(path: str, pages: list[int] | None = None, progress: Progress | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    import pdfplumber

    tables: list[dict[str, Any]] = []
    scanned: list[int] = []
    with pdfplumber.open(path) as pdf:
        n = len(pdf.pages)
        want = sorted({p for p in pages if 1 <= p <= n}) if pages else list(range(1, min(n, MAX_PAGES) + 1))
        for k, no in enumerate(want):
            if progress and k % 10 == 0:
                progress({"stage": "finding tables", "done": k, "total": len(want)})
            page = pdf.pages[no - 1]
            if not page.chars:
                scanned.append(no)
                page.close()
                continue
            for i, t in enumerate(page.find_tables()):
                rows = clean_rows(t.extract())
                if len(rows) < 2 or len(rows[0]) < 2:
                    continue
                x0, top, x1, bottom = t.bbox
                tables.append({
                    "page": no,
                    "index": i + 1,
                    "box": {"x": round(x0, 2), "y": round(top, 2), "w": round(x1 - x0, 2), "h": round(bottom - top, 2)},
                    "rows": rows[:MAX_ROWS],
                    "truncated": len(rows) > MAX_ROWS,
                })
            page.close()
    return {"pages": n, "read": len(want), "tables": tables, "scanned": scanned, "ms": int((time.perf_counter() - t0) * 1000)}
