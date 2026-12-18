"""Loopback OpenAI-compatible server for the built-in local model (roadmap/q-local-model.md Q.4.1, LM15).

    python -m t3lab_knowledge.llm_server --models-dir <data>/local-model/packs [--port 0]

The Core starts it on demand with the token in T3_LLM_TOKEN and reads the first stdout line,
``{"ready": true, "port": 50123}``. It listens on 127.0.0.1 only and every request needs
``Authorization: Bearer <token>``. The Core's OpenAI-compatible adapter talks to it like any
local server, so Auto model, the cascade and the queue work unchanged.

Endpoints:

- GET  /v1/models            the model folders found under --models-dir (no model name in code)
- POST /v1/chat/completions  chat with tools and ``response_format`` json_schema; stream or not
- POST /v1/load              {"model", "keep_alive"}: load now (warm-up, LM05) and keep it loaded for keep_alive seconds
- POST /v1/unload            unload (RAM guard, slots)
- GET  /health

One model in memory at a time (Q.4.1 "never two models on tier A") and one answer at a time.
A model with no request for ``keep_alive`` seconds (default 300) is unloaded.
The process ends when stdin closes, so it never outlives the Core.
"""

from __future__ import annotations

import argparse
import hmac
import json
import os
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

from .llm_engine import CONFIG_FILE, Engine, GenerateRequest, RuntimeSettings, Usage, config_context, model_settings
from .llm_tools import StreamSplitter

DEFAULT_KEEP_ALIVE = 300.0
MAX_BODY = 32 * 1024 * 1024


def find_models(root: str) -> dict[str, str]:
    """Model id -> folder. An id is the folder's path under root with forward slashes (pack id first)."""
    out: dict[str, str] = {}
    base = Path(root)
    if not base.is_dir():
        return out
    for cfg in sorted(base.rglob(CONFIG_FILE)):
        rel = cfg.parent.relative_to(base)
        if len(rel.parts) == 0 or len(rel.parts) > 3:
            continue
        out["/".join(rel.parts)] = str(cfg.parent)
    return out


class Runtime:
    """The loaded model, the answer lock and the keep-alive timer."""

    def __init__(self, engine: Engine, models_dir: str, settings: RuntimeSettings | None = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.engine = engine
        self.models_dir = models_dir
        self.settings = settings or RuntimeSettings()
        self.clock = clock
        self.lock = threading.Lock()
        self.loaded: str | None = None
        self.keep_alive = DEFAULT_KEEP_ALIVE
        self.last_use = clock()
        self.load_ms = 0

    def models(self) -> dict[str, str]:
        return find_models(self.models_dir)

    def _ensure(self, model: str) -> None:
        if self.loaded == model:
            return
        folder = self.models().get(model)
        if folder is None:
            raise KeyError(f"model not found: {model}")
        if self.loaded is not None:
            self.engine.unload()
            self.loaded = None
        t0 = time.monotonic()
        self.engine.load(folder, model_settings(folder, self.settings, self.models_dir))
        self.load_ms = int((time.monotonic() - t0) * 1000)
        self.loaded = model

    def load(self, model: str, keep_alive: float | None) -> dict[str, Any]:
        with self.lock:
            was = self.loaded == model
            self._ensure(model)
            if keep_alive is not None:
                self.keep_alive = max(0.0, float(keep_alive))
            self.last_use = self.clock()
            if self.keep_alive == 0:
                self.engine.unload()
                self.loaded = None
            return {"model": model, "loaded": self.loaded == model, "alreadyLoaded": was, "ms": 0 if was else self.load_ms}

    def unload(self) -> dict[str, Any]:
        with self.lock:
            was = self.loaded
            if was is not None:
                self.engine.unload()
                self.loaded = None
            return {"unloaded": was}

    def tick(self) -> None:
        """Unloads the model after keep_alive seconds without a request."""
        if self.loaded is None or not self.lock.acquire(blocking=False):
            return
        try:
            if self.loaded is not None and self.clock() - self.last_use >= self.keep_alive:
                self.engine.unload()
                self.loaded = None
        finally:
            self.lock.release()

    def generate(self, model: str, req: GenerateRequest, usage: Usage, on_piece: Callable[[str], None]) -> None:
        with self.lock:
            self._ensure(model)
            try:
                for piece in self.engine.generate(req, usage):
                    on_piece(piece)
            finally:
                self.last_use = self.clock()


def _chunk(cid: str, model: str, created: int, delta: dict[str, Any], finish: str | None = None) -> dict[str, Any]:
    return {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model, "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}


def _schema_of(body: dict[str, Any]) -> dict[str, Any] | None:
    rf = body.get("response_format")
    if isinstance(rf, dict) and rf.get("type") == "json_schema":
        js = rf.get("json_schema")
        if isinstance(js, dict) and isinstance(js.get("schema"), dict):
            return js["schema"]
    if isinstance(rf, dict) and rf.get("type") == "json_object":
        return {"type": "object"}
    return None


def make_handler(rt: Runtime, token: str) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:  # logs go to stderr only when asked
            if os.environ.get("T3_LLM_LOG"):
                sys.stderr.write("llm: " + fmt % args + "\n")

        def _json(self, code: int, body: Any) -> None:
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _error(self, code: int, message: str) -> None:
            self._json(code, {"error": {"message": message, "type": "invalid_request_error" if code < 500 else "server_error"}})

        def _authed(self) -> bool:
            got = self.headers.get("authorization", "")
            if hmac.compare_digest(got.encode(), f"Bearer {token}".encode()):
                return True
            self._error(401, "missing or wrong token")
            return False

        def _body(self) -> dict[str, Any] | None:
            n = int(self.headers.get("content-length") or 0)
            if n > MAX_BODY:
                self._error(413, "request too large")
                return None
            try:
                data = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                self._error(400, "body is not JSON")
                return None
            if not isinstance(data, dict):
                self._error(400, "body must be an object")
                return None
            return data

        def do_GET(self) -> None:  # noqa: N802
            if not self._authed():
                return
            if self.path == "/health":
                return self._json(200, {"ok": True, "loaded": rt.loaded})
            if self.path == "/v1/models":
                data = []
                for mid, folder in rt.models().items():
                    ctx = model_settings(folder, rt.settings, rt.models_dir).context or config_context(folder)
                    entry: dict[str, Any] = {"id": mid, "object": "model", "owned_by": "t3lab-builtin", "capabilities": ["tools", "structured_outputs"], "status": {"value": "loaded" if rt.loaded == mid else "unloaded"}}
                    if ctx:
                        entry["meta"] = {"n_ctx_train": ctx, **({"n_ctx": ctx} if rt.loaded == mid else {})}
                    data.append(entry)
                return self._json(200, {"object": "list", "data": data})
            self._error(404, "not found")

        def do_POST(self) -> None:  # noqa: N802
            if not self._authed():
                return
            body = self._body()
            if body is None:
                return
            try:
                if self.path == "/v1/load":
                    ka = body.get("keep_alive")
                    return self._json(200, rt.load(str(body.get("model", "")), float(ka) if isinstance(ka, (int, float)) else None))
                if self.path == "/v1/unload":
                    return self._json(200, rt.unload())
                if self.path == "/v1/chat/completions":
                    return self._chat(body)
            except KeyError as err:
                return self._error(404, str(err.args[0]) if err.args else "not found")
            except (ValueError, FileNotFoundError) as err:
                return self._error(400, str(err))
            except Exception as err:  # the server stays up; the Core shows the message
                return self._error(500, str(err) or type(err).__name__)
            self._error(404, "not found")

        def _chat(self, body: dict[str, Any]) -> None:
            model = str(body.get("model", ""))
            if model not in rt.models():
                return self._error(404, f"model not found: {model}")
            messages = body.get("messages")
            if not isinstance(messages, list) or not messages:
                return self._error(400, "messages must be a non-empty list")
            tools = body.get("tools") if isinstance(body.get("tools"), list) and body.get("tool_choice") != "none" else None
            names = {t.get("function", {}).get("name") for t in tools} if tools else set()
            max_tokens = body.get("max_tokens") or body.get("max_completion_tokens") or 2048
            broken = threading.Event()
            req = GenerateRequest(
                messages=messages,
                tools=tools,
                max_tokens=max(1, min(int(max_tokens), 32768)),
                temperature=float(body.get("temperature") or 0.0),
                json_schema=_schema_of(body),
                cancelled=broken.is_set,
            )
            usage = Usage()
            cid = f"chatcmpl-{uuid.uuid4().hex[:16]}"
            created = int(time.time())
            split = StreamSplitter(bool(tools) and req.json_schema is None)
            if not body.get("stream"):
                text: list[str] = []
                rt.generate(model, req, usage, lambda p: text.append(split.feed(p)))
                rest, calls = split.finish(names)
                message: dict[str, Any] = {"role": "assistant", "content": ("".join(text) + rest) or None}
                if calls:
                    message["tool_calls"] = calls
                return self._json(200, {
                    "id": cid, "object": "chat.completion", "created": created, "model": model,
                    "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if calls else ("length" if usage.completion >= req.max_tokens else "stop")}],
                    "usage": self._usage(usage),
                })
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("cache-control", "no-cache")
            self.send_header("connection", "close")
            self.end_headers()
            self.close_connection = True

            def send(obj: Any) -> None:
                try:
                    self.wfile.write(f"data: {obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False)}\n\n".encode())
                    self.wfile.flush()
                except OSError:
                    broken.set()

            send(_chunk(cid, model, created, {"role": "assistant", "content": ""}))

            def piece(p: str) -> None:
                out = split.feed(p)
                if out and not broken.is_set():
                    send(_chunk(cid, model, created, {"content": out}))

            try:
                rt.generate(model, req, usage, piece)
            except Exception as err:
                send({"error": {"message": str(err) or type(err).__name__}})
                return
            rest, calls = split.finish(names)
            if rest:
                send(_chunk(cid, model, created, {"content": rest}))
            for i, c in enumerate(calls):
                send(_chunk(cid, model, created, {"tool_calls": [{"index": i, "id": c["id"], "type": "function", "function": c["function"]}]}))
            finish = "tool_calls" if calls else ("length" if usage.completion >= req.max_tokens else "stop")
            send(_chunk(cid, model, created, {}, finish))
            send({"id": cid, "object": "chat.completion.chunk", "created": created, "model": model, "choices": [], "usage": self._usage(usage)})
            send("[DONE]")

        @staticmethod
        def _usage(u: Usage) -> dict[str, Any]:
            return {"prompt_tokens": u.prompt, "completion_tokens": u.completion, "total_tokens": u.prompt + u.completion, "prompt_tokens_details": {"cached_tokens": u.cached}}

    return Handler


def serve(rt: Runtime, token: str, port: int = 0) -> ThreadingHTTPServer:
    """Starts the server on 127.0.0.1 in a thread, plus the keep-alive timer. Returns the server (port in server_port)."""
    httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(rt, token))
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def timer() -> None:
        while True:
            time.sleep(5)
            rt.tick()

    threading.Thread(target=timer, daemon=True).start()
    return httpd


def main(argv: list[str] | None = None, engine: Engine | None = None) -> int:
    ap = argparse.ArgumentParser(prog="t3lab_knowledge.llm_server")
    ap.add_argument("--models-dir", required=True)
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--provider", default="cpu")
    args = ap.parse_args(argv)
    token = os.environ.get("T3_LLM_TOKEN", "")
    if len(token) < 16:
        sys.stderr.write("T3_LLM_TOKEN (16 characters or more) is required\n")
        return 2
    if engine is None:
        from .llm_engine import OrtEngine

        engine = OrtEngine()
    rt = Runtime(engine, args.models_dir, RuntimeSettings(threads=args.threads, provider=args.provider))
    httpd = serve(rt, token, args.port)
    out = sys.stdout
    sys.stdout = sys.stderr
    out.write(json.dumps({"ready": True, "port": httpd.server_port}) + "\n")
    out.flush()
    # Ends when the Core closes stdin (or dies).
    for _ in sys.stdin:
        pass
    httpd.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
