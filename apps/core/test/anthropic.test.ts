import Anthropic from "@anthropic-ai/sdk";
import type { StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { AnthropicAdapter, toAnthropicMessages } from "../src/providers/anthropic.js";

const model = {
  id: "claude-test-model",
  display_name: "Claude Test",
  max_input_tokens: 1_000_000,
  max_tokens: 128_000,
  capabilities: { image_input: { supported: true }, thinking: { supported: true, types: { adaptive: { supported: true } } }, effort: { high: { supported: true } } },
};

function fakeClient(events: unknown[], onParams?: (p: Record<string, unknown>) => void, failFirst?: Error) {
  let calls = 0;
  return {
    models: {
      list: () => ({ async *[Symbol.asyncIterator]() { yield model; } }),
      retrieve: async () => model,
    },
    beta: {
      messages: {
        stream: (params: Record<string, unknown>) => {
          onParams?.(params);
          calls++;
          return {
            async *[Symbol.asyncIterator]() {
              if (failFirst && calls === 1) throw failFirst;
              yield* events;
            },
          };
        },
      },
    },
  } as unknown as Anthropic;
}

const collect = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

const streamOf = (blocks: unknown[], stop = "end_turn") => [
  { type: "message_start", message: { id: "msg_1", usage: { input_tokens: 10, cache_read_input_tokens: 4 } } },
  ...blocks,
  { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 7 } },
  { type: "message_stop" },
];

describe("AnthropicAdapter", () => {
  it("lists models from the API with capabilities", async () => {
    const [m] = await new AnthropicAdapter({ client: fakeClient([]) }).listModels();
    expect(m).toMatchObject({ id: "claude-test-model", contextWindow: 1_000_000, maxOutput: 128_000, source: "api", caps: { vision: true, reasoning: true } });
  });

  it("streams text, thinking and a tool call, then usage and finish", async () => {
    const events = streamOf(
      [
        { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Plan" } },
        { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Checking" } },
        { type: "content_block_stop", index: 1 },
        { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "tu_1", name: "get_clashes", input: {} } },
        { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"level":' } },
        { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"L3"}' } },
        { type: "content_block_stop", index: 2 },
      ],
      "tool_use",
    );
    const out = await collect(new AnthropicAdapter({ client: fakeClient(events) }).chat({ model: "claude-test-model", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }));
    expect(out).toEqual([
      { type: "start", responseId: "msg_1" },
      { type: "reasoning_delta", text: "Plan" },
      { type: "reasoning_block", text: "Plan", opaque: { type: "thinking", thinking: "Plan", signature: "sig" } },
      { type: "text_delta", text: "Checking" },
      { type: "tool_call_start", id: "tu_1", name: "get_clashes" },
      { type: "tool_call_delta", id: "tu_1", argsJsonDelta: '{"level":' },
      { type: "tool_call_delta", id: "tu_1", argsJsonDelta: '"L3"}' },
      { type: "tool_call_end", id: "tu_1", args: { level: "L3" } },
      // inputTokens is the whole prompt (uncached + cache reads), as for the other providers.
      { type: "usage", inputTokens: 14, outputTokens: 7, cachedTokens: 4 },
      { type: "finish", reason: "tool_calls" },
    ]);
  });

  it("maps refusal to content_filter", async () => {
    const out = await collect(new AnthropicAdapter({ client: fakeClient(streamOf([], "refusal")) }).chat({ model: "claude-test-model", messages: [] }));
    expect(out.at(-1)).toEqual({ type: "finish", reason: "content_filter" });
  });

  it("never passes broken tool JSON on", async () => {
    const events = streamOf([
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "tu_1", name: "t", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"a":' } },
      { type: "content_block_stop", index: 0 },
    ]);
    const out = await collect(new AnthropicAdapter({ client: fakeClient(events) }).chat({ model: "claude-test-model", messages: [] }));
    expect(out.some((e) => e.type === "tool_call_end")).toBe(false);
    expect(out.at(-1)).toMatchObject({ type: "error", code: "invalid_tool_json", retryable: false });
  });

  it("uses adaptive thinking, effort and the refusal fallback only when the model supports them", async () => {
    const seen: Record<string, unknown>[] = [];
    const a = new AnthropicAdapter({ client: fakeClient(streamOf([]), (p) => seen.push(p)) });
    await collect(a.chat({ model: "claude-test-model", reasoning: "high", messages: [{ role: "system", parts: [{ type: "text", text: "Be brief" }] }, { role: "user", parts: [{ type: "text", text: "hi" }] }] }));
    expect(seen[0]).toMatchObject({ system: "Be brief", thinking: { type: "adaptive" }, output_config: { effort: "high" }, fallbacks: "default", max_tokens: 64_000 });
  });

  it("retries once without the fallback when the API rejects it", async () => {
    const bad = Object.assign(Object.create(Anthropic.BadRequestError.prototype), { message: "fallbacks is not supported for this model" });
    const seen: Record<string, unknown>[] = [];
    const a = new AnthropicAdapter({ client: fakeClient(streamOf([{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } }]), (p) => seen.push(p), bad) });
    const out = await collect(a.chat({ model: "claude-test-model", messages: [] }));
    expect(seen).toHaveLength(2);
    expect(seen[1]).not.toHaveProperty("fallbacks");
    expect(out).toContainEqual({ type: "text_delta", text: "ok" });
  });
});

describe("toAnthropicMessages", () => {
  it("merges tool results into one user turn and keeps thinking blocks", () => {
    const r = toAnthropicMessages([
      { role: "user", parts: [{ type: "text", text: "go" }] },
      { role: "assistant", parts: [{ type: "reasoning", text: "", opaque: { type: "thinking", thinking: "", signature: "x" } }, { type: "tool_call", id: "a", name: "t", args: {} }, { type: "tool_call", id: "b", name: "t", args: {} }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "a", content: [{ type: "text", text: "1" }] }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "b", content: [{ type: "text", text: "2" }], isError: true }] },
    ]);
    expect(r.messages).toHaveLength(3);
    expect(r.messages[1]!.content).toHaveLength(3);
    expect(r.messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "a", content: "1" },
        { type: "tool_result", tool_use_id: "b", content: "2", is_error: true },
      ],
    });
  });
});
