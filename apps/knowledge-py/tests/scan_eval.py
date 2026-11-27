"""Stage 1 accuracy on the synthetic scanned tables (scan_fixtures.py).

    uv run python tests/scan_eval.py                    # prints the numbers
    uv run python tests/scan_eval.py --write FILE.json  # also writes drafts + truth for the Core's stage 2 tests
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parent))

from scan_fixtures import fixtures, match_table, save_pdf, score, truth_by_cell, truth_json  # noqa: E402

from t3lab_knowledge.ocr import ocr_page  # noqa: E402


def run(tmp: Path) -> list[dict[str, Any]]:
    out = []
    for fx in fixtures():
        pdf = save_pdf(fx, tmp / f"{fx.name}.pdf")
        r = ocr_page(str(pdf), 1)
        truth = truth_json(fx)
        table = match_table(r["tables"], truth)
        out.append({"name": fx.name, "truth": truth, "table": table, "tables": len(r["tables"]), "score": score(table, truth), "ms": r["ms"], "tablesMs": r.get("tablesMs")})
    return out


def summary(results: list[dict[str, Any]]) -> dict[str, Any]:
    cells = sum(r["score"]["cells"] for r in results)
    exact = sum(r["score"]["exact"] for r in results)
    folded = sum(r["score"]["folded"] for r in results)
    spans = sum(r["score"]["spans"] for r in results)
    return {"cells": cells, "exact": exact, "folded": folded, "spans": spans, "exactRate": round(exact / cells, 3), "foldedRate": round(folded / cells, 3), "spanRate": round(spans / cells, 3)}


def main() -> None:
    with tempfile.TemporaryDirectory() as d:
        results = run(Path(d))
    for r in results:
        s = r["score"]
        print(f"{r['name']:22} found={s['found']} tables={r['tables']} grid={s.get('grid')} header={s.get('header')} exact={s['exact']}/{s['cells']} folded={s['folded']}/{s['cells']} spans={s['spans']}/{s['cells']} conf={s.get('confidence')} ms={r['ms']}")
        for want, got in s["misses"]:
            print(f"    want {want!r:28} got {got!r}")
    print(json.dumps(summary(results)))
    if len(sys.argv) > 2 and sys.argv[1] == "--write":
        drafts = [{"name": r["name"], "draft": r["table"], "truth": r["truth"], "truthByCell": truth_by_cell(r["table"], r["truth"]) if r["table"] else {}, "stage1": r["score"]} for r in results]
        Path(sys.argv[2]).write_text(json.dumps({"note": "Written by apps/knowledge-py/tests/scan_eval.py --write: stage 1 drafts of the synthetic scanned tables, with the true text per found cell.", "summary": summary(results), "fixtures": drafts}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
