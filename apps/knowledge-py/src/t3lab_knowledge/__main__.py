"""Worker entry point: one JSON request per line on stdin, one JSON reply per line on stdout.

    -> {"id": 1, "method": "ocr_page", "params": {"path": "C:/.../set.pdf", "page": 3}}
    <- {"id": 1, "result": {"page": 3, "width": 2384.0, "height": 1684.0, "items": [...], "ms": 8100}}
    <- {"id": 2, "error": {"message": "page 9 is outside 1..3"}}
    -> {"id": 3, "method": "embed", "params": {"model_dir": "...", "onnx": "model.onnx", "texts": ["..."], "kind": "query"}}
    <- {"id": 3, "result": {"vectors": [[...384 floats...]], "dims": 384}}
    -> {"id": 4, "method": "rerank", "params": {"model_dir": "...", "query": "...", "passages": ["..."]}}
    <- {"id": 4, "result": {"scores": [0.91, 0.07]}}

ocr_page also returns the tables found on the page ("tables", stage 1 of scanned tables);
scan_tables finds them again from OCR lines read earlier ({"path", "page", "items"}).

ids_read reads an IDS 1.0 file ({"path"}); ids_check checks an IFC file with it ({"path": ids, "ifc": ifc}).

Long requests (dxf_extract, ifc_extract, ids_check, tables_extract, vecmap) also write progress lines
before their reply: {"id": 4, "progress": {"stage": "reading properties", "done": 250, "total": 900}}.

The first line written is {"ready": true, ...}. Logs go to stderr. Requests run one
at a time; the Core queues them. The worker exits when stdin closes.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any, Callable

from . import __version__

#: Optional package groups (pyproject.toml [project.optional-dependencies]) and a package that shows each is installed.
EXTRAS = {"formats": ["ezdxf", "ifcopenshell", "pdfplumber"], "umap": ["umap-learn"], "llm": ["onnxruntime-genai"]}


def extras() -> dict[str, dict[str, str] | None]:
    """Installed extras with their package versions; None for an extra that is not installed."""
    from importlib.metadata import PackageNotFoundError, version

    out: dict[str, dict[str, str] | None] = {}
    for name, pkgs in EXTRAS.items():
        try:
            out[name] = {p: version(p) for p in pkgs}
        except PackageNotFoundError:
            out[name] = None
    return out


def info() -> dict[str, Any]:
    from importlib.metadata import version

    return {
        "extras": extras(),
        "worker": __version__,
        "python": sys.version.split()[0],
        "rapidocr": version("rapidocr"),
        "onnxruntime": version("onnxruntime"),
        "pypdfium2": version("pypdfium2"),
        "sentencepiece": version("sentencepiece"),
        "models": ["PP-OCRv6_det_small", "PP-OCRv6_rec_small", "ch_ppocr_mobile_v2.0_cls"],
    }


def _file(params: dict[str, Any]) -> str:
    path = params.get("path")
    if not isinstance(path, str):
        raise ValueError("path (string) is required")
    if not os.path.isfile(path):
        raise FileNotFoundError(f"file not found: {path}")
    return path


def _needs(extra: str) -> None:
    if extras().get(extra) is None:
        what = {"formats": "CAD/IFC formats", "umap": "UMAP", "llm": "The built-in local model runtime"}.get(extra, extra)
        raise RuntimeError(f"{what} are not installed in the knowledge worker. Turn them on in Connections, Knowledge worker.")


def handle(method: str, params: dict[str, Any], progress: Callable[[dict[str, Any]], None] | None = None) -> Any:
    if method == "ping":
        return {"ok": True}
    if method == "info":
        return info()
    if method == "ocr_page":
        from .ocr import DEFAULT_DPI, ocr_page

        path = params.get("path")
        page = params.get("page")
        if not isinstance(path, str) or not isinstance(page, int):
            raise ValueError("path (string) and page (integer) are required")
        if not os.path.isfile(path):
            raise FileNotFoundError(f"file not found: {path}")
        return ocr_page(path, page, int(params.get("dpi") or DEFAULT_DPI), tables=params.get("tables") is not False)
    if method == "scan_tables":
        from .ocr import DEFAULT_DPI, scan_tables

        page = params.get("page")
        if not isinstance(page, int):
            raise ValueError("page (integer) is required")
        items = params.get("items")
        return scan_tables(_file(params), page, items if isinstance(items, list) else None, int(params.get("dpi") or DEFAULT_DPI))
    if method == "table_crop":
        from .ocr import table_crop

        page, box = params.get("page"), params.get("box")
        if not isinstance(page, int) or not isinstance(box, dict):
            raise ValueError("page (integer) and box ({x, y, w, h} in points) are required")
        return table_crop(_file(params), page, {k: float(box[k]) for k in ("x", "y", "w", "h")}, int(params.get("max_side") or 1568), int(params.get("max_bytes") or 4_000_000))
    if method == "embed":
        from .embed import embed

        model_dir = params.get("model_dir")
        if not isinstance(model_dir, str) or not os.path.isdir(model_dir):
            raise FileNotFoundError(f"model folder not found: {model_dir}")
        return embed(
            model_dir,
            params.get("texts") or [],
            str(params.get("kind") or "passage"),
            onnx_file=str(params.get("onnx") or "model.onnx"),
            spm_file=str(params.get("spm") or "sentencepiece.bpe.model"),
        )
    if method == "rerank":
        from .rerank import rerank

        model_dir = params.get("model_dir")
        if not isinstance(model_dir, str) or not os.path.isdir(model_dir):
            raise FileNotFoundError(f"model folder not found: {model_dir}")
        return rerank(model_dir, params.get("query") or "", params.get("passages") or [])
    if method == "extras":
        return extras()
    if method == "dxf_extract":
        from .dxf import check_not_dwg, dxf_extract

        path = _file(params)
        check_not_dwg(path)
        _needs("formats")
        return dxf_extract(path, progress)
    if method == "ifc_extract":
        _needs("formats")
        from .ifc import MAX_ELEMENTS, ifc_extract

        return ifc_extract(_file(params), progress, int(params.get("max_elements") or MAX_ELEMENTS))
    if method == "ids_read":
        from .ids import ids_read

        return ids_read(_file(params))
    if method == "ids_check":
        _needs("formats")
        from .ids import ids_check

        ifc = params.get("ifc")
        if not isinstance(ifc, str) or not os.path.isfile(ifc):
            raise FileNotFoundError(f"IFC file not found: {ifc}")
        return ids_check(_file(params), ifc, progress)
    if method == "tables_extract":
        _needs("formats")
        from .tables import extract_tables

        pages = params.get("pages")
        return extract_tables(_file(params), [int(p) for p in pages] if isinstance(pages, list) else None, progress)
    if method == "vecmap":
        from .vecmap import vecmap

        cache = params.get("cache_dir")
        return vecmap(_file(params), int(params["n"]), int(params["dims"]), str(params.get("method") or "pca"), str(cache) if cache else None, params.get("key"))
    if method == "vecmap_transform":
        from .vecmap import vecmap_transform

        return vecmap_transform(str(params["cache_dir"]), str(params["key"]), str(params.get("method") or "pca"), params.get("vectors") or [])
    raise ValueError(f"unknown method: {method}")


def main() -> int:
    out = sys.stdout
    # Anything a library prints must not break the protocol on stdout.
    sys.stdout = sys.stderr
    out.write(json.dumps({"ready": True, "worker": __version__}) + "\n")
    out.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid: Any = None
        try:
            msg = json.loads(line)
            rid = msg.get("id")

            def progress(p: dict[str, Any], rid: Any = rid) -> None:
                out.write(json.dumps({"id": rid, "progress": p}) + "\n")
                out.flush()

            reply = {"id": rid, "result": handle(str(msg.get("method")), msg.get("params") or {}, progress)}
        except Exception as err:  # every error goes back to the Core, the worker keeps running
            traceback.print_exc(file=sys.stderr)
            reply = {"id": rid, "error": {"message": str(err) or type(err).__name__}}
        out.write(json.dumps(reply) + "\n")
        out.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
