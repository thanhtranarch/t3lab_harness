import type { ChatMessage, ChatRequest, StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { GeminiAdapter, toGeminiContents, type GeminiModel } from "../src/providers/gemini.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

const thinkingModel: GeminiModel = {
  name: "models/gemini-test-pro",
  baseModelId: "gemini-test-pro",
  displayName: "Gemini Test Pro",
  inputTokenLimit: 1_048_576,
  outputTokenLimit: 65_536,
  supportedGenerationMethods: ["generateContent", "countTokens"],
  thinking: true,
};
const plainModel: GeminiModel = { name: "models/gemini-test-lite", displayName: "Gemini Test Lite", inputTokenLimit: 32_000, outputTokenLimit: 8_192, supportedGenerationMethods: ["generateContent"] };
const embedModel: GeminiModel = { name: "models/text-embedding-test", supportedGenerationMethods: ["embedContent"] };

const sse = (chunks: unknown[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const o of chunks) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(o)}\r\n\r\n`));
      c.close();
    },
  });

interface Call {
  url: string;
  init: RequestInit;
  body?: Record<string, unknown>;
}

/** A fake fetch: models come from `models`, chat answers come from `answer` (one per call). */
function fakeFetch(opts: { models?: GeminiModel[][]; answer?: (call: Call, n: number) => Response }) {
  const calls: Call[] = [];
  let chatN = 0;
  let pageN = 0;
  const fn = (async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, init, ...(init.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}) };
    calls.push(call);
    if (url.includes(":streamGenerateContent")) return opts.answer ? opts.answer(call, chatN++) : new Response(sse([]), { status: 200 });
    const pages = opts.models ?? [[thinkingModel, plainModel]];
    const single = url.match(/\/models\/([^/?]+)$/);
    if (single) {
      const m = pages.flat().find((x) => x.name === `models/${decodeURIComponent(single[1]!)}`);
      return m ? Response.json(m) : Response.json({ error: { code: 404, message: "not found", status: "NOT_FOUND" } }, { status: 404 });
    }
    const page = pages[pageN] ?? [];
    pageN++;
    return Response.json({ models: page, ...(pageN < pages.length ? { nextPageToken: `p${pageN}` } : {}) });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const collect = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

const user = (text: string): ChatMessage => ({ role: "user", parts: [{ type: "text", text }] });
const chat = (a: GeminiAdapter, req: Partial<ChatRequest> = {}) => collect(a.chat({ model: "gemini-test-pro", messages: [user("hi")], ...req }));
const headerOf = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

describe("GeminiAdapter models", () => {
  it("lists models that can generate content, across pages, with limits from the API", async () => {
    const f = fakeFetch({ models: [[thinkingModel, embedModel], [plainModel]] });
    const models = await new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }).listModels();
    expect(models.map((m) => m.id)).toEqual(["gemini-test-pro", "gemini-test-lite"]);
    expect(models[0]).toMatchObject({ displayName: "Gemini Test Pro", contextWindow: 1_048_576, maxOutput: 65_536, source: "api", caps: { reasoning: true, tools: true, vision: true } });
    expect(models[1]!.caps.reasoning).toBe(false);
    expect(f.calls[1]!.url).toContain("pageToken=p1");
    for (const c of f.calls) {
      expect(c.url).not.toContain("key=");
      expect(headerOf(c.init, "x-goog-api-key")).toBe("k");
    }
  });

  it("health check is one models.list call and reports a bad key", async () => {
    const ok = fakeFetch({});
    expect(await new GeminiAdapter({ apiKey: "k", fetchImpl: ok.fn }).healthCheck()).toMatchObject({ ok: true, detail: "Connected" });
    expect(ok.calls).toHaveLength(1);
    expect(ok.calls[0]!.url).toBe(`${BASE}/models?pageSize=1`);

    const bad = (async () =>
      Response.json({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }, { status: 400 })) as unknown as typeof fetch;
    expect(await new GeminiAdapter({ apiKey: "x", fetchImpl: bad }).healthCheck()).toEqual({ ok: false, detail: "The Gemini API key was rejected. Check it in Connections." });
  });
});

describe("GeminiAdapter chat request", () => {
  it("sends system, images, tools and the key header to streamGenerateContent with SSE", async () => {
    const f = fakeFetch({});
    const a = new GeminiAdapter({ apiKey: "secret", fetchImpl: f.fn });
    await chat(a, {
      model: "models/gemini-test-lite",
      maxOutputTokens: 500,
      messages: [
        { role: "system", parts: [{ type: "text", text: "Be brief" }] },
        { role: "user", parts: [{ type: "text", text: "What is this?" }, { type: "image", mediaType: "image/png", data: "AAAA" }] },
      ],
      tools: [{ name: "get_clashes", description: "List clashes", inputSchema: { type: "object", properties: { level: { type: "string" } } } }],
      toolChoice: "auto",
    });
    const c = f.calls.find((x) => x.url.includes(":streamGenerateContent"))!;
    expect(c.url).toBe(`${BASE}/models/gemini-test-lite:streamGenerateContent?alt=sse`);
    expect(c.init.method).toBe("POST");
    expect(headerOf(c.init, "x-goog-api-key")).toBe("secret");
    expect(c.body).toEqual({
      systemInstruction: { parts: [{ text: "Be brief" }] },
      contents: [{ role: "user", parts: [{ text: "What is this?" }, { inlineData: { mimeType: "image/png", data: "AAAA" } }] }],
      tools: [{ functionDeclarations: [{ name: "get_clashes", description: "List clashes", parametersJsonSchema: { type: "object", properties: { level: { type: "string" } } } }] }],
      toolConfig: { functionCallingConfig: { mode: "AUTO" } },
      // No thinkingConfig: this model does not report thinking.
      generationConfig: { maxOutputTokens: 500 },
    });
  });

  it("asks for thought summaries and a thinking level only on thinking models", async () => {
    const f = fakeFetch({});
    const a = new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn });
    await a.listModels();
    await chat(a, { reasoning: "high", toolChoice: "none", tools: [{ name: "t", description: "d", inputSchema: {} }] });
    const body = f.calls.find((x) => x.url.includes(":stream"))!.body!;
    expect(body.generationConfig).toEqual({ thinkingConfig: { includeThoughts: true, thinkingLevel: "HIGH" } });
    expect(body.toolConfig).toEqual({ functionCallingConfig: { mode: "NONE" } });
  });

  it("falls back to a thinking budget once when the model rejects thinkingLevel", async () => {
    const f = fakeFetch({
      answer: (_c, n) =>
        n === 0
          ? Response.json({ error: { code: 400, message: "Thinking level is not supported for this model.", status: "INVALID_ARGUMENT" } }, { status: 400 })
          : new Response(sse([{ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }]), { status: 200 }),
    });
    const a = new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn });
    const out = await chat(a, { reasoning: "low" });
    expect(out).toContainEqual({ type: "text_delta", text: "ok" });
    const posts = () => f.calls.filter((x) => x.url.includes(":stream")).map((x) => (x.body!.generationConfig as { thinkingConfig: unknown }).thinkingConfig);
    expect(posts()).toEqual([
      { includeThoughts: true, thinkingLevel: "LOW" },
      { includeThoughts: true, thinkingBudget: 1024 },
    ]);
    await chat(a, { reasoning: "medium" });
    expect(posts()[2]).toEqual({ includeThoughts: true, thinkingBudget: 8192 });
  });
});

describe("GeminiAdapter streaming", () => {
  const answer = (chunks: unknown[]) => fakeFetch({ answer: () => new Response(sse(chunks), { status: 200 }) });

  it("streams thoughts and text, keeps the signed parts, then usage and finish", async () => {
    const f = answer([
      { responseId: "resp1", candidates: [{ content: { role: "model", parts: [{ text: "Plan the ", thought: true }] } }] },
      { candidates: [{ content: { role: "model", parts: [{ text: "check", thought: true }] } }] },
      { candidates: [{ content: { role: "model", parts: [{ text: "Hel" }] } }] },
      { candidates: [{ content: { role: "model", parts: [{ text: "lo" }] } }] },
      { candidates: [{ content: { role: "model", parts: [{ text: "", thoughtSignature: "SIG_C" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5, thoughtsTokenCount: 3, cachedContentTokenCount: 4 } },
    ]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out).toEqual([
      { type: "start", responseId: "resp1" },
      { type: "reasoning_delta", text: "Plan the " },
      { type: "reasoning_delta", text: "check" },
      { type: "text_delta", text: "Hel" },
      { type: "text_delta", text: "lo" },
      {
        type: "reasoning_block",
        text: "Plan the check",
        opaque: { provider: "gemini", parts: [{ text: "Plan the check", thought: true }, { text: "Hello" }, { text: "", thoughtSignature: "SIG_C" }] },
      },
      { type: "usage", inputTokens: 12, outputTokens: 8, cachedTokens: 4 },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("streams several function calls in one turn, with API ids or stable local ids", async () => {
    const f = answer([
      {
        responseId: "r-9",
        candidates: [
          {
            content: {
              role: "model",
              parts: [
                { functionCall: { name: "get_clashes", args: { level: "L3" } }, thoughtSignature: "SIG_A" },
                { functionCall: { name: "get_clashes", args: { level: "L4" } } },
                { functionCall: { id: "api-id-7", name: "count_rooms", args: {} } },
              ],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
      },
    ]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out.filter((e) => e.type.startsWith("tool_call"))).toEqual([
      { type: "tool_call_start", id: "t3g_r9_0", name: "get_clashes" },
      { type: "tool_call_end", id: "t3g_r9_0", args: { level: "L3" } },
      { type: "tool_call_start", id: "t3g_r9_1", name: "get_clashes" },
      { type: "tool_call_end", id: "t3g_r9_1", args: { level: "L4" } },
      { type: "tool_call_start", id: "api-id-7", name: "count_rooms" },
      { type: "tool_call_end", id: "api-id-7", args: {} },
    ]);
    expect(out.find((e) => e.type === "reasoning_block")).toMatchObject({ text: "", opaque: { provider: "gemini", parts: [{ thoughtSignature: "SIG_A" }, {}, {}] } });
    expect(out.at(-2)).toEqual({ type: "usage", inputTokens: 3, outputTokens: 2 });
    expect(out.at(-1)).toEqual({ type: "finish", reason: "tool_calls" });
  });

  it("sends no reasoning block when there are no thoughts or signatures", async () => {
    const f = answer([{ candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "STOP" }] }]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out.map((e) => e.type)).toEqual(["start", "text_delta", "finish"]);
  });

  it.each([
    ["MAX_TOKENS", { type: "finish", reason: "length" }],
    ["SAFETY", { type: "finish", reason: "content_filter" }],
    ["RECITATION", { type: "finish", reason: "content_filter" }],
    ["OTHER", { type: "finish", reason: "stop" }],
    ["MALFORMED_FUNCTION_CALL", { type: "error", code: "invalid_tool_call", retryable: true }],
    ["MISSING_THOUGHT_SIGNATURE", { type: "error", code: "missing_thought_signature", retryable: false }],
  ])("maps finish reason %s", async (reason, expected) => {
    const f = answer([{ candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: reason }] }]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out.at(-1)).toMatchObject(expected);
  });

  it("maps a blocked prompt to content_filter", async () => {
    const f = answer([{ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 2 } }]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out.at(-1)).toEqual({ type: "finish", reason: "content_filter" });
  });

  it("maps an error sent inside the stream", async () => {
    const f = answer([{ candidates: [{ content: { parts: [{ text: "x" }] } }] }, { error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } }]);
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn }));
    expect(out.at(-1)).toEqual({ type: "error", code: "http_503", message: "The model is overloaded.", retryable: true });
  });
});

describe("GeminiAdapter errors and cancel", () => {
  const failing = (status: number, error: Record<string, unknown>) => fakeFetch({ answer: () => Response.json({ error: { code: status, ...error } }, { status }) });

  it.each([
    [401, { message: "Unauthenticated", status: "UNAUTHENTICATED" }, { code: "auth", retryable: false }],
    [403, { message: "Permission denied", status: "PERMISSION_DENIED" }, { code: "auth", retryable: false }],
    [400, { message: "API key not valid.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] }, { code: "auth", retryable: false }],
    [429, { message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" }, { code: "rate_limit", retryable: true }],
    [500, { message: "Internal", status: "INTERNAL" }, { code: "http_500", retryable: true }],
    [404, { message: "models/nope is not found", status: "NOT_FOUND" }, { code: "not_found", retryable: false }],
    [400, { message: "Bad schema", status: "INVALID_ARGUMENT" }, { code: "http_400", message: "Bad schema", retryable: false }],
  ])("maps HTTP %i", async (status, error, expected) => {
    const out = await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: failing(status, error).fn }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "error", ...expected });
  });

  it("maps a network failure as retryable", async () => {
    const fn = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await chat(new GeminiAdapter({ apiKey: "k", fetchImpl: fn }))).toEqual([{ type: "error", code: "network", message: "fetch failed", retryable: true }]);
  });

  it("passes the signal on and stops quietly when cancelled", async () => {
    const ac = new AbortController();
    let seen: AbortSignal | null | undefined;
    const fn = (async (url: string, init: RequestInit) => {
      if (!url.includes(":stream")) return Response.json(thinkingModel);
      seen = init.signal;
      // A stream that sends one chunk and then waits until the run is cancelled.
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hi" }] } }] })}\n\n`));
          init.signal?.addEventListener("abort", () => c.error(Object.assign(new Error("aborted"), { name: "AbortError" })));
        },
      });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const a = new GeminiAdapter({ apiKey: "k", fetchImpl: fn });
    const out: StreamEvent[] = [];
    for await (const e of a.chat({ model: "gemini-test-pro", messages: [user("hi")], signal: ac.signal })) {
      out.push(e);
      if (e.type === "text_delta") ac.abort();
    }
    expect(seen).toBe(ac.signal);
    expect(out).toEqual([{ type: "start" }, { type: "text_delta", text: "Hi" }, { type: "finish", reason: "error" }]);
  });
});

describe("toGeminiContents", () => {
  it("sends thought signatures back unchanged and maps tool results by id or name", () => {
    const signed = { provider: "gemini", parts: [{ functionCall: { name: "get_clashes", args: { level: "L3" } }, thoughtSignature: "SIG_A" }, { functionCall: { id: "api-7", name: "count_rooms", args: {} } }] };
    const { contents } = toGeminiContents([
      user("go"),
      {
        role: "assistant",
        parts: [
          { type: "reasoning", text: "", opaque: signed },
          { type: "tool_call", id: "t3g_r9_0", name: "get_clashes", args: { level: "L3" } },
          { type: "tool_call", id: "api-7", name: "count_rooms", args: {} },
        ],
      },
      { role: "tool", parts: [{ type: "tool_result", callId: "t3g_r9_0", content: [{ type: "text", text: "2 clashes" }] }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "api-7", content: [{ type: "text", text: "no access" }], isError: true }] },
    ]);
    expect(contents).toEqual([
      { role: "user", parts: [{ text: "go" }] },
      { role: "model", parts: signed.parts },
      {
        role: "user",
        parts: [
          { functionResponse: { name: "get_clashes", response: { result: "2 clashes" } } },
          { functionResponse: { id: "api-7", name: "count_rooms", response: { error: "no access" } } },
        ],
      },
    ]);
  });

  it("round trips a signature from one turn into the next request", async () => {
    const f = fakeFetch({
      answer: () =>
        new Response(sse([{ responseId: "r1", candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "t", args: { a: 1 } }, thoughtSignature: "SIG_X" }] }, finishReason: "STOP" }] }]), { status: 200 }),
    });
    const a = new GeminiAdapter({ apiKey: "k", fetchImpl: f.fn });
    const first = await chat(a);
    const block = first.find((e) => e.type === "reasoning_block") as Extract<StreamEvent, { type: "reasoning_block" }>;
    const end = first.find((e) => e.type === "tool_call_end") as Extract<StreamEvent, { type: "tool_call_end" }>;
    // What the runner stores and rebuilds: reasoning, then tool calls, then the result.
    await chat(a, {
      messages: [
        user("hi"),
        { role: "assistant", parts: [{ type: "reasoning", text: block.text, opaque: block.opaque }, { type: "tool_call", id: end.id, name: "t", args: end.args }] },
        { role: "tool", parts: [{ type: "tool_result", callId: end.id, content: [{ type: "text", text: "done" }] }] },
      ],
    });
    const second = f.calls.filter((c) => c.url.includes(":stream"))[1]!.body!;
    expect(second.contents).toEqual([
      { role: "user", parts: [{ text: "hi" }] },
      { role: "model", parts: [{ functionCall: { name: "t", args: { a: 1 } }, thoughtSignature: "SIG_X" }] },
      { role: "user", parts: [{ functionResponse: { name: "t", response: { result: "done" } } }] },
    ]);
  });

  it("gives tool calls from other providers the documented skip signature on the first call only", () => {
    const { contents } = toGeminiContents([
      user("go"),
      { role: "assistant", parts: [{ type: "reasoning", text: "x", opaque: { type: "thinking", signature: "anthropic" } }, { type: "text", text: "Checking" }, { type: "tool_call", id: "tu_1", name: "a", args: {} }, { type: "tool_call", id: "tu_2", name: "b", args: {} }] },
    ]);
    expect(contents[1]).toEqual({
      role: "model",
      parts: [{ text: "Checking" }, { functionCall: { id: "tu_1", name: "a", args: {} }, thoughtSignature: "skip_thought_signature_validator" }, { functionCall: { id: "tu_2", name: "b", args: {} } }],
    });
  });
});

describe("Gemini account", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is added from GEMINI_API_KEY and makes no request until asked", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const cfg = loadConfig({ T3_DATA_DIR: "/tmp/t3-gemini-test", T3_CORE_PORT: "0" });
    const r = ProviderRegistry.fromConfig(cfg, { get: (n) => (n === "GEMINI_API_KEY" ? "k" : undefined) });
    expect(r.list()).toContainEqual({ id: "gemini", kind: "gemini", label: "Gemini API", credential: "env", baseUrl: "https://generativelanguage.googleapis.com/v1beta", where: "cloud" });
    expect(r.get("gemini")?.kind).toBe("gemini");
    expect(spy).not.toHaveBeenCalled();
    expect(ProviderRegistry.fromConfig(cfg, { get: () => undefined }).get("gemini")).toBeUndefined();
  });
});
