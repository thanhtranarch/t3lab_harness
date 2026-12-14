import type { StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { parseSse } from "../src/providers/sse.js";

const sseBody = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s));
      c.close();
    },
  });

describe("parseSse", () => {
  it("handles events split across chunks and CRLF", async () => {
    const out: string[] = [];
    for await (const d of parseSse(sseBody(["data: {\"a\"", ":1}\r\n\r\ndata: x\n", "\ndata: [DONE]\n\n"]))) out.push(d);
    expect(out).toEqual(['{"a":1}', "x", "[DONE]"]);
  });
});

describe("OpenAICompatibleAdapter", () => {
  it("streams text, a tool call and usage from chat completions", async () => {
    const lines = [
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "get", arguments: '{"x":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "1}" } }] }, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
    ].map((o) => `data: ${JSON.stringify(o)}\n\n`);
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(sseBody([...lines, "data: [DONE]\n\n"]), { status: 200 });
    }) as unknown as typeof fetch;
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://x/v1/", fetchImpl });
    const out: StreamEvent[] = [];
    for await (const e of a.chat({ model: "qwen", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] })) out.push(e);
    expect(body).toMatchObject({ model: "qwen", stream: true, messages: [{ role: "user", content: "hi" }] });
    expect(out).toEqual([
      { type: "start" },
      { type: "text_delta", text: "Hel" },
      { type: "text_delta", text: "lo" },
      { type: "tool_call_start", id: "c1", name: "get" },
      { type: "tool_call_delta", id: "c1", argsJsonDelta: '{"x":' },
      { type: "tool_call_delta", id: "c1", argsJsonDelta: "1}" },
      { type: "usage", inputTokens: 3, outputTokens: 2 },
      { type: "tool_call_end", id: "c1", args: { x: 1 } },
      { type: "finish", reason: "tool_calls" },
    ]);
  });

  it("reports HTTP errors and whether to retry", async () => {
    const fetchImpl = (async () => new Response("overloaded", { status: 503 })) as unknown as typeof fetch;
    const out: StreamEvent[] = [];
    for await (const e of new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://x", fetchImpl }).chat({ model: "m", messages: [] })) out.push(e);
    expect(out).toEqual([{ type: "error", code: "http_503", message: "overloaded", retryable: true }]);
  });

  it("health check fails cleanly when the server is not running", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://x", fetchImpl }).healthCheck()).toEqual({ ok: false, detail: "Could not reach http://x: fetch failed" });
  });
});

describe("constrained output (LM07)", () => {
  const schema = { type: "object", properties: { label: { type: "string" } }, required: ["label"] };
  const req = { model: "m", messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "x" }] }], responseSchema: { name: "pick", schema } };
  const run = async (kind: "ollama" | "openai-compatible", models: unknown[] | undefined) => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/models")) return new Response(JSON.stringify({ data: models }), { status: 200 });
      if (String(url).endsWith("/chat/completions")) {
        body = JSON.parse(String(init.body));
        return new Response(sseBody(["data: [DONE]\n\n"]), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const a = new OpenAICompatibleAdapter({ kind, baseUrl: "http://x/v1", fetchImpl });
    const listed = models ? await a.listModels() : [];
    for await (const _ of a.chat(req)) void _;
    return { body, listed };
  };

  it("sends response_format json_schema, and Ollama's format, to a model that takes it", async () => {
    const { body, listed } = await run("ollama", [{ id: "m" }]);
    expect(listed[0]!.caps.jsonSchemaOutput).toBe(true);
    expect(body.response_format).toEqual({ type: "json_schema", json_schema: { name: "pick", strict: true, schema } });
    expect(body.format).toEqual(schema);
  });
  it("sends it to a generic server that reports structured_outputs", async () => {
    const { body } = await run("openai-compatible", [{ id: "m", capabilities: ["structured_outputs"] }]);
    expect(body.response_format).toMatchObject({ type: "json_schema" });
    expect(body.format).toBeUndefined();
  });
  it("does not send it to a server without the capability", async () => {
    const { body, listed } = await run("openai-compatible", [{ id: "m" }]);
    expect(listed[0]!.caps.jsonSchemaOutput).toBe(false);
    expect(body.response_format).toBeUndefined();
    expect(body.format).toBeUndefined();
  });
  it("sends nothing when the request has no schema", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(sseBody(["data: [DONE]\n\n"]), { status: 200 });
    }) as unknown as typeof fetch;
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://x/v1", fetchImpl });
    for await (const _ of a.chat({ ...req, responseSchema: undefined })) void _;
    expect(body.response_format).toBeUndefined();
  });
});

