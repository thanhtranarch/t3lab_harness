"""Local text embeddings with ONNX (docs/architecture.md 2.6, Knowledge 3).

The model files (multilingual-e5-small: the ONNX graph and its SentencePiece model) are
downloaded by the Core on the user's Install click, pinned by revision and SHA-256, into
the data folder. This module only reads them: it never downloads anything.

e5 models need a prefix on every text: "query: " for search queries and "passage: " for
the chunks that are searched. The vector is the mean of the last hidden states over the
real tokens, scaled to unit length (as in the model card).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .threads import default_threads

#: XLM-RoBERTa special ids (fairseq order) and the offset of SentencePiece ids.
BOS, PAD, EOS, UNK = 0, 1, 2, 3
SPM_OFFSET = 1
MAX_TOKENS = 512
PREFIXES = {"query": "query: ", "passage": "passage: "}


@dataclass
class Model:
    session: Any
    spm: Any
    inputs: list[str]


_models: dict[str, Model] = {}


def tokenize(spm: Any, text: str, max_tokens: int = MAX_TOKENS) -> list[int]:
    """Token ids as the Hugging Face XLMRobertaTokenizer makes them: <s> pieces </s>, ids shifted by one, unknown -> <unk>."""
    pieces = spm.encode(text, out_type=int)
    ids = [UNK if p == 0 else p + SPM_OFFSET for p in pieces][: max_tokens - 2]
    return [BOS, *ids, EOS]


def load(model_dir: str, onnx_file: str, spm_file: str) -> Model:
    key = f"{model_dir}|{onnx_file}"
    m = _models.get(key)
    if m is not None:
        return m
    import onnxruntime as ort
    import sentencepiece as spm_lib

    base = Path(model_dir)
    opts = ort.SessionOptions()
    # Embedding runs in the background: see threads.py for the default and the T3_EMBED_THREADS override.
    opts.intra_op_num_threads = default_threads("embed")
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(base / onnx_file), sess_options=opts, providers=["CPUExecutionProvider"])
    spm = spm_lib.SentencePieceProcessor(model_file=str(base / spm_file))
    m = Model(session=session, spm=spm, inputs=[i.name for i in session.get_inputs()])
    _models[key] = m
    return m


def embed(model_dir: str, texts: list[str], kind: str = "passage", onnx_file: str = "model.onnx", spm_file: str = "sentencepiece.bpe.model", batch: int = 16) -> dict[str, Any]:
    if kind not in PREFIXES:
        raise ValueError(f"kind must be query or passage, not {kind!r}")
    if not isinstance(texts, list) or not all(isinstance(t, str) for t in texts):
        raise ValueError("texts must be a list of strings")
    m = load(model_dir, onnx_file, spm_file)
    prefix = PREFIXES[kind]
    out: list[list[float]] = []
    for start in range(0, len(texts), batch):
        ids = [tokenize(m.spm, prefix + t) for t in texts[start : start + batch]]
        width = max(len(x) for x in ids)
        input_ids = np.full((len(ids), width), PAD, dtype=np.int64)
        mask = np.zeros((len(ids), width), dtype=np.int64)
        for i, x in enumerate(ids):
            input_ids[i, : len(x)] = x
            mask[i, : len(x)] = 1
        feed = {"input_ids": input_ids, "attention_mask": mask}
        if "token_type_ids" in m.inputs:
            feed["token_type_ids"] = np.zeros_like(input_ids)
        hidden = m.session.run(None, {k: v for k, v in feed.items() if k in m.inputs})[0]
        w = mask[:, :, None].astype(np.float32)
        pooled = (hidden * w).sum(axis=1) / np.clip(w.sum(axis=1), 1e-9, None)
        pooled /= np.clip(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12, None)
        out.extend(pooled.astype(float).round(6).tolist())
    return {"vectors": out, "dims": len(out[0]) if out else 0}
