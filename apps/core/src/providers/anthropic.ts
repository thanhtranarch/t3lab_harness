import Anthropic from "@anthropic-ai/sdk";
import { withProviderDefaults, type ChatMessage, type ChatRequest, type ContentPart, type HealthResult, type InputModality, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { errorEvent, isAbort } from "./errors.js";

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
  /** Top-level automatic prompt caching; on unless false. */
  promptCache?: boolean;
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
          if (m.role === "assistant" && p.opaque) blocks.push(p.opaque as BetaContentBlockParam);
          break;
        case "tool_call":
          blocks.push({ type: "tool_use", id: p.id, name: p.name, input: (p.args ?? {}) as Record<string, unknown> });
          break;
        case "tool_result":
          blocks.push({ type: "tool_result", tool_use_id: p.callId, content: textOfParts(p.content), ...(p.isError ? { is_error: true } : {}) });
          break;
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

  constructor(private readonly opts: AnthropicAdapterOptions = {}) {
    this.client = opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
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
    const maxTokens = req.maxOutputTokens ?? Math.min(info?.max_tokens ?? (this.opts.messagesOnly ? 4096 : 16_000), 64_000);
    return {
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
      // below the model's minimum are simply not cached. Not sent on Vertex (messagesOnly).
      ...(!this.opts.messagesOnly && this.opts.promptCache !== false ? { cache_control: { type: "ephemeral" as const } } : {}),
    };
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const useFallback = (this.opts.refusalFallback ?? "default") === "default" && !this.noFallback.has(req.model);
    try {
      yield* this.run(req, useFallback);
    } catch (err) {
      // If this model or account does not accept server-side fallbacks, remember it and retry once without.
      if (useFallback && err instanceof Anthropic.BadRequestError && /fallback/i.test(err.message)) {
        this.noFallback.add(req.model);
        try {
          yield* this.run(req, false);
        } catch (err2) {
          yield this.mapError(err2);
        }
        return;
      }
      yield this.mapError(err);
    }
  }

  private async *run(req: ChatRequest, withFallback: boolean): AsyncIterable<StreamEvent> {
    const params = await this.buildParams(req, withFallback);
    const stream = this.client.beta.messages.stream(params, req.signal ? { signal: req.signal } : {});
    const blocks = new Map<number, { kind: "text" | "thinking" | "redacted" | "tool"; id?: string; name?: string; json: string; thinking: string; signature: string; raw?: unknown }>();
    let inputTokens = 0;
    let cachedTokens = 0;
    let outputTokens = 0;
    let stopReason: string | null = null;

    for await (const ev of stream) {
      switch (ev.type) {
        case "message_start":
          // With prompt caching, input_tokens leaves out cache writes and reads: writes are billed input, so they count here; reads are reported apart.
          inputTokens = (ev.message.usage.input_tokens ?? 0) + (ev.message.usage.cache_creation_input_tokens ?? 0);
          cachedTokens = ev.message.usage.cache_read_input_tokens ?? 0;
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
    yield { type: "finish", reason: stopReason ? (FINISH[stopReason] ?? "stop") : "stop" };
  }

  private mapError(err: unknown): StreamEvent {
    if (isAbort(err)) return { type: "finish", reason: "error" };
    // Most specific first. APIConnectionError is a subclass of APIError in the TS SDK.
    if (err instanceof Anthropic.AuthenticationError) return errorEvent("auth", "The Anthropic API key was rejected. Check it in Connections.", false);
    if (err instanceof Anthropic.NotFoundError) return errorEvent("not_found", err.message, false);
    if (err instanceof Anthropic.RateLimitError) return errorEvent("rate_limit", "Rate limited by Anthropic. Try again shortly.", true);
    if (err instanceof Anthropic.APIConnectionError) return errorEvent("network", err.message, true);
    if (err instanceof Anthropic.APIError) {
      const status = err.status ?? 0;
      return errorEvent(err.type ?? `http_${status}`, err.message, status === 429 || status >= 500);
    }
    return errorEvent("internal", err instanceof Error ? err.message : String(err), false);
  }
}
