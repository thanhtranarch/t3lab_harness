"""Built-in local model server (llm_server.py, llm_tools.py, llm_engine.py; LM15, O18).

The engine is a fake with the same methods as OrtEngine: CI has no model folder (a real model is
gigabytes and comes from a pack the user installs). The ONNX Runtime GenAI part is only checked for
its import and its clear error on a folder without genai_config.json.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Iterator

import pytest

from t3lab_knowledge import llm_engine as le
from t3lab_knowledge.llm_server import Runtime, find_models, serve
from t3lab_knowledge.llm_tools import StreamSplitter, parse_tool_calls, template_messages

TOKEN = "t" * 32


class FakeEngine:
    """Answers with a scripted text, split into small pieces; records loads and requests."""

    def __init__(self, script: list[str] | None = None) -> None:
        self.script = script or ["Hello", " world"]
        self.loads: list[tuple[str, le.RuntimeSettings]] = []
        self.unloads = 0
        self.requests: list[le.GenerateRequest] = []

    def load(self, model_dir: str, settings: le.RuntimeSettings) -> None:
        self.loads.append((model_dir, settings))

    def unload(self) -> None:
        self.unloads += 1

    def generate(self, req: le.GenerateRequest, usage: le.Usage) -> Iterator[str]:
        self.requests.append(req)
        usage.prompt = 10
        for p in self.script:
            if usage.completion >= req.max_tokens or req.cancelled():
                return
            usage.completion += 1
            yield p


def model_dir(root: Path, rel: str, ctx: int = 8192, settings: dict[str, Any] | None = None) -> Path:
    d = root / rel
    d.mkdir(parents=True)
    (d / "genai_config.json").write_text(json.dumps({"model": {"context_length": ctx}}), encoding="utf-8")
    if settings is not None:
        (d / "t3lab-runtime.json").write_text(json.dumps(settings), encoding="utf-8")
    return d


@pytest.fixture()
def server(tmp_path: Path):
    model_dir(tmp_path, "starter/chat", 4096, {"contextTokens": 2048, "threads": 3})
    model_dir(tmp_path, "standard", 32768)
    eng = FakeEngine()
    rt = Runtime(eng, str(tmp_path))
    httpd = serve(rt, TOKEN)
    yield f"http://127.0.0.1:{httpd.server_port}", eng, rt
    httpd.shutdown()


def call(url: str, path: str, body: Any = None, token: str = TOKEN) -> tuple[int, Any]:
    req = urllib.request.Request(url + path, data=None if body is None else json.dumps(body).encode(), method="GET" if body is None else "POST", headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if r.headers.get("content-type") == "application/json" else raw)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


# --------------------------------------------------------------------------- tool calls


def test_parse_hermes_calls_and_keep_text() -> None:
    text, calls = parse_tool_calls('Let me check.\n<tool_call>{"name": "revit__count", "arguments": {"category": "Doors"}}</tool_call>\n<tool_call>{"name": "revit__list", "arguments": {}}</tool_call>')
    assert text == "Let me check."
    assert [c["function"]["name"] for c in calls] == ["revit__count", "revit__list"]
    assert json.loads(calls[0]["function"]["arguments"]) == {"category": "Doors"}
    assert calls[0]["id"].startswith("call_") and calls[0]["id"] != calls[1]["id"]


def test_parse_mistral_bare_and_fenced_calls() -> None:
    _, calls = parse_tool_calls('[TOOL_CALLS][{"name": "a", "arguments": {"x": 1}}]')
    assert calls[0]["function"]["name"] == "a"
    _, calls = parse_tool_calls('{"name": "b", "arguments": "{\\"y\\": 2}"}')
    assert json.loads(calls[0]["function"]["arguments"]) == {"y": 2}
    _, calls = parse_tool_calls('```json\n{"name": "c", "parameters": {}}\n```')
    assert calls[0]["function"]["name"] == "c"


def test_unknown_tool_and_plain_json_stay_text() -> None:
    text, calls = parse_tool_calls('<tool_call>{"name": "rm_rf", "arguments": {}}</tool_call>', {"revit__count"})
    assert calls == [] and "rm_rf" in text
    text, calls = parse_tool_calls('{"rooms": 12}')
    assert calls == [] and text == '{"rooms": 12}'
    text, calls = parse_tool_calls("<tool_call>not json</tool_call>")
    assert calls == []


def test_splitter_streams_text_and_holds_calls() -> None:
    s = StreamSplitter(tools=True)
    out = "".join(s.feed(p) for p in ["Đang ", "đếm <to", "ol_call>", '{"name": "n", "arguments": {}}', "</tool_call>"])
    assert out == "Đang đếm "
    rest, calls = s.finish({"n"})
    assert rest == "" and calls[0]["function"]["name"] == "n"
    s = StreamSplitter(tools=True)
    assert s.feed("a <") == "a "  # "<" could start a marker: held
    assert s.feed("b> c") == "<b> c"
    assert s.finish() == ("", [])


def test_splitter_holds_answer_that_starts_as_json() -> None:
    s = StreamSplitter(tools=True)
    assert s.feed('{"name": "x", ') == "" and s.feed('"arguments": {}}') == ""
    rest, calls = s.finish({"x"})
    assert rest == "" and len(calls) == 1


def test_template_messages_objects_for_arguments() -> None:
    msgs = template_messages([
        {"role": "user", "content": [{"type": "text", "text": "hi"}, {"type": "image_url"}]},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "f", "arguments": '{"a": 1}'}}]},
        {"role": "tool", "tool_call_id": "c1", "content": "ok"},
    ])
    assert msgs[0] == {"role": "user", "content": "hi"}
    assert msgs[1]["tool_calls"][0]["function"]["arguments"] == {"a": 1}
    assert msgs[2]["tool_call_id"] == "c1"


def test_build_prompt_adds_hint_when_template_drops_tools() -> None:
    tools = [{"type": "function", "function": {"name": "revit__count", "description": "Count", "parameters": {}}}]
    seen: list[Any] = []

    def ignores(msgs: list[dict[str, Any]], t: Any) -> str:
        seen.append((msgs, t))
        return "|".join(m["content"] for m in msgs)

    out = le.build_prompt(ignores, [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "x"}], tools)
    assert "revit__count" in out and out.startswith("Be brief.") and "<tool_call>" in out

    def knows(msgs: list[dict[str, Any]], t: Any) -> str:
        return json.dumps(t)

    assert "revit__count" in le.build_prompt(knows, [{"role": "user", "content": "x"}], tools)


# --------------------------------------------------------------------------- settings (O18)


def test_settings_from_model_folder_and_threads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    d = model_dir(tmp_path, "m", 8192, {"threads": 6, "provider": "DML", "contextTokens": 4096, "reusePrefix": False})
    s = le.model_settings(str(d), le.RuntimeSettings())
    assert (s.threads, s.provider, s.context, s.reuse_prefix) == (6, "dml", 4096, False)
    plain = model_dir(tmp_path, "p", 8192)
    monkeypatch.setenv("T3_LLM_THREADS", "5")
    assert le.model_settings(str(plain), le.RuntimeSettings()).threads == 5
    monkeypatch.delenv("T3_LLM_THREADS")
    assert 1 <= le.model_settings(str(plain), le.RuntimeSettings()).threads <= le.MAX_THREADS
    assert le.config_context(str(plain)) == 8192 and le.config_context(str(tmp_path)) == 0
    # The pack folder holds the file; the model is in a sub-folder.
    pack = tmp_path / "pack"
    sub = model_dir(pack, "onnx/cpu", 8192)
    (pack / "t3lab-runtime.json").write_text(json.dumps({"threads": 2}), encoding="utf-8")
    assert le.model_settings(str(sub), le.RuntimeSettings(), str(tmp_path)).threads == 2
    # Never above the models folder.
    (tmp_path / "t3lab-runtime.json").write_text(json.dumps({"threads": 9}), encoding="utf-8")
    assert le.model_settings(str(sub), le.RuntimeSettings(), str(pack)).threads == 2
    assert le.model_settings(str(plain), le.RuntimeSettings(threads=1), str(plain)).threads == 1


def test_common_prefix() -> None:
    assert le.common_prefix([1, 2, 3, 4], [1, 2, 9]) == 2
    assert le.common_prefix([], [1]) == 0


def test_ort_engine_imports_and_says_what_is_missing(tmp_path: Path) -> None:
    pytest.importorskip("onnxruntime_genai")
    with pytest.raises(FileNotFoundError, match="genai_config.json"):
        le.OrtEngine().load(str(tmp_path), le.RuntimeSettings(threads=1))


# --------------------------------------------------------------------------- server


def test_find_models_by_folder(tmp_path: Path) -> None:
    model_dir(tmp_path, "starter/chat")
    model_dir(tmp_path, "pro")
    (tmp_path / "junk").mkdir()
    assert sorted(find_models(str(tmp_path))) == ["pro", "starter/chat"]
    assert find_models(str(tmp_path / "missing")) == {}


def test_token_is_required(server) -> None:
    url, _, _ = server
    assert call(url, "/v1/models", token="wrong")[0] == 401


def test_models_list_with_context_and_caps(server) -> None:
    url, _, _ = server
    code, body = call(url, "/v1/models")
    assert code == 200
    by = {m["id"]: m for m in body["data"]}
    assert set(by) == {"starter/chat", "standard"}
    assert by["starter/chat"]["meta"]["n_ctx_train"] == 2048  # the pack's context wins
    assert by["standard"]["meta"]["n_ctx_train"] == 32768
    assert "structured_outputs" in by["standard"]["capabilities"] and by["standard"]["owned_by"] == "t3lab-builtin"


def test_chat_non_stream_and_schema(server) -> None:
    url, eng, _ = server
    code, body = call(url, "/v1/chat/completions", {"model": "standard", "messages": [{"role": "user", "content": "hi"}], "response_format": {"type": "json_schema", "json_schema": {"name": "a", "schema": {"type": "object"}}}})
    assert code == 200
    assert body["choices"][0]["message"]["content"] == "Hello world"
    assert body["usage"]["completion_tokens"] == 2
    assert eng.requests[-1].json_schema == {"type": "object"}
    assert eng.loads[-1][1].context == 0 and eng.loads[-1][1].threads >= 1


def test_chat_stream_with_tool_call(server) -> None:
    url, eng, _ = server
    eng.script = ["Checking. ", "<tool_call>", '{"name": "revit__count", ', '"arguments": {"category": "Rooms"}}', "</tool_call>"]
    tools = [{"type": "function", "function": {"name": "revit__count", "parameters": {"type": "object"}}}]
    code, raw = call(url, "/v1/chat/completions", {"model": "starter/chat", "stream": True, "messages": [{"role": "user", "content": "rooms?"}], "tools": tools})
    assert code == 200
    events = [json.loads(line[6:]) for line in raw.split("\n\n") if line.startswith("data: {")]
    assert raw.rstrip().endswith("data: [DONE]")
    text = "".join(e["choices"][0]["delta"].get("content", "") for e in events if e["choices"])
    assert text == "Checking. "
    tc = [e["choices"][0]["delta"]["tool_calls"][0] for e in events if e["choices"] and "tool_calls" in e["choices"][0]["delta"]]
    assert tc[0]["function"]["name"] == "revit__count" and json.loads(tc[0]["function"]["arguments"]) == {"category": "Rooms"}
    assert [e["choices"][0]["finish_reason"] for e in events if e["choices"] and e["choices"][0]["finish_reason"]] == ["tool_calls"]
    assert events[-1]["usage"]["prompt_tokens"] == 10
    assert eng.loads[-1][1].threads == 3  # from t3lab-runtime.json


def test_one_model_at_a_time_load_unload_keep_alive(server) -> None:
    url, eng, rt = server
    code, body = call(url, "/v1/load", {"model": "standard", "keep_alive": 60})
    assert code == 200 and body["loaded"] and not body["alreadyLoaded"]
    assert call(url, "/v1/load", {"model": "standard"})[1]["alreadyLoaded"]
    call(url, "/v1/load", {"model": "starter/chat"})
    assert eng.unloads == 1 and rt.loaded == "starter/chat"  # the other model left memory first
    now = [1000.0]
    rt.clock = lambda: now[0]
    rt.last_use = now[0]
    rt.tick()
    assert rt.loaded == "starter/chat"
    now[0] += 61
    rt.tick()
    assert rt.loaded is None and eng.unloads == 2
    assert call(url, "/v1/unload", {})[1] == {"unloaded": None}


def test_errors(server) -> None:
    url, _, _ = server
    assert call(url, "/v1/chat/completions", {"model": "nope", "messages": [{"role": "user", "content": "x"}]})[0] == 404
    assert call(url, "/v1/chat/completions", {"model": "standard", "messages": []})[0] == 400
    assert call(url, "/v1/load", {"model": "../etc"})[0] == 404


def test_answers_one_at_a_time(server) -> None:
    url, eng, rt = server
    gate = threading.Event()
    inside: list[int] = []
    orig = eng.generate

    def slow(req: le.GenerateRequest, usage: le.Usage) -> Iterator[str]:
        inside.append(1)
        assert len(inside) == 1
        gate.wait(2)
        yield from orig(req, usage)
        inside.pop()

    eng.generate = slow  # type: ignore[method-assign]
    body = {"model": "standard", "messages": [{"role": "user", "content": "x"}]}
    results: list[int] = []
    ts = [threading.Thread(target=lambda: results.append(call(url, "/v1/chat/completions", body)[0])) for _ in range(2)]
    for t in ts:
        t.start()
    gate.set()
    for t in ts:
        t.join(5)
    assert results == [200, 200]
