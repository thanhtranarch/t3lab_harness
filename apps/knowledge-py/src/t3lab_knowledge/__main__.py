"""Worker entry point: one JSON request per line on stdin, one JSON reply per line on stdout.

    -> {"id": 1, "method": "ocr_page", "params": {"path": "C:/.../set.pdf", "page": 3}}
    <- {"id": 1, "result": {"page": 3, "width": 2384.0, "height": 1684.0, "items": [...], "ms": 8100}}
    <- {"id": 2, "error": {"message": "page 9 is outside 1..3"}}
    -> {"id": 3, "method": "embed", "params": {"model_dir": "...", "onnx": "model.onnx", "texts": ["..."], "kind": "query"}}
    <- {"id": 3, "result": {"vectors": [[...384 floats...]], "dims": 384}}

The first line written is {"ready": true, ...}. Logs go to stderr. Requests run one
at a time; the Core queues them. The worker exits when stdin closes.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any

from . import __version__


def info() -> dict[str, Any]:
    from importlib.metadata import version

    return {
        "worker": __version__,
        "python": sys.version.split()[0],
        "rapidocr": version("rapidocr"),
        "onnxruntime": version("onnxruntime"),
        "pypdfium2": version("pypdfium2"),
        "sentencepiece": version("sentencepiece"),
        "models": ["PP-OCRv6_det_small", "PP-OCRv6_rec_small", "ch_ppocr_mobile_v2.0_cls"],
    }


def handle(method: str, params: dict[str, Any]) -> Any:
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
        return ocr_page(path, page, int(params.get("dpi") or DEFAULT_DPI))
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
            reply = {"id": rid, "result": handle(str(msg.get("method")), msg.get("params") or {})}
        except Exception as err:  # every error goes back to the Core, the worker keeps running
            traceback.print_exc(file=sys.stderr)
            reply = {"id": rid, "error": {"message": str(err) or type(err).__name__}}
        out.write(json.dumps(reply) + "\n")
        out.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
