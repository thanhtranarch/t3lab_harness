import { NO_CAPS, type ChatMessage, type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type ProviderKind, type StreamEvent } from "@t3lab/protocol";
import { errorEvent, isAbort } from "./errors.js";
import { parseSse } from "./sse.js";
import { parseRerankResponse } from "../knowledge/rerank.js";

export interface OpenAICompatibleOptions {
  kind: Extract<ProviderKind, "openai" | "openai-compatible" | "ollama">;
  /** For example https://api.openai.com/v1 or http://127.0.0.1:11434/v1 */
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

type OAIMessage =
  | { role: "system" | "user"; content: string | { type: string; [k: string]: unknown }[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

export function toOpenAIMessages(messages: ChatMessage[]): OAIMessage[] {
  const out: OAIMessage[] = [];
  for (const m of messages) {
    if (m.role === "system") out.push({ role: "system", content: textOf(m) });
    else if (m.role === "user") {
      const images = m.parts.filter((p) => p.type === "image");
      if (images.length === 0) out.push({ role: "user", content: textOf(m) });
      else
        out.push({
          role: "user",
          content: m.parts.flatMap((p): { type: string; [k: string]: unknown }[] =>
            p.type === "text" ? [{ type: "text", text: p.text }] : p.type === "image" ? [{ type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } }] : [],
          ),
        });
    } else if (m.role === "assistant") {
      const calls = m.parts.filter((p) => p.type === "tool_call");
      out.push({
        role: "assistant",
        content: textOf(m) || null,
        ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}),
      });
    } else {
      for (const p of m.parts) {
        if (p.type === "tool_result") out.push({ role: "tool", tool_call_id: p.callId, content: p.content.map((c) => (c.type === "text" ? c.text : "")).join("") });
      }
    }
  }
  return out;
}

/** OpenAI Chat Completions streaming. Also covers Ollama and LM Studio, which speak the same API. */
export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly kind: OpenAICompatibleOptions["kind"];
  private readonly base: string;
  private readonly fetch: typeof fetch;

  /**
   * POST /rerank, only on servers added by URL (llama.cpp server, vLLM, TEI, Jina- or Cohere-style
   * gateways). OpenAI and Ollama have no rerank endpoint, so they get none.
   */
  readonly rerank?: (model: string, query: string, documents: string[], signal?: AbortSignal) => Promise<number[]>;

  constructor(private readonly opts: OpenAICompatibleOptions) {
    this.kind = opts.kind;
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.fetch = opts.fetchImpl ?? globalThis.fetch;
    if (opts.kind === "openai-compatible") this.rerank = (model, query, documents, signal) => this.rerankCall(model, query, documents, signal);
  }

  /**
   * Request `{ model, query, documents, top_n }` (Jina v1, Cohere v2, vLLM, llama.cpp) and read
   * `results[{ index, relevance_score }]`. TEI's native endpoint wants `{ query, texts }` and
   * answers `[{ index, score }]`: on a 422 that names `texts`, or a 404 under /v1, try that shape at
   * the server root.
   */
  private async rerankCall(model: string, query: string, documents: string[], signal?: AbortSignal): Promise<number[]> {
    if (!documents.length) return [];
    const post = async (url: string, body: unknown) => {
      try {
        return await this.fetch(url, { method: "POST", headers: this.headers(), signal: signal ?? AbortSignal.timeout(60_000), body: JSON.stringify(body) });
      } catch (err) {
        if (isAbort(err)) throw err;
        const cause = (err as { cause?: { code?: string } }).cause?.code;
        throw new Error(`Could not reach ${this.base}: ${cause ?? (err instanceof Error ? err.message : String(err))}`);
      }
    };
    let res = await post(`${this.base}/rerank`, { model, query, documents, top_n: documents.length });
    let detail = res.ok ? "" : await res.text().catch(() => "");
    const root = this.base.replace(/\/v\d+$/, "");
    if (!res.ok && ((res.status === 422 && /texts/.test(detail)) || (res.status === 404 && root !== this.base))) {
      res = await post(`${root}/rerank`, { query, texts: documents, truncate: true });
      detail = res.ok ? "" : await res.text().catch(() => "");
    }
    if (!res.ok) throw new Error(`Rerank failed (${res.status}): ${detail.slice(0, 300) || res.statusText}`);
    return parseRerankResponse(await res.json(), documents.length);
  }

  private headers(): Record<string, string> {
    return { "content-type": "application/json", ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}) };
  }

  async listModels(): Promise<ModelInfo[]> {
    let res: Response;
    try {
      // A LAN server that is switched off can hang for a long time; give up after 15 s.
      res = await this.fetch(`${this.base}/models`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      const why = (err as Error).name === "TimeoutError" ? "no answer in 15 s" : cause ?? (err instanceof Error ? err.message : String(err));
      throw new Error(`Could not reach ${this.base}: ${why}`);
    }
    if (!res.ok) throw new Error(`GET /models failed: ${res.status} ${res.statusText}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    // Capabilities are unknown for most OpenAI-compatible servers; the UI lets the user override (section 4.2).
    return (body.data ?? []).map((m) => ({ id: m.id, displayName: m.id, caps: { ...NO_CAPS, tools: true }, source: "probe" as const }));
  }

  /** POST /embeddings (OpenAI, Ollama, LM Studio, llama.cpp, vLLM all accept it). */
  async embed(model: string, texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!texts.length) return [];
    let res: Response;
    try {
      res = await this.fetch(`${this.base}/embeddings`, {
        method: "POST",
        headers: this.headers(),
        signal: signal ?? AbortSignal.timeout(120_000),
        body: JSON.stringify({ model, input: texts, encoding_format: "float" }),
      });
    } catch (err) {
      if (isAbort(err)) throw err;
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      throw new Error(`Could not reach ${this.base}: ${cause ?? (err instanceof Error ? err.message : String(err))}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text.slice(0, 300);
      try {
        const e = (JSON.parse(text) as { error?: { message?: string } | string }).error;
        if (e) msg = typeof e === "string" ? e : (e.message ?? msg);
      } catch {
        // Not JSON: keep the text.
      }
      throw new Error(`Embeddings failed (${res.status}): ${msg || res.statusText}`);
    }
    const body = (await res.json()) as { data?: { index?: number; embedding?: number[] }[] };
    const data = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (data.length !== texts.length || data.some((d) => !Array.isArray(d.embedding) || !d.embedding.length))
      throw new Error(`Embeddings failed: expected ${texts.length} vectors, got ${data.length}. Is ${model} an embedding model?`);
    return data.map((d) => d.embedding!);
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const n = (await this.listModels()).length;
      return { ok: true, detail: `${n} model${n === 1 ? "" : "s"} available`, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    let res: Response;
    try {
      res = await this.fetch(`${this.base}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        signal: req.signal ?? null,
        body: JSON.stringify({
          model: req.model,
          messages: toOpenAIMessages(req.messages),
          stream: true,
          stream_options: { include_usage: true },
          ...(req.maxOutputTokens ? { max_tokens: req.maxOutputTokens } : {}),
          ...(req.tools?.length
            ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })), tool_choice: req.toolChoice ?? "auto" }
            : {}),
        }),
      });
    } catch (err) {
      if (isAbort(err)) {
        yield { type: "finish", reason: "error" };
        return;
      }
      yield errorEvent("network", err instanceof Error ? err.message : String(err), true);
      return;
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      yield errorEvent(`http_${res.status}`, text.slice(0, 500) || res.statusText, res.status === 429 || res.status >= 500);
      return;
    }

    yield { type: "start" };
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let finish: StreamEvent | undefined;
    try {
      for await (const data of parseSse(res.body, req.signal)) {
        if (data === "[DONE]") break;
        const chunk = JSON.parse(data) as {
          choices?: { delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
        };
        const choice = chunk.choices?.[0];
        const d = choice?.delta;
        if (d?.reasoning_content) yield { type: "reasoning_delta", text: d.reasoning_content };
        if (d?.content) yield { type: "text_delta", text: d.content };
        for (const tc of d?.tool_calls ?? []) {
          let call = calls.get(tc.index);
          if (!call) {
            call = { id: tc.id ?? `call_${tc.index}`, name: tc.function?.name ?? "", args: "" };
            calls.set(tc.index, call);
            yield { type: "tool_call_start", id: call.id, name: call.name };
          }
          if (tc.function?.arguments) {
            call.args += tc.function.arguments;
            yield { type: "tool_call_delta", id: call.id, argsJsonDelta: tc.function.arguments };
          }
        }
        if (choice?.finish_reason) {
          const r = choice.finish_reason;
          finish = { type: "finish", reason: r === "tool_calls" ? "tool_calls" : r === "length" ? "length" : r === "content_filter" ? "content_filter" : "stop" };
        }
        if (chunk.usage) {
          yield {
            type: "usage",
            inputTokens: chunk.usage.prompt_tokens ?? 0,
            outputTokens: chunk.usage.completion_tokens ?? 0,
            ...(chunk.usage.prompt_tokens_details?.cached_tokens ? { cachedTokens: chunk.usage.prompt_tokens_details.cached_tokens } : {}),
          };
        }
      }
    } catch (err) {
      if (isAbort(err)) {
        yield { type: "finish", reason: "error" };
        return;
      }
      yield errorEvent("stream", err instanceof Error ? err.message : String(err), true);
      return;
    }
    for (const call of calls.values()) {
      let args: unknown = {};
      try {
        args = call.args ? JSON.parse(call.args) : {};
      } catch {
        yield errorEvent("invalid_tool_json", `Tool call ${call.name} returned arguments that are not valid JSON`, false);
        return;
      }
      yield { type: "tool_call_end", id: call.id, args };
    }
    yield finish ?? { type: "finish", reason: req.signal?.aborted ? "error" : "stop" };
  }
}
