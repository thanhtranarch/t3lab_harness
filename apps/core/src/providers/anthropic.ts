import Anthropic from "@anthropic-ai/sdk";
import { withProviderDefaults, type ChatMessage, type ChatRequest, type ContentPart, type HealthResult, type InputModality, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { DEFAULT_CLOUD_MAX_OUTPUT, errorEvent, isAbort, nextOutputLimit, retryAfterMs, withRetryAfter } from "./errors.js";

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaStreamParams = Anthropic.Beta.Messages.MessageCreateParamsStreaming;
type SdkModel = Anthropic.Models.ModelInfo;

export interface AnthropicAdapterOptions {
  /** Pass a client for tests; otherwise one is built from apiKey (or the SDK's own credential lookup). */
  client?: Anthropic;
  apiKey?: string;
  /** Vertex has a separate catalog and no Messages API model lookup. */
  messagesOnly?: boolean;
  /**
   * Server-side refusal fallback (beta). "default" lets the API pick a fallback model
   * when a safety classifier declines a request. Turned off per model if the API rejects it.
   */
  refusalFallback?: "default" | "off";
  /** Prompt caching: top-level automatic caching, or explicit breakpoints on Vertex (messagesOnly). On unless false. */
  promptCache?: boolean;
  /**
   * Output limits the API named in a 400 ("max_tokens: … > 8192"), per model. Pass a map that
   * outlives the adapter when it is rebuilt per request (Vertex).
   */
  outputLimits?: Map<string, number>;
  /** Models that refused explicit cache breakpoints (messagesOnly). Shared like outputLimits. */
  noCache?: Set<string>;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Reads a nested `supported` flag from the untyped capabilities tree. */
function supported(caps: unknown, ...path: string[]): boolean {
  let node: unknown = caps;
  for (const key of path) {
    if (!node || typeof node !== "object") return false;
    node = (node as Record<string, unknown>)[key];
  }
  return !!node && typeof node === "object" && (node as { supported?: unknown }).supported === true;
}

/**
 * Models API entry → ModelInfo. Fields as documented in the Models API reference
 * (https://platform.claude.com/docs/en/api/models/list): `max_input_tokens` (context window),
 * `max_tokens` (largest max_tokens), `capabilities.image_input` and `capabilities.pdf_input`.
 * Images per request and PDF pages come from the provider docs (limits.ts).
 */
export function toModelInfo(m: SdkModel): ModelInfo {
  const c = m.capabilities;
  const modalities: InputModality[] = ["text", ...(supported(c, "image_input") ? (["image"] as const) : []), ...(supported(c, "pdf_input") ? (["pdf"] as const) : [])];
  return withProviderDefaults("anthropic", {
    id: m.id,
    displayName: m.display_name,
    ...(m.max_input_tokens ? { contextWindow: m.max_input_tokens } : {}),
    ...(m.max_tokens ? { maxOutput: m.max_tokens } : {}),
    caps: {
      streaming: true,
      tools: true,
      parallelTools: true,
      vision: supported(c, "image_input"),
      pdfInput: supported(c, "pdf_input"),
      reasoning: supported(c, "thinking"),
      jsonSchemaOutput: supported(c, "structured_outputs"),
      promptCaching: true,
    },
    ...(c ? { inputModalities: modalities } : {}),
    ...(m.max_input_tokens ? { windowFrom: "api" as const } : {}),
    source: "api",
  });
}

const textOfParts = (parts: ContentPart[]) => parts.map((p) => (p.type === "text" ? p.text : "")).join("");

/** A thinking or redacted thinking block as Claude sent it (the `opaque` of a reasoning part). */
export function isAnthropicThinking(o: unknown): o is BetaContentBlockParam {
  if (!o || typeof o !== "object") return false;
  const b = o as { type?: unknown; signature?: unknown; data?: unknown };
  return (b.type === "thinking" && typeof b.signature === "string") || (b.type === "redacted_thinking" && typeof b.data === "string");
}

/** Block types a cache breakpoint may sit on (thinking blocks cannot carry one). */
const CACHEABLE = new Set(["text", "image", "document", "tool_use", "tool_result"]);

/**
 * Explicit cache breakpoints (Vertex, which does not take the top-level automatic caching): the
 * last tool, the system prompt and the last block of the history. In a tool loop the next step
 * reads everything up to the previous step's last block from the cache.
 */
export function withCacheBreakpoints(p: BetaStreamParams): BetaStreamParams {
  const mark = { cache_control: { type: "ephemeral" as const } };
  const tools = p.tools?.length ? p.tools.map((t, i) => (i === p.tools!.length - 1 ? { ...t, ...mark } : t)) : p.tools;
  const system = typeof p.system === "string" && p.system ? [{ type: "text" as const, text: p.system, ...mark }] : p.system;
  const messages = p.messages.map((m, i): BetaMessageParam => {
    if (i !== p.messages.length - 1 || !Array.isArray(m.content) || !m.content.length) return m;
    const last = m.content[m.content.length - 1]!;
    if (!CACHEABLE.has(last.type)) return m;
    return { ...m, content: [...m.content.slice(0, -1), { ...last, ...mark }] } as BetaMessageParam;
  });
  return { ...p, ...(tools ? { tools } : {}), ...(system !== undefined ? { system } : {}), messages };
}

/** Maps our messages to the Messages API shape. System text goes to the top-level `system` field. */
export function toAnthropicMessages(messages: ChatMessage[]): { system?: string; messages: BetaMessageParam[] } {
  const system: string[] = [];
  const out: BetaMessageParam[] = [];
  const push = (role: "user" | "assistant", content: BetaContentBlockParam[]) => {
    if (content.length === 0) return;
    const prev = out[out.length - 1];
    if (prev && prev.role === role && Array.isArray(prev.content)) prev.content.push(...content);
    else out.push({ role, content });
  };
  for (const m of messages) {
    if (m.role === "system") {
      system.push(textOfParts(m.parts));
      continue;
    }
    const blocks: BetaContentBlockParam[] = [];
    for (const p of m.parts) {
      switch (p.type) {
        case "text":
          if (p.text) blocks.push({ type: "text", text: p.text });
          break;
        case "image":
          blocks.push({ type: "image", source: { type: "base64", media_type: p.mediaType as "image/png", data: p.data } });
          break;
        case "document":
          // A document block (PDF support docs); without bytes, the text layer instead.
          if (p.data) blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: p.data }, title: p.name.slice(0, 500) });
          else if (p.fallbackText) blocks.push({ type: "text", text: p.fallbackText });
          break;
        case "reasoning":
          // Thinking blocks must go back unchanged during a tool loop; we keep the raw block in `opaque`.
          // Only Claude's own blocks: another provider's (Gemini parts after a model switch) would be a 400.
          if (m.role === "assistant" && isAnthropicThinking(p.opaque)) blocks.push(p.opaque);
          break;
        case "tool_call":
          blocks.push({ type: "tool_use", id: p.id, name: p.name, input: (p.args ?? {}) as Record<string, unknown> });
          break;
        case "tool_result": {
          // A result with images (export_image) is a list of text and image blocks; text alone stays a string.
          const images = p.content.flatMap((c) => (c.type === "image" ? [{ type: "image" as const, source: { type: "base64" as const, media_type: c.mediaType as "image/png", data: c.data } }] : []));
          const text = textOfParts(p.content);
          const content = images.length ? [...(text ? [{ type: "text" as const, text }] : []), ...images] : text;
          blocks.push({ type: "tool_result", tool_use_id: p.callId, content, ...(p.isError ? { is_error: true } : {}) });
          break;
        }
      }
    }
    push(m.role === "assistant" ? "assistant" : "user", blocks);
  }
  return { ...(system.length ? { system: system.join("\n\n") } : {}), messages: out };
}

const FINISH: Record<string, "stop" | "tool_calls" | "length" | "content_filter"> = {
  end_turn: "stop",
  stop_sequence: "stop",
  pause_turn: "stop",
  tool_use: "tool_calls",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  refusal: "content_filter",
};

/** Claude via the official SDK. Models and their capabilities come from the Models API. */
export class AnthropicAdapter implements ProviderAdapter {
  readonly kind = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly models = new Map<string, SdkModel>();
  private readonly noFallback = new Set<string>();
  private readonly outputLimits: Map<string, number>;
  private readonly noCache: Set<string>;

  constructor(private readonly opts: AnthropicAdapterOptions = {}) {
    this.client = opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
    this.outputLimits = opts.outputLimits ?? new Map();
    this.noCache = opts.noCache ?? new Set();
  }

  async listModels(): Promise<ModelInfo[]> {
    const out: ModelInfo[] = [];
    for await (const m of this.client.models.list()) {
      this.models.set(m.id, m);
      out.push(toModelInfo(m));
    }
    return out;
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const page = await this.client.models.list({ limit: 1 });
      return { ok: true, detail: page.data.length ? "Connected" : "Connected, no models listed", latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  private async modelInfo(id: string): Promise<SdkModel | undefined> {
    if (!this.models.has(id)) {
      try {
        this.models.set(id, await this.client.models.retrieve(id));
      } catch {
        return undefined;
      }
    }
    return this.models.get(id);
  }

  async buildParams(req: ChatRequest, withFallback: boolean): Promise<BetaStreamParams> {
    const info = this.opts.messagesOnly ? undefined : await this.modelInfo(req.model);
    const caps = info?.capabilities;
    const { system, messages } = toAnthropicMessages(req.messages);
    const adaptive = supported(caps, "thinking", "types", "adaptive");
    const effortLevel = req.reasoning && req.reasoning !== "off" ? req.reasoning : req.reasoning === "off" ? "low" : undefined;
    // The model's own limit (Models API), else what the API told us it takes, else a provider
    // default (Vertex lists no output limits); capped so one answer stays a sane size.
    const learned = this.outputLimits.get(req.model);
    const maxTokens = req.maxOutputTokens ?? Math.min(info?.max_tokens ?? learned ?? (this.opts.messagesOnly ? DEFAULT_CLOUD_MAX_OUTPUT : 16_000), learned ?? 64_000, 64_000);
    const params: BetaStreamParams = {
      model: req.model,
      max_tokens: maxTokens,
      stream: true,
      messages,
      ...(system ? { system } : {}),
      // Thinking is data-driven: only models that report adaptive thinking get it.
      ...(adaptive ? { thinking: { type: "adaptive" as const, display: "summarized" as const } } : {}),
      ...(effortLevel && supported(caps, "effort", effortLevel) ? { output_config: { effort: effortLevel } } : {}),
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema, ...(!this.opts.messagesOnly ? { eager_input_streaming: true } : {}) })),
            tool_choice: { type: req.toolChoice === "none" ? ("none" as const) : ("auto" as const) },
          }
        : {}),
      ...(withFallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
      // Prompt caching (Auto model token savers): the API's top-level automatic caching puts the
      // breakpoint on the last cacheable block, so tools, system and the history so far are read
      // from the cache on the next turn of a tool loop (usage.cache_read_input_tokens). Prefixes
      // below the model's minimum are simply not cached. Vertex gets explicit breakpoints instead.
      ...(!this.opts.messagesOnly && this.opts.promptCache !== false ? { cache_control: { type: "ephemeral" as const } } : {}),
    };
    return this.opts.messagesOnly && this.opts.promptCache !== false && !this.noCache.has(req.model) ? withCacheBreakpoints(params) : params;
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    let useFallback = (this.opts.refusalFallback ?? "default") === "default" && !this.noFallback.has(req.model);
    /** This request only: the room left in the window when the API said input + max_tokens do not fit. */
    let room: number | undefined;
    for (let attempt = 0; ; attempt++) {
      let started = false;
      let sent = 0;
      try {
        const params = await this.buildParams(room !== undefined ? { ...req, maxOutputTokens: room } : req, useFallback);
        sent = params.max_tokens;
        for await (const ev of this.run(params, req.signal)) {
          started = true;
          yield ev;
        }
        return;
      } catch (err) {
        // Nothing was sent on yet, so the request can go again with what the 400 taught us.
        const bad = !started && attempt < 3 && err instanceof Anthropic.BadRequestError;
        // If this model or account does not accept server-side fallbacks, remember it and retry without.
        if (bad && useFallback && /fallback/i.test(err.message)) {
          this.noFallback.add(req.model);
          useFallback = false;
          continue;
        }
        // max_tokens over the model's limit (Vertex and old models): learn the limit and go again.
        const next = bad && req.maxOutputTokens === undefined ? nextOutputLimit(err.message, sent, req.model, this.outputLimits) : undefined;
        if (next !== undefined) {
          // A learned limit is in outputLimits for every later request; room is for this one only.
          room = next.learned ? undefined : next.maxTokens;
          continue;
        }
        if (bad && this.opts.messagesOnly && !this.noCache.has(req.model) && /cache/i.test(err.message)) {
          this.noCache.add(req.model);
          continue;
        }
        yield this.mapError(err);
        return;
      }
    }
  }

  private async *run(params: BetaStreamParams, signal: AbortSignal | undefined): AsyncIterable<StreamEvent> {
    const stream = this.client.beta.messages.stream(params, signal ? { signal } : {});
    const blocks = new Map<number, { kind: "text" | "thinking" | "redacted" | "tool"; id?: string; name?: string; json: string; thinking: string; signature: string; raw?: unknown }>();
    let inputTokens = 0;
    let cachedTokens = 0;
    let outputTokens = 0;
    let stopReason: string | null = null;

    for await (const ev of stream) {
      switch (ev.type) {
        case "message_start":
          // input_tokens leaves out cache writes and reads. Like every other adapter, inputTokens is
          // the whole prompt (uncached + cache writes + cache reads); cachedTokens is the part read from the cache.
          cachedTokens = ev.message.usage.cache_read_input_tokens ?? 0;
          inputTokens = (ev.message.usage.input_tokens ?? 0) + (ev.message.usage.cache_creation_input_tokens ?? 0) + cachedTokens;
          yield { type: "start", responseId: ev.message.id };
          break;
        case "content_block_start": {
          const b = ev.content_block;
          if (b.type === "tool_use") {
            blocks.set(ev.index, { kind: "tool", id: b.id, name: b.name, json: "", thinking: "", signature: "" });
            yield { type: "tool_call_start", id: b.id, name: b.name };
          } else if (b.type === "thinking") {
            blocks.set(ev.index, { kind: "thinking", json: "", thinking: b.thinking ?? "", signature: b.signature ?? "" });
          } else if (b.type === "redacted_thinking") {
            blocks.set(ev.index, { kind: "redacted", json: "", thinking: "", signature: "", raw: b });
          } else if (b.type === "text") {
            blocks.set(ev.index, { kind: "text", json: "", thinking: "", signature: "" });
          }
          break;
        }
        case "content_block_delta": {
          const b = blocks.get(ev.index);
          const d = ev.delta;
          if (d.type === "text_delta") yield { type: "text_delta", text: d.text };
          else if (d.type === "thinking_delta" && b) {
            b.thinking += d.thinking;
            if (d.thinking) yield { type: "reasoning_delta", text: d.thinking };
          } else if (d.type === "signature_delta" && b) b.signature += d.signature;
          else if (d.type === "input_json_delta" && b?.id) {
            b.json += d.partial_json;
            yield { type: "tool_call_delta", id: b.id, argsJsonDelta: d.partial_json };
          }
          break;
        }
        case "content_block_stop": {
          const b = blocks.get(ev.index);
          if (b?.kind === "tool" && b.id) {
            let args: unknown = {};
            try {
              args = b.json ? JSON.parse(b.json) : {};
            } catch {
              // With eager input streaming the input is not validated by the API; never run a broken call.
              yield errorEvent("invalid_tool_json", `Tool call ${b.name ?? ""} arrived with arguments that are not valid JSON`, false);
              return;
            }
            yield { type: "tool_call_end", id: b.id, args };
          } else if (b?.kind === "thinking") {
            yield { type: "reasoning_block", text: b.thinking, opaque: { type: "thinking", thinking: b.thinking, signature: b.signature } };
          } else if (b?.kind === "redacted") {
            yield { type: "reasoning_block", text: "", opaque: b.raw };
          }
          break;
        }
        case "message_delta":
          stopReason = ev.delta.stop_reason ?? stopReason;
          outputTokens = ev.usage.output_tokens ?? outputTokens;
          break;
      }
    }
    yield { type: "usage", inputTokens, outputTokens, ...(cachedTokens ? { cachedTokens } : {}) };
    if (!stopReason) {
      // The stream ended without message_delta: the connection dropped, the answer is not whole.
      yield signal?.aborted ? { type: "finish", reason: "error" } : errorEvent("stream_truncated", "The Anthropic stream ended before the model finished.", true);
      return;
    }
    yield { type: "finish", reason: FINISH[stopReason] ?? "stop" };
  }

  private mapError(err: unknown): StreamEvent {
    if (isAbort(err)) return { type: "finish", reason: "error" };
    const wait = err instanceof Anthropic.APIError ? retryAfterMs(err.headers as { get(name: string): string | null } | undefined) : undefined;
    // Most specific first. APIConnectionError is a subclass of APIError in the TS SDK.
    if (err instanceof Anthropic.AuthenticationError) return errorEvent("auth", "The Anthropic API key was rejected. Check it in Connections.", false);
    if (err instanceof Anthropic.NotFoundError) return errorEvent("not_found", err.message, false);
    if (err instanceof Anthropic.RateLimitError) return withRetryAfter(errorEvent("rate_limit", "Rate limited by Anthropic. Try again shortly.", true), wait);
    if (err instanceof Anthropic.APIConnectionError) return errorEvent("network", err.message, true);
    if (err instanceof Anthropic.APIError) {
      const status = err.status ?? 0;
      return withRetryAfter(errorEvent(err.type ?? `http_${status}`, err.message, status === 429 || status >= 500), wait);
    }
    return errorEvent("internal", err instanceof Error ? err.message : String(err), false);
  }
}
