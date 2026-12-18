"""The engine behind the built-in local model (roadmap/q-local-model.md Q.4.1, LM15; settings O18).

Option B of Q.4.1: ONNX Runtime GenAI (``onnxruntime-genai``, MIT). The wheel check of LM15 chose it:
on PyPI it has prebuilt wheels for Windows x64, Linux x64 and macOS arm64, so ``uv`` installs it with
no compiler and no admin; llama-cpp-python (option A) has only a source package there.

A model is a folder with ``genai_config.json`` and the ONNX files (a model pack, LM16). This module
never downloads anything and has no model name in it. Tests use a fake engine with the same methods.

Settings (O18), from ``t3lab-runtime.json`` in the model folder (the pack manifest's ``settings``) or the
server's command line, else the defaults below:

- threads: the physical cores (the model is the one job of this process while it writes), at most
  ``MAX_THREADS``; ``T3_LLM_THREADS`` overrides;
- provider: "cpu" unless the pack says otherwise (DirectML / WebGPU need other wheels; to measure, LM02);
- context: the pack's context, else the model's ``context_length``;
- prefix reuse: keep the KV cache of the last answer and only feed the new tokens when the prompt starts
  the same (a stable prompt head, LM09), so a CPU does not read the whole prompt again.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterator, Protocol

from .llm_tools import template_messages, tool_hint
from .threads import logical_cores, physical_cores

#: More threads than this do not help a memory-bound decoder (estimate; to measure, O18).
MAX_THREADS = 16
SETTINGS_FILE = "t3lab-runtime.json"
CONFIG_FILE = "genai_config.json"


@dataclass
class RuntimeSettings:
    threads: int = 0
    provider: str = "cpu"
    context: int = 0
    reuse_prefix: bool = True

    @staticmethod
    def default_threads(env: dict[str, str] | None = None) -> int:
        e = os.environ if env is None else env
        try:
            forced = int(e.get("T3_LLM_THREADS", ""))
        except ValueError:
            forced = 0
        if forced >= 1:
            return forced
        return max(1, min(MAX_THREADS, physical_cores(), logical_cores()))

    def merged(self, data: dict[str, Any]) -> "RuntimeSettings":
        s = RuntimeSettings(self.threads, self.provider, self.context, self.reuse_prefix)
        if isinstance(data.get("threads"), int) and data["threads"] >= 1:
            s.threads = min(int(data["threads"]), 256)
        if isinstance(data.get("provider"), str) and data["provider"].strip():
            s.provider = data["provider"].strip().lower()
        if isinstance(data.get("contextTokens"), int) and data["contextTokens"] >= 512:
            s.context = int(data["contextTokens"])
        if isinstance(data.get("reusePrefix"), bool):
            s.reuse_prefix = data["reusePrefix"]
        return s


def model_settings(model_dir: str, base: RuntimeSettings, root: str | None = None) -> RuntimeSettings:
    """The server's settings with the nearest t3lab-runtime.json on top (the model folder, then the
    folders above it up to `root`: the pack folder holds it); threads filled in."""
    s = base
    d = Path(model_dir).resolve()
    stop = Path(root).resolve() if root else d
    while True:
        p = d / SETTINGS_FILE
        if p.is_file():
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    s = base.merged(data)
            except (OSError, ValueError):
                pass
            break
        if d == stop or d.parent == d or stop not in d.parents:
            break
        d = d.parent
    if s.threads < 1:
        s = RuntimeSettings(RuntimeSettings.default_threads(), s.provider, s.context, s.reuse_prefix)
    return s


def config_context(model_dir: str) -> int:
    """The trained context of a model folder (genai_config.json model.context_length), 0 when unknown."""
    try:
        cfg = json.loads((Path(model_dir) / CONFIG_FILE).read_text(encoding="utf-8"))
        n = cfg.get("model", {}).get("context_length")
        return int(n) if isinstance(n, int) and n > 0 else 0
    except (OSError, ValueError, AttributeError):
        return 0


def common_prefix(a: list[int], b: list[int]) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def build_prompt(render: Callable[[list[dict[str, Any]], list[dict[str, Any]] | None], str], messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None) -> str:
    """The prompt from the model's chat template. When the template drops the tools, they go in a system hint."""
    msgs = template_messages(messages)
    if not tools:
        return render(msgs, None)
    text = render(msgs, tools)
    first = tools[0].get("function", tools[0]).get("name", "")
    if first and first in text:
        return text
    hint = tool_hint(tools)
    if msgs and msgs[0]["role"] == "system":
        msgs = [{"role": "system", "content": f"{msgs[0]['content']}\n\n{hint}"}, *msgs[1:]]
    else:
        msgs = [{"role": "system", "content": hint}, *msgs]
    return render(msgs, None)


@dataclass
class Usage:
    prompt: int = 0
    completion: int = 0
    cached: int = 0


@dataclass
class GenerateRequest:
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] | None = None
    max_tokens: int = 1024
    temperature: float = 0.0
    json_schema: dict[str, Any] | None = None
    cancelled: Callable[[], bool] = field(default=lambda: False)


class Engine(Protocol):
    """What the server needs from a runtime. OrtEngine is the real one; tests pass a fake."""

    def load(self, model_dir: str, settings: RuntimeSettings) -> None: ...

    def unload(self) -> None: ...

    def generate(self, req: GenerateRequest, usage: Usage) -> Iterator[str]: ...


class OrtEngine:
    """ONNX Runtime GenAI. Not run in CI: it needs a real model folder (to check on a laptop, LM02)."""

    def __init__(self) -> None:
        self.model: Any = None
        self.tok: Any = None
        self.settings = RuntimeSettings()
        self.context = 0
        self.gen: Any = None
        self.seq: list[int] = []

    def load(self, model_dir: str, settings: RuntimeSettings) -> None:
        import onnxruntime_genai as og

        if not (Path(model_dir) / CONFIG_FILE).is_file():
            raise FileNotFoundError(f"{CONFIG_FILE} not found in {model_dir}")
        cfg = og.Config(model_dir)
        if settings.provider and settings.provider != "cpu":
            cfg.clear_providers()
            cfg.append_provider(settings.provider)
        try:
            cfg.overlay(json.dumps({"model": {"decoder": {"session_options": {"intra_op_num_threads": settings.threads, "inter_op_num_threads": 1}}}}))
        except Exception:  # an older runtime without overlay keeps its own thread count
            pass
        self.model = og.Model(cfg)
        self.tok = og.Tokenizer(self.model)
        self.settings = settings
        self.context = settings.context or config_context(model_dir) or 4096
        self.gen, self.seq = None, []

    def unload(self) -> None:
        self.gen = None
        self.tok = None
        self.model = None
        self.seq = []

    def _render(self, msgs: list[dict[str, Any]], tools: list[dict[str, Any]] | None) -> str:
        if tools:
            return self.tok.apply_chat_template(json.dumps(msgs, ensure_ascii=False), tools=json.dumps(tools, ensure_ascii=False), add_generation_prompt=True)
        return self.tok.apply_chat_template(json.dumps(msgs, ensure_ascii=False), add_generation_prompt=True)

    def generate(self, req: GenerateRequest, usage: Usage) -> Iterator[str]:
        import onnxruntime_genai as og

        if self.model is None:
            raise RuntimeError("no model is loaded")
        ids = list(self.tok.encode(build_prompt(self._render, req.messages, req.tools)))
        if len(ids) >= self.context:
            raise ValueError(f"the prompt has {len(ids)} tokens; the model is loaded with {self.context}")
        guided = req.json_schema is not None
        reuse = self.settings.reuse_prefix and not guided and self.gen is not None
        keep = min(common_prefix(self.seq, ids), len(ids) - 1) if reuse else 0
        if keep > 0:
            self.gen.rewind_to(keep)
        else:
            params = og.GeneratorParams(self.model)
            params.set_search_options(max_length=self.context, do_sample=req.temperature > 0, temperature=max(req.temperature, 1e-5))
            if guided:
                params.set_guidance("json_schema", json.dumps(req.json_schema))
            self.gen = og.Generator(self.model, params)
        self.gen.append_tokens(ids[keep:])
        usage.prompt, usage.cached, usage.completion = len(ids), keep, 0
        stream = self.tok.create_stream()
        try:
            while not self.gen.is_done() and usage.completion < req.max_tokens and not req.cancelled():
                self.gen.generate_next_token()
                usage.completion += 1
                piece = stream.decode(self.gen.get_next_tokens()[0])
                if piece:
                    yield piece
        finally:
            if guided:
                self.gen, self.seq = None, []
            else:
                self.seq = list(self.gen.get_sequence(0))
