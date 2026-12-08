"""Thread settings of the ONNX Runtime sessions (threads.py, embed.py, ocr.py)."""

from pathlib import Path
from typing import Any

import pytest

from t3lab_knowledge import embed as e
from t3lab_knowledge import ocr
from t3lab_knowledge import threads as t

HT_CPUINFO = "\n\n".join(f"processor\t: {i}\nphysical id\t: 0\ncore id\t\t: {i % 2}\n" for i in range(4))
TWO_SOCKETS = "\n\n".join(f"processor\t: {i}\nphysical id\t: {i // 2}\ncore id\t\t: {i % 2}\n" for i in range(4))


def test_default_is_half_the_physical_cores_between_1_and_the_cap() -> None:
    d = lambda n: t.default_threads("embed", logical=n, physical=n, env={})  # noqa: E731
    assert [d(n) for n in (1, 2, 3, 4, 8, 16, 64)] == [1, 1, 1, 2, 4, 4, 4]


def test_hyperthreads_are_not_counted_and_affinity_limits() -> None:
    # 8 logical cores that are 4 physical ones: 2 threads, not 4.
    assert t.default_threads("ocr", logical=8, physical=4, env={}) == 2
    # The process was pinned to 2 cores of a 16-core machine.
    assert t.default_threads("ocr", logical=2, physical=16, env={}) == 1


def test_environment_overrides_per_session_then_for_both() -> None:
    env = {"T3_ORT_THREADS": "3", "T3_EMBED_THREADS": "6"}
    assert t.default_threads("embed", logical=4, physical=4, env=env) == 6
    assert t.default_threads("ocr", logical=4, physical=4, env=env) == 3
    # Nonsense is ignored, not an error.
    for bad in ("0", "-2", "many", ""):
        assert t.default_threads("ocr", logical=8, physical=8, env={"T3_OCR_THREADS": bad}) == 4


def test_physical_cores_from_cpuinfo() -> None:
    assert t.physical_cores(HT_CPUINFO) <= 2
    assert t.physical_cores("model name: x\n") == t.logical_cores()  # no core ids (some VMs, ARM): the logical count
    assert t.physical_cores(TWO_SOCKETS) <= 4


def test_embed_session_gets_the_setting(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    seen: dict[str, Any] = {}

    class Opts:
        intra_op_num_threads = 0
        inter_op_num_threads = 0

    class Session:
        def __init__(self, path: str, sess_options: Opts, providers: list[str]) -> None:
            seen["opts"] = sess_options

        def get_inputs(self) -> list[Any]:
            return []

    import onnxruntime as ort
    import sentencepiece as spm_lib

    monkeypatch.setattr(ort, "SessionOptions", Opts)
    monkeypatch.setattr(ort, "InferenceSession", Session)
    monkeypatch.setattr(spm_lib, "SentencePieceProcessor", lambda model_file: object())
    monkeypatch.setenv("T3_EMBED_THREADS", "3")
    e._models.clear()
    e.load(str(tmp_path), "m.onnx", "s.model")
    assert (seen["opts"].intra_op_num_threads, seen["opts"].inter_op_num_threads) == (3, 1)
    e._models.clear()


def test_ocr_engine_gets_the_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}
    import rapidocr

    class Fake:
        def __init__(self, params: dict[str, Any]) -> None:
            seen.update(params)

    monkeypatch.setattr(rapidocr, "RapidOCR", Fake)
    monkeypatch.setenv("T3_OCR_THREADS", "2")
    monkeypatch.setattr(ocr, "_engine", None)
    ocr.engine()
    assert seen["EngineConfig.onnxruntime.intra_op_num_threads"] == 2
    assert seen["EngineConfig.onnxruntime.inter_op_num_threads"] == 1
    monkeypatch.setattr(ocr, "_engine", None)
