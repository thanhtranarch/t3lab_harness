"""Local embeddings (embed.py).

The real-model test needs the pinned multilingual-e5-small files (about 123 MB). Point
T3_E5_DIR at a folder with model_qint8_avx512_vnni.onnx and sentencepiece.bpe.model,
or it is skipped. The other tests use a tiny SentencePiece model trained here and a fake
ONNX session, so they always run.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import sentencepiece as spm_lib

from t3lab_knowledge import embed as e

E5_DIR = os.environ.get("T3_E5_DIR")
E5_ONNX = "model_qint8_avx512_vnni.onnx"


@pytest.fixture(scope="module")
def tiny_spm(tmp_path_factory: pytest.TempPathFactory) -> spm_lib.SentencePieceProcessor:
    d = tmp_path_factory.mktemp("spm")
    corpus = d / "corpus.txt"
    corpus.write_text("\n".join(["query: tường ngăn cháy EI 60", "passage: phòng cháy chữa cháy", "fire door rating", "hành lang 2,6 m"] * 50), encoding="utf-8")
    spm_lib.SentencePieceTrainer.train(input=str(corpus), model_prefix=str(d / "m"), vocab_size=40, model_type="unigram", character_coverage=1.0, minloglevel=2)
    return spm_lib.SentencePieceProcessor(model_file=str(d / "m.model"))


def test_tokenize_adds_special_tokens_and_offset(tiny_spm: spm_lib.SentencePieceProcessor) -> None:
    ids = e.tokenize(tiny_spm, "passage: phòng cháy")
    raw = tiny_spm.encode("passage: phòng cháy", out_type=int)
    assert ids[0] == e.BOS and ids[-1] == e.EOS
    assert ids[1:-1] == [e.UNK if p == 0 else p + 1 for p in raw]


def test_tokenize_cuts_long_text(tiny_spm: spm_lib.SentencePieceProcessor) -> None:
    ids = e.tokenize(tiny_spm, "fire door rating " * 400, max_tokens=32)
    assert len(ids) == 32 and ids[-1] == e.EOS


class FakeSession:
    """Hidden state = token id in every dimension, so mean pooling is easy to check."""

    def run(self, _out: object, feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        ids = feed["input_ids"].astype(np.float32)
        return [np.repeat(ids[:, :, None], 4, axis=2)]


def test_mean_pooling_ignores_padding(tiny_spm: spm_lib.SentencePieceProcessor, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(e, "load", lambda *a, **k: e.Model(session=FakeSession(), spm=tiny_spm, inputs=["input_ids", "attention_mask"]))
    out = e.embed("unused", ["fire", "fire door rating hành lang"], "query")
    assert out["dims"] == 4
    for v in out["vectors"]:
        assert abs(np.linalg.norm(v) - 1) < 1e-5  # unit length; padding (id 1) did not count


def test_kind_must_be_known() -> None:
    with pytest.raises(ValueError):
        e.embed("unused", ["x"], "document")


@pytest.mark.skipif(not E5_DIR or not (Path(E5_DIR) / E5_ONNX).exists(), reason="set T3_E5_DIR to the downloaded multilingual-e5-small files")
def test_real_e5_ranks_vietnamese_and_english() -> None:
    q = e.embed(E5_DIR, ["Chiều cao thông thủy tối thiểu của hành lang?", "fire rating of door D-104"], "query", onnx_file=E5_ONNX)
    p = e.embed(E5_DIR, ["Chiều cao thông thủy tối thiểu của hành lang: 2,6 m.", "Door D-104 fire rated EI60.", "Risers: minimum 150 mm."], "passage", onnx_file=E5_ONNX)
    assert q["dims"] == 384
    sims = np.array(q["vectors"]) @ np.array(p["vectors"]).T
    assert sims[0].argmax() == 0 and sims[1].argmax() == 1


@pytest.mark.skipif(not E5_DIR or not (Path(E5_DIR) / E5_ONNX).exists(), reason="set T3_E5_DIR to the downloaded multilingual-e5-small files")
def test_worker_embed_over_stdio() -> None:
    p = subprocess.run(
        [sys.executable, "-m", "t3lab_knowledge"],
        input=json.dumps({"id": 1, "method": "embed", "params": {"model_dir": E5_DIR, "onnx": E5_ONNX, "texts": ["tường ngăn cháy"], "kind": "passage"}}) + "\n",
        capture_output=True, text=True, timeout=120, check=True,
    )
    lines = [json.loads(x) for x in p.stdout.splitlines() if x.strip()]
    assert lines[0]["ready"] is True
    assert lines[1]["id"] == 1 and len(lines[1]["result"]["vectors"][0]) == 384
