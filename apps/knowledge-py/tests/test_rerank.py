"""Built-in reranker (rerank.py, LM20). A tiny SentencePiece model trained here and a fake ONNX
session, so no real reranker is downloaded. A real cross-encoder is not tested here."""

import json
import subprocess
import sys

import numpy as np
import pytest
import sentencepiece as spm_lib

from t3lab_knowledge import embed as e
from t3lab_knowledge import rerank as r


@pytest.fixture(scope="module")
def tiny_spm(tmp_path_factory: pytest.TempPathFactory) -> spm_lib.SentencePieceProcessor:
    d = tmp_path_factory.mktemp("spm")
    corpus = d / "corpus.txt"
    corpus.write_text("\n".join(["tường ngăn cháy EI 60", "phòng cháy chữa cháy", "fire door rating", "hành lang 2,6 m"] * 50), encoding="utf-8")
    spm_lib.SentencePieceTrainer.train(input=str(corpus), model_prefix=str(d / "m"), vocab_size=36, model_type="unigram", character_coverage=1.0, minloglevel=2)
    return spm_lib.SentencePieceProcessor(model_file=str(d / "m.model"))


def test_pair_ids_follow_xlmr_pairs(tiny_spm: spm_lib.SentencePieceProcessor) -> None:
    ids = r.pair_ids(tiny_spm, "fire door", "hành lang")
    q = [e.UNK if p == 0 else p + 1 for p in tiny_spm.encode("fire door", out_type=int)]
    assert ids[0] == e.BOS and ids[1 : 1 + len(q)] == q
    assert ids[1 + len(q) : 3 + len(q)] == [e.EOS, e.EOS] and ids[-1] == e.EOS


def test_pair_ids_cut_the_passage_first(tiny_spm: spm_lib.SentencePieceProcessor) -> None:
    ids = r.pair_ids(tiny_spm, "fire door", "hành lang 2,6 m " * 400, max_tokens=40)
    assert len(ids) == 40
    assert ids[: 1 + len(r._pieces(tiny_spm, "fire door"))][1:] == r._pieces(tiny_spm, "fire door")


def test_scores_from_one_or_two_logits() -> None:
    assert r.to_scores(np.array([[0.0], [10.0]])) == [0.5, pytest.approx(0.999955, abs=1e-6)]
    two = r.to_scores(np.array([[0.0, 0.0], [-3.0, 3.0]]))
    assert two[0] == 0.5 and two[1] > 0.99
    assert r.to_scores(np.array([-10.0]))[0] < 0.001


class FakeCrossEncoder:
    """Logit = how many of the pair's tokens equal the passage's first token minus 3: passages
    that repeat a piece score higher, so the order is easy to check. Padding must not count."""

    def run(self, _out: object, feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        self.seen = feed
        ids, mask = feed["input_ids"], feed["attention_mask"]
        rows = []
        for row, m in zip(ids, mask):
            real = row[m == 1]
            sep = int(np.where(real == e.EOS)[0][0])
            passage = real[sep + 2 : -1]
            rows.append([float((passage == passage[0]).sum()) - 3 if len(passage) else -5.0])
        return [np.array(rows, dtype=np.float32)]


def test_rerank_scores_each_passage_in_order(tiny_spm: spm_lib.SentencePieceProcessor, tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "model.onnx").write_bytes(b"x")
    (tmp_path / "sentencepiece.bpe.model").write_bytes(b"x")
    fake = FakeCrossEncoder()
    monkeypatch.setattr(r, "load", lambda *a, **k: e.Model(session=fake, spm=tiny_spm, inputs=["input_ids", "attention_mask"]))
    passages = ["fire", "fire fire fire fire fire fire", "hành lang"]
    out = r.rerank(str(tmp_path), "fire door", passages, batch=2)
    assert len(out["scores"]) == 3 and all(0 <= s <= 1 for s in out["scores"])
    assert out["scores"][1] > out["scores"][0]
    assert "token_type_ids" not in fake.seen


def test_rerank_finds_the_pack_files(tmp_path) -> None:
    (tmp_path / "reranker_int8.onnx").write_bytes(b"x")
    (tmp_path / "tok.model").write_bytes(b"x")
    assert r.find_files(str(tmp_path)) == ("reranker_int8.onnx", "tok.model")
    (tmp_path / "other.onnx").write_bytes(b"x")
    with pytest.raises(FileNotFoundError):
        r.find_files(str(tmp_path))


def test_rerank_checks_its_input(tmp_path) -> None:
    with pytest.raises(ValueError):
        r.rerank(str(tmp_path), "", ["x"])
    with pytest.raises(ValueError):
        r.rerank(str(tmp_path), "q", "not a list")  # type: ignore[arg-type]
    assert r.rerank(str(tmp_path), "q", []) == {"scores": []}


def test_worker_refuses_a_missing_folder() -> None:
    p = subprocess.run(
        [sys.executable, "-m", "t3lab_knowledge"],
        input=json.dumps({"id": 1, "method": "rerank", "params": {"model_dir": "/no/such/folder", "query": "q", "passages": ["p"]}}) + "\n",
        capture_output=True, text=True, timeout=120, check=True,
    )
    lines = [json.loads(x) for x in p.stdout.splitlines() if x.strip()]
    assert lines[1]["id"] == 1 and "not found" in lines[1]["error"]["message"]
