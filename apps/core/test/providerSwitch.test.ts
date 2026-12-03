import Anthropic from "@anthropic-ai/sdk";
import type { ChatMessage, ChatRequest, StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { AnthropicAdapter, toAnthropicMessages } from "../src/providers/anthropic.js";
import { BedrockAdapter } from "../src/providers/bedrock.js";
import { DEFAULT_CLOUD_MAX_OUTPUT, outputLimitError, retryAfterMs } from "../src/providers/errors.js";
import { GeminiAdapter, toGeminiContents } from "../src/providers/gemini.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";

/** A chat that ran on Gemini (thought parts in `opaque`) and on Claude (a thinking block), with a tool loop. */
const mixed: ChatMessage[] = [
  { role: "user", parts: [{ type: "text", text: "List the levels" }] },
  {
    role: "assistant",
    parts: [
      { type: "reasoning", text: "Plan", opaque: { provider: "gemini", parts: [{ text: "Plan", thought: true }, { functionCall: { name: "levels", args: {} }, thoughtSignature: "g-sig" }] } },
      { type: "tool_call", id: "t3g_abc_0", name: "levels", args: {} },
    ],
  },
  { role: "tool", parts: [{ type: "tool_result", callId: "t3g_abc_0", content: [{ type: "text", text: "L01, L02" }] }] },
  { role: "assistant", parts: [{ type: "text", text: "Two levels." }] },
  { role: "user", parts: [{ type: "text", text: "And the walls?" }] },
  {
    role: "assistant",
    parts: [
      { type: "reasoning", text: "Count", opaque: { type: "thinking", thinking: "Count", signature: "a-sig" } },
      { type: "reasoning", text: "", opaque: { type: "redacted_thinking", data: "zzz" } },
      { type: "tool_call", id: "tu_1", name: "walls", args: {} },
    ],
  },
  { role: "tool", parts: [{ type: "tool_result", callId: "tu_1", content: [{ type: "text", text: "126" }] }] },
];

const ALLOWED = new Set(["text", "image", "document", "thinking", "redacted_thinking", "tool_use", "tool_result"]);

function fakeAnthropic(onParams: (p: Record<string, unknown>) => void, fail?: (n: number) => Error | undefined, model: Record<string, unknown> = { id: "m", max_tokens: 64_000, capabilities: {} }) {
  let n = 0;
  return {
    models: { list: () => ({ async *[Symbol.asyncIterator]() { yield model; } }), retrieve: async () => model },
    beta: {
      messages: {
        stream: (params: Record<string, unknown>) => {
          onParams(params);
          const err = fail?.(++n);
          return {
            async *[Symbol.asyncIterator]() {
              if (err) throw err;
              yield { type: "message_start", message: { id: "msg", usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100 } } };
              yield { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } };
              yield { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } };
              yield { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } };
            },
          };
        },
      },
    },
  } as unknown as Anthropic;
}

const badRequest = (message: string) => Object.assign(Object.create(Anthropic.BadRequestError.prototype), { message, status: 400 }) as Error;

const collect = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

describe("switching providers in one chat", () => {
  it("sends Claude only its own thinking blocks: Gemini's parts after a switch are left out", async () => {
    const { messages } = toAnthropicMessages(mixed);
    const blocks = messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
    for (const b of blocks) expect(ALLOWED.has(b.type)).toBe(true);
    expect(JSON.stringify(messages)).not.toContain("gemini");
    expect(JSON.stringify(messages)).not.toContain("g-sig");
    // Claude's own blocks still go back unchanged.
    expect(blocks.filter((b) => b.type === "thinking" || b.type === "redacted_thinking")).toEqual([
      { type: "thinking", thinking: "Count", signature: "a-sig" },
      { type: "redacted_thinking", data: "zzz" },
    ]);

    const seen: Record<string, unknown>[] = [];
    const out = await collect(new AnthropicAdapter({ client: fakeAnthropic((p) => seen.push(p)) }).chat({ model: "m", messages: mixed }));
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
    expect(JSON.stringify(seen[0]!.messages)).not.toContain("gemini");
  });

  it("sends Gemini only its own parts: Claude's thinking blocks are left out", () => {
    const { contents } = toGeminiContents(mixed);
    const text = JSON.stringify(contents);
    expect(text).not.toContain("a-sig");
    expect(text).not.toContain("redacted_thinking");
    expect(text).toContain("g-sig");
  });
});

describe("output limits on Vertex and Bedrock", () => {
  it("Vertex asks for a provider default, then learns the model's limit from the 400", async () => {
    const seen: Record<string, unknown>[] = [];
    const limits = new Map<string, number>();
    const fail = (n: number) => (n === 1 ? badRequest("max_tokens: 32000 > 8192, which is the maximum allowed number of output tokens for this model") : undefined);
    const a = new AnthropicAdapter({ client: fakeAnthropic((p) => seen.push(p), fail), messagesOnly: true, refusalFallback: "off", outputLimits: limits });
    const out = await collect(a.chat({ model: "fixture@1", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }));
    expect(seen.map((p) => p.max_tokens)).toEqual([DEFAULT_CLOUD_MAX_OUTPUT, 8192]);
    expect(out).toContainEqual({ type: "text_delta", text: "ok" });
    // The next request of the same model starts at the learned limit (a fresh adapter, as Vertex makes one per request).
    seen.length = 0;
    await collect(new AnthropicAdapter({ client: fakeAnthropic((p) => seen.push(p)), messagesOnly: true, refusalFallback: "off", outputLimits: limits }).chat({ model: "fixture@1", messages: [] }));
    expect(seen.map((p) => p.max_tokens)).toEqual([8192]);
  });

  it("an explicit maxOutputTokens is kept, and a 400 about something else is not retried", async () => {
    const seen: Record<string, unknown>[] = [];
    const a = new AnthropicAdapter({ client: fakeAnthropic((p) => seen.push(p), () => badRequest("messages: roles must alternate")), messagesOnly: true, refusalFallback: "off" });
    const out = await collect(a.chat({ model: "m", maxOutputTokens: 256, messages: [] }));
    expect(seen.map((p) => p.max_tokens)).toEqual([256]);
    expect(out.at(-1)).toMatchObject({ type: "error", retryable: false });
  });

  it("Vertex marks cache breakpoints on the tools, the system prompt and the last block", async () => {
    const a = new AnthropicAdapter({ client: fakeAnthropic(() => {}), messagesOnly: true, refusalFallback: "off" });
    const p = await a.buildParams({ model: "m", messages: [{ role: "system", parts: [{ type: "text", text: "Rules" }] }, ...mixed], tools: [{ name: "a", description: "", inputSchema: {} }, { name: "b", description: "", inputSchema: {} }] }, false);
    expect(p.system).toEqual([{ type: "text", text: "Rules", cache_control: { type: "ephemeral" } }]);
    expect(p.tools?.map((t) => "cache_control" in t)).toEqual([false, true]);
    const last = p.messages.at(-1)!.content as { cache_control?: unknown }[];
    expect(last.at(-1)!.cache_control).toEqual({ type: "ephemeral" });
    expect(p).not.toHaveProperty("cache_control");
  });

  it("Bedrock asks for a provider default with cache points, then learns the limit from the ValidationException", async () => {
    const a = new BedrockAdapter({ region: "us-east-1", credentials: { accessKeyId: "a", secretAccessKey: "b" } });
    const inputs: { inferenceConfig?: { maxTokens?: number }; system?: unknown[]; messages?: { content?: unknown[] }[]; toolConfig?: { tools?: unknown[] } }[] = [];
    const send = async (cmd: { input: (typeof inputs)[number] }) => {
      inputs.push(structuredClone(cmd.input));
      if (inputs.length === 1) throw Object.assign(new Error("The maximum tokens you requested exceeds the model limit of 8192. Try again with a maximum tokens value that is lower than 8192."), { name: "ValidationException", $metadata: { httpStatusCode: 400 } });
      return {
        $metadata: { requestId: "r" },
        stream: (async function* () {
          yield { messageStart: { role: "assistant" } };
          yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "ok" } } };
          yield { messageStop: { stopReason: "end_turn" } };
          yield { metadata: { usage: { inputTokens: 10, outputTokens: 2, cacheReadInputTokens: 90, cacheWriteInputTokens: 5 } } };
        })(),
      };
    };
    (a as unknown as { made: unknown }).made = { generation: 0, control: {}, runtime: { send } };
    const req: ChatRequest = { model: "anthropic.fixture", messages: [{ role: "system", parts: [{ type: "text", text: "Rules" }] }, { role: "user", parts: [{ type: "text", text: "hi" }] }], tools: [{ name: "t", description: "", inputSchema: { type: "object" } }] };
    const out = await collect(a.chat(req));
    expect(inputs.map((i) => i.inferenceConfig?.maxTokens)).toEqual([DEFAULT_CLOUD_MAX_OUTPUT, 8192]);
    expect(inputs[1]!.system!.at(-1)).toEqual({ cachePoint: { type: "default" } });
    expect(inputs[1]!.messages!.at(-1)!.content!.at(-1)).toEqual({ cachePoint: { type: "default" } });
    expect(inputs[1]!.toolConfig!.tools!.at(-1)).toEqual({ cachePoint: { type: "default" } });
    // inputTokens is the whole prompt (uncached + cache reads + cache writes), as for every provider.
    expect(out).toContainEqual({ type: "usage", inputTokens: 105, outputTokens: 2, cachedTokens: 90 });
    inputs.length = 0;
    await collect(a.chat(req));
    expect(inputs.map((i) => i.inferenceConfig?.maxTokens)).toEqual([8192]);
  });

  it("reads the limit or the room left from the providers' messages", () => {
    expect(outputLimitError("max_tokens: 64001 > 64000, which is the maximum allowed number of output tokens for x")).toMatchObject({ limit: 64000 });
    expect(outputLimitError("The maximum tokens you requested exceeds the model limit of 4096.")).toMatchObject({ limit: 4096 });
    expect(outputLimitError("input length and `max_tokens` exceed context limit: 190000 + 32000 > 200000, decrease input length or `max_tokens` and try again")).toMatchObject({ room: 10000 });
    expect(outputLimitError("messages: roles must alternate")).toBeUndefined();
  });
});

describe("usage and cut streams", () => {
  it("Anthropic reports the whole prompt as inputTokens and the cache reads apart", async () => {
    const out = await collect(new AnthropicAdapter({ client: fakeAnthropic(() => {}) }).chat({ model: "m", messages: [] }));
    expect(out).toContainEqual({ type: "usage", inputTokens: 115, outputTokens: 3, cachedTokens: 100 });
  });

  it("an OpenAI-compatible stream without finish_reason or [DONE] is cut, not a finished answer", async () => {
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Half" } }] })}\n\n`)); c.close(); } });
    const fetchImpl = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
    const out = await collect(new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://x", fetchImpl }).chat({ model: "m", messages: [] }));
    expect(out.at(-1)).toMatchObject({ type: "error", code: "stream_truncated", retryable: true });
  });

  it("a Gemini stream without a finishReason is cut, not a finished answer", async () => {
    const chunk = { responseId: "r", candidates: [{ content: { role: "model", parts: [{ text: "Half" }] } }] };
    const fetchImpl = (async (url: string) =>
      url.includes(":streamGenerateContent") ? new Response(`data: ${JSON.stringify(chunk)}\n\n`, { status: 200 }) : new Response(JSON.stringify({ name: "models/g", supportedGenerationMethods: ["generateContent"] }), { status: 200 })) as unknown as typeof fetch;
    const out = await collect(new GeminiAdapter({ apiKey: "k", fetchImpl }).chat({ model: "g", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }));
    expect(out.at(-1)).toMatchObject({ type: "error", code: "stream_truncated", retryable: true });
  });

  it("carries Retry-After on a rate limit", async () => {
    expect(retryAfterMs(new Headers({ "retry-after": "7" }))).toBe(7000);
    expect(retryAfterMs(new Headers({ "retry-after-ms": "1500" }))).toBe(1500);
    const fetchImpl = (async () => new Response("slow down", { status: 429, headers: { "retry-after": "3" } })) as unknown as typeof fetch;
    const out = await collect(new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://x", fetchImpl }).chat({ model: "m", messages: [] }));
    expect(out[0]).toMatchObject({ type: "error", code: "http_429", retryable: true, retryAfterMs: 3000 });
  });
});
