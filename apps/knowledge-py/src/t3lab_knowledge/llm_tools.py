"""Tool calls for the built-in local model (roadmap/q-local-model.md Q.4.1, LM15).

A small open model writes its tool calls as text, in the format its chat template taught it:

- Hermes / Qwen style: ``<tool_call>{"name": "...", "arguments": {...}}</tool_call>`` (one block per call);
- Mistral style: ``[TOOL_CALLS][{"name": "...", "arguments": {...}}]``;
- a bare JSON object or list with "name" and "arguments" (some templates, and our own fallback hint).

This module turns that text into OpenAI-style tool calls, holds back streamed text that may be the
start of a call, and writes a short tool hint for templates that have no place for tools. No model
name is in this file: the formats are recognised from the text.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

#: Markers that open a tool call, longest first.
OPEN_MARKERS = ("<tool_call>", "[TOOL_CALLS]")


def _call(name: Any, args: Any) -> dict[str, Any] | None:
    if not isinstance(name, str) or not name.strip():
        return None
    if isinstance(args, str):
        try:
            args = json.loads(args) if args.strip() else {}
        except ValueError:
            return None
    if args is None:
        args = {}
    if not isinstance(args, dict):
        return None
    return {"id": f"call_{uuid.uuid4().hex[:12]}", "type": "function", "function": {"name": name.strip(), "arguments": json.dumps(args, ensure_ascii=False)}}


def _from_obj(obj: Any) -> list[dict[str, Any]] | None:
    """Calls from parsed JSON: one object, a list of objects, or {"tool_calls": [...]}. None when it is not a call."""
    if isinstance(obj, dict) and isinstance(obj.get("tool_calls"), list):
        obj = obj["tool_calls"]
    items = obj if isinstance(obj, list) else [obj]
    out: list[dict[str, Any]] = []
    for it in items:
        if not isinstance(it, dict):
            return None
        fn = it.get("function") if isinstance(it.get("function"), dict) else it
        c = _call(fn.get("name"), fn.get("arguments", fn.get("parameters")))
        if c is None:
            return None
        out.append(c)
    return out or None


def _json_prefix(text: str) -> tuple[Any, int] | None:
    """The first JSON value at the start of `text` (after spaces) and where it ends."""
    s = text.lstrip()
    lead = len(text) - len(s)
    try:
        value, end = json.JSONDecoder().raw_decode(s)
    except ValueError:
        return None
    return value, lead + end


def parse_tool_calls(text: str, tool_names: set[str] | None = None) -> tuple[str, list[dict[str, Any]]]:
    """Splits a finished answer into (plain text, tool calls). Calls to tools not offered are kept as text."""
    calls: list[dict[str, Any]] = []
    plain = text

    def known(cs: list[dict[str, Any]]) -> bool:
        return tool_names is None or all(c["function"]["name"] in tool_names for c in cs)

    # Hermes / Qwen: every <tool_call> ... </tool_call> block (the closing tag may be missing at the end).
    if "<tool_call>" in text:
        kept: list[str] = []
        pos = 0
        for m in re.finditer(r"<tool_call>(.*?)(?:</tool_call>|$)", text, flags=re.S):
            parsed = _json_prefix(m.group(1))
            cs = _from_obj(parsed[0]) if parsed else None
            if cs and known(cs):
                kept.append(text[pos : m.start()])
                calls.extend(cs)
                pos = m.end()
        kept.append(text[pos:])
        plain = "".join(kept)
    elif "[TOOL_CALLS]" in text:
        head, _, rest = text.partition("[TOOL_CALLS]")
        parsed = _json_prefix(rest)
        cs = _from_obj(parsed[0]) if parsed else None
        if cs and known(cs):
            calls = cs
            plain = head + rest[parsed[1] :]
    else:
        stripped = text.strip()
        # A bare JSON call: the whole answer is the JSON (fenced or not).
        fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", stripped, flags=re.S)
        body = fenced.group(1) if fenced else stripped
        if body[:1] in "{[":
            parsed = _json_prefix(body)
            if parsed and not body[parsed[1] :].strip():
                cs = _from_obj(parsed[0])
                if cs and known(cs):
                    calls = cs
                    plain = ""
    return plain.strip() if calls else plain, calls


class StreamSplitter:
    """Streams plain text at once and holds back what may be a tool call until the answer ends."""

    def __init__(self, tools: bool) -> None:
        self.tools = tools
        self.buf = ""
        self.holding = False
        self.sent = ""

    def feed(self, piece: str) -> str:
        if not self.tools:
            self.sent += piece
            return piece
        self.buf += piece
        if self.holding:
            return ""
        # The answer starts with JSON: it may be a bare call, so hold it all.
        if not self.sent and self.buf.lstrip()[:1] in ("{", "[", "`") and self.buf.strip():
            self.holding = True
            return ""
        for marker in OPEN_MARKERS:
            at = self.buf.find(marker)
            if at >= 0:
                out, self.buf = self.buf[:at], self.buf[at:]
                self.holding = True
                self.sent += out
                return out
        # Keep a tail that could be the start of a marker.
        keep = 0
        for marker in OPEN_MARKERS:
            for k in range(min(len(marker) - 1, len(self.buf)), 0, -1):
                if marker.startswith(self.buf[-k:]):
                    keep = max(keep, k)
                    break
        out = self.buf[: len(self.buf) - keep] if keep else self.buf
        self.buf = self.buf[len(out) :]
        self.sent += out
        return out

    def finish(self, tool_names: set[str] | None = None) -> tuple[str, list[dict[str, Any]]]:
        """(text still to send, tool calls) once the model stopped."""
        rest, self.buf = self.buf, ""
        if not self.tools or not rest:
            return rest, []
        return parse_tool_calls(rest, tool_names)


def tool_hint(tools: list[dict[str, Any]]) -> str:
    """A system text for chat templates that have no place for tools: the tools and the call format."""
    lines = [
        "You can call these tools. To call one, answer with only this, one block per call:",
        '<tool_call>{"name": "<tool name>", "arguments": {<arguments as JSON>}}</tool_call>',
        "Tools:",
    ]
    for t in tools:
        fn = t.get("function", t)
        lines.append(json.dumps({"name": fn.get("name"), "description": fn.get("description", ""), "parameters": fn.get("parameters", {})}, ensure_ascii=False))
    return "\n".join(lines)


def template_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """OpenAI chat messages as chat templates expect them: text content, tool call arguments as objects."""
    out: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        content = m.get("content")
        if isinstance(content, list):
            content = "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
        msg: dict[str, Any] = {"role": role, "content": content or ""}
        if role == "assistant" and isinstance(m.get("tool_calls"), list):
            calls = []
            for c in m["tool_calls"]:
                fn = c.get("function", {})
                args = fn.get("arguments", "{}")
                try:
                    args = json.loads(args) if isinstance(args, str) else args
                except ValueError:
                    args = {}
                calls.append({"id": c.get("id"), "type": "function", "function": {"name": fn.get("name"), "arguments": args}})
            msg["tool_calls"] = calls
        if role == "tool":
            msg["tool_call_id"] = m.get("tool_call_id")
        out.append(msg)
    return out
