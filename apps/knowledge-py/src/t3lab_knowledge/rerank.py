"""Built-in reranker (LM20): a cross-encoder in ONNX scores (query, passage) pairs on this PC.

The model comes from an installed model pack of kind "rerank" (the Core downloads it on the
user's click, from the pack list; no model or URL is named here). This module only reads the
pack folder: the ONNX graph (model.onnx, or the only *.onnx there) and the SentencePiece model
(sentencepiece.bpe.model, or the only *.model there). It expects an XLM-RoBERTa style
cross-encoder: each pair is <s> query </s></s> passage </s> and the first output is one logit
per pair (or two, then the second is "relevant"). Scores are mapped into 0..1.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from .embed import BOS, EOS, PAD, SPM_OFFSET, UNK, load

MAX_TOKENS = 512
#: Pieces of the query kept; the passage gets the rest of MAX_TOKENS.
MAX_QUERY_TOKENS = 128


def find_files(model_dir: str) -> tuple[str, str]:
    """The ONNX file and SentencePiece file names in a rerank pack folder."""
    base = Path(model_dir)

    def pick(preferred: str, pattern: str) -> str:
        if (base / preferred).is_file():
            return preferred
        found = sorted(p.name for p in base.glob(pattern) if p.is_file())
        if len(found) != 1:
            raise FileNotFoundError(f"the rerank pack needs {preferred} or exactly one {pattern} file in {model_dir}, found {len(found)}")
        return found[0]

    return pick("model.onnx", "*.onnx"), pick("sentencepiece.bpe.model", "*.model")


def _pieces(spm: Any, text: str) -> list[int]:
    return [UNK if p == 0 else p + SPM_OFFSET for p in spm.encode(text, out_type=int)]


def pair_ids(spm: Any, query: str, passage: str, max_tokens: int = MAX_TOKENS) -> list[int]:
    """<s> query </s></s> passage </s>, the query cut to MAX_QUERY_TOKENS and the passage to the rest."""
    q = _pieces(spm, query)[:MAX_QUERY_TOKENS]
    room = max(0, max_tokens - len(q) - 4)
    p = _pieces(spm, passage)[:room]
    return [BOS, *q, EOS, EOS, *p, EOS]


def to_scores(logits: np.ndarray) -> list[float]:
    """One logit per pair -> sigmoid; two -> softmax of the second ("relevant")."""
    x = np.asarray(logits, dtype=np.float64)
    if x.ndim == 1:
        x = x[:, None]
    if x.shape[1] >= 2:
        z = x[:, :2] - x[:, :2].max(axis=1, keepdims=True)
        e = np.exp(z)
        s = e[:, 1] / e.sum(axis=1)
    else:
        s = 1 / (1 + np.exp(-x[:, 0]))
    return [round(float(v), 6) for v in s]


def rerank(model_dir: str, query: str, passages: list[str], batch: int = 8) -> dict[str, Any]:
    if not isinstance(query, str) or not query.strip():
        raise ValueError("query must be a non-empty string")
    if not isinstance(passages, list) or not all(isinstance(p, str) for p in passages):
        raise ValueError("passages must be a list of strings")
    if not passages:
        return {"scores": []}
    onnx_file, spm_file = find_files(model_dir)
    m = load(model_dir, onnx_file, spm_file)
    out: list[float] = []
    for start in range(0, len(passages), batch):
        ids = [pair_ids(m.spm, query, p) for p in passages[start : start + batch]]
        width = max(len(x) for x in ids)
        input_ids = np.full((len(ids), width), PAD, dtype=np.int64)
        mask = np.zeros((len(ids), width), dtype=np.int64)
        for i, x in enumerate(ids):
            input_ids[i, : len(x)] = x
            mask[i, : len(x)] = 1
        feed = {"input_ids": input_ids, "attention_mask": mask}
        if "token_type_ids" in m.inputs:
            feed["token_type_ids"] = np.zeros_like(input_ids)
        logits = m.session.run(None, {k: v for k, v in feed.items() if k in m.inputs})[0]
        out.extend(to_scores(logits))
    return {"scores": out}
