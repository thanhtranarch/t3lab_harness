import { randomUUID } from "node:crypto";
import { NO_CAPS, withProviderDefaults, type ChatMessage, type ChatRequest, type ContentPart, type HealthResult, type ModelInfo, type ProviderAdapter, type ReasoningLevel, type StreamEvent } from "@t3lab/protocol";
import { errorEvent, isAbort, retryAfterMs, withRetryAfter } from "./errors.js";
import { parseSse } from "./sse.js";

/**
 * Google Gemini through the official Gemini API (generativelanguage.googleapis.com, v1beta)
 * with an API key. This is not the Gemini CLI consumer sign-in (docs/architecture.md 4.3 B).
 * Plain fetch, no SDK. The key goes in the x-goog-api-key header, never in the URL.
 */
export interface GeminiAdapterOptions {
  apiKey: string;
  /** Defaults to https://generativelanguage.googleapis.com/v1beta */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/** Our ids for function calls that came without an id. Calls with these ids are answered by name only. */
const LOCAL_ID = "t3g_";
/** Documented dummy signature for function calls the API did not make (for example history from another provider). */
const SKIP_SIGNATURE = "skip_thought_signature_validator";

export interface GeminiModel {
  name: string;
  baseModelId?: string;
  displayName?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  thinking?: boolean;
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown>; parts?: { inlineData: { mimeType: string; data: string } }[] };
}

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

/** What we keep in a reasoning part's `opaque`: the model's own parts, sent back unchanged next turn. */
interface GeminiOpaque {
  provider: "gemini";
  parts: GeminiPart[];
}

const isGeminiOpaque = (o: unknown): o is GeminiOpaque =>
  !!o && typeof o === "object" && (o as GeminiOpaque).provider === "gemini" && Array.isArray((o as GeminiOpaque).parts);

const stripModelsPrefix = (id: string) => id.replace(/^models\//, "");

/**
 * Model list entry → ModelInfo. The Model resource (https://ai.google.dev/api/models) reports
 * `inputTokenLimit`, `outputTokenLimit`, `supportedGenerationMethods` and `thinking`; it does not
 * report modalities, so images and PDFs are what generateContent models take in general
 * (document processing docs), within the limits in limits.ts.
 */
export function toModelInfo(m: GeminiModel): ModelInfo {
  const id = stripModelsPrefix(m.name);
  return withProviderDefaults("gemini", {
    id,
    displayName: m.displayName || id,
    ...(m.inputTokenLimit ? { contextWindow: m.inputTokenLimit } : {}),
    ...(m.outputTokenLimit ? { maxOutput: m.outputTokenLimit } : {}),
    // The API reports only `thinking`. Tools, images and PDFs are what generateContent models
    // accept in general; the UI lets the user override caps per model (section 4.2).
    caps: {
      streaming: true,
      tools: true,
      parallelTools: true,
      vision: true,
      pdfInput: true,
      reasoning: m.thinking === true,
      jsonSchemaOutput: true,
      promptCaching: true,
    },
    ...(m.inputTokenLimit ? { windowFrom: "api" as const } : {}),
    source: "api",
  });
}

const canEmbed = (m: GeminiModel) => (m.supportedGenerationMethods ?? []).some((x) => x === "embedContent" || x === "batchEmbedContents");
/** Texts per batchEmbedContents request (the API takes at most 100). */
const GEMINI_EMBED_BATCH = 100;
const canGenerate = (m: GeminiModel) => (m.supportedGenerationMethods ?? []).some((x) => x === "generateContent" || x === "streamGenerateContent");

const textOfParts = (parts: ContentPart[]) => parts.map((p) => (p.type === "text" ? p.text : "")).join("");

/**
 * Maps our messages to Gemini `contents` (roles user / model) and `systemInstruction`.
 * An assistant message that carries Gemini parts in `opaque` is sent back exactly as the
 * model produced it, so thought signatures stay on the part they came with.
 */
export function toGeminiContents(messages: ChatMessage[]): { systemInstruction?: { parts: { text: string }[] }; contents: GeminiContent[] } {
  const system: string[] = [];
  const contents: GeminiContent[] = [];
  const callNames = new Map<string, string>();
  const push = (role: "user" | "model", parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts.push(...parts);
    else contents.push({ role, parts });
  };

  for (const m of messages) {
    if (m.role === "system") {
      const t = textOfParts(m.parts);
      if (t) system.push(t);
      continue;
    }
    for (const p of m.parts) if (p.type === "tool_call") callNames.set(p.id, p.name);

    if (m.role === "assistant") {
      const replay = m.parts.flatMap((p) => (p.type === "reasoning" && isGeminiOpaque(p.opaque) ? p.opaque.parts : []));
      if (replay.length) {
        // Never merge model turns that carry signatures: their position matters.
        contents.push({ role: "model", parts: replay.map((x) => ({ ...x })) });
        continue;
      }
      const parts: GeminiPart[] = [];
      let signed = false;
      for (const p of m.parts) {
        if (p.type === "text" && p.text) parts.push({ text: p.text });
        else if (p.type === "tool_call") {
          parts.push({
            functionCall: { ...(p.id.startsWith(LOCAL_ID) ? {} : { id: p.id }), name: p.name, args: (p.args ?? {}) as Record<string, unknown> },
            // The first call of a step needs a signature on newer models; this one was not made by Gemini.
            ...(signed ? {} : { thoughtSignature: SKIP_SIGNATURE }),
          });
          signed = true;
        }
      }
      push("model", parts);
      continue;
    }

    // user and tool messages both go in as role "user".
    const parts: GeminiPart[] = [];
    for (const p of m.parts) {
      switch (p.type) {
        case "text":
          if (p.text) parts.push({ text: p.text });
          break;
        case "image":
          parts.push({ inlineData: { mimeType: p.mediaType, data: p.data } });
          break;
        case "document":
          // inline_data with application/pdf (document processing docs); without bytes, the text layer.
          if (p.data) parts.push({ inlineData: { mimeType: "application/pdf", data: p.data } });
          else if (p.fallbackText) parts.push({ text: p.fallbackText });
          break;
        case "tool_result": {
          const text = textOfParts(p.content);
          const images = p.content.flatMap((c) => (c.type === "image" ? [{ inlineData: { mimeType: c.mediaType, data: c.data } }] : []));
          parts.push({
            functionResponse: {
              ...(p.callId.startsWith(LOCAL_ID) ? {} : { id: p.callId }),
              name: callNames.get(p.callId) ?? "",
              response: p.isError ? { error: text } : { result: text },
              ...(images.length ? { parts: images } : {}),
            },
          });
          break;
        }
        default:
          break;
      }
    }
    push("user", parts);
  }
  return { ...(system.length ? { systemInstruction: { parts: [{ text: system.join("\n\n") }] } } : {}), contents };
}

/** Thinking levels for models that take `thinkingLevel`. "off" asks for the lowest level all such models accept. */
const LEVEL: Record<ReasoningLevel, string> = { off: "LOW", low: "LOW", medium: "MEDIUM", high: "HIGH" };
/** Budgets for older models that take only `thinkingBudget`. 512 to 24576 is inside the range of every such model. */
const BUDGET: Record<ReasoningLevel, number> = { off: 512, low: 1024, medium: 8192, high: 24576 };

const FILTERED = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION", "ESCALATION", "PUP_LIMITED_DISABLED"]);

interface StreamChunk {
  responseId?: string;
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string; finishMessage?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
  error?: { code?: number; message?: string; status?: string };
}

interface ApiError {
  status: number;
  message: string;
  reason?: string;
  /** How long to wait: the Retry-After header, or the RetryInfo detail ("retryDelay": "30s"). */
  retryAfterMs?: number;
}

/** Thrown by request helpers; turned into a StreamEvent or a health result. */
class GeminiHttpError extends Error {
  constructor(readonly info: ApiError) {
    super(info.message);
  }
}

async function readError(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => "");
  const header = retryAfterMs(res.headers);
  try {
    const body = JSON.parse(text) as { error?: { message?: string; status?: string; details?: { reason?: string; retryDelay?: string }[] } };
    const reason = body.error?.details?.find((d) => d.reason)?.reason ?? body.error?.status;
    const delay = /^(\d+(?:\.\d+)?)s$/.exec(body.error?.details?.find((d) => d.retryDelay)?.retryDelay ?? "")?.[1];
    const wait = header ?? (delay ? Number(delay) * 1000 : undefined);
    return { status: res.status, message: body.error?.message || res.statusText || `HTTP ${res.status}`, ...(reason ? { reason } : {}), ...(wait !== undefined ? { retryAfterMs: wait } : {}) };
  } catch {
    return { status: res.status, message: text.slice(0, 500) || res.statusText || `HTTP ${res.status}`, ...(header !== undefined ? { retryAfterMs: header } : {}) };
  }
}

export function mapApiError(e: ApiError): StreamEvent {
  const badKey = e.status === 401 || e.status === 403 || e.reason === "API_KEY_INVALID" || (e.status === 400 && /api key/i.test(e.message));
  if (badKey) return errorEvent("auth", "The Gemini API key was rejected. Check it in Connections.", false);
  if (e.status === 404) return errorEvent("not_found", e.message, false);
  if (e.status === 429) return withRetryAfter(errorEvent("rate_limit", "Rate limited by the Gemini API. Try again shortly.", true), e.retryAfterMs);
  if (e.status >= 500) return withRetryAfter(errorEvent(`http_${e.status}`, e.message, true), e.retryAfterMs);
  return errorEvent(`http_${e.status}`, e.message, false);
}

/** Gemini API adapter: models from models.list, chat from streamGenerateContent (SSE). */
export class GeminiAdapter implements ProviderAdapter {
  readonly kind = "gemini" as const;
  private readonly base: string;
  private readonly fetch: typeof fetch;
  private readonly models = new Map<string, GeminiModel>();
  /** Models that rejected `thinkingLevel`; they get `thinkingBudget` instead. */
  private readonly budgetOnly = new Set<string>();

  constructor(private readonly opts: GeminiAdapterOptions) {
    this.base = (opts.baseUrl ?? GEMINI_BASE_URL).replace(/\/+$/, "");
    this.fetch = opts.fetchImpl ?? globalThis.fetch;
  }

  private headers(): Record<string, string> {
    return { "content-type": "application/json", "x-goog-api-key": this.opts.apiKey };
  }

  private async getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const res = await this.fetch(`${this.base}/${path}`, { headers: this.headers(), signal: signal ?? null });
    if (!res.ok) throw new GeminiHttpError(await readError(res));
    return (await res.json()) as T;
  }

  async listModels(): Promise<ModelInfo[]> {
    const out: ModelInfo[] = [];
    let token: string | undefined;
    do {
      const q = new URLSearchParams({ pageSize: "1000", ...(token ? { pageToken: token } : {}) });
      const page = await this.getJson<{ models?: GeminiModel[]; nextPageToken?: string }>(`models?${q}`);
      for (const m of page.models ?? []) {
        if (!canGenerate(m)) continue;
        this.models.set(stripModelsPrefix(m.name), m);
        out.push(toModelInfo(m));
      }
      token = page.nextPageToken || undefined;
    } while (token);
    return out;
  }

  /** Models whose methods include embedContent or batchEmbedContents. */
  async listEmbeddingModels(): Promise<ModelInfo[]> {
    const out: ModelInfo[] = [];
    let token: string | undefined;
    do {
      const q = new URLSearchParams({ pageSize: "1000", ...(token ? { pageToken: token } : {}) });
      const page = await this.getJson<{ models?: GeminiModel[]; nextPageToken?: string }>(`models?${q}`);
      for (const m of page.models ?? []) if (canEmbed(m)) out.push({ ...toModelInfo(m), caps: { ...NO_CAPS, streaming: false } });
      token = page.nextPageToken || undefined;
    } while (token);
    return out;
  }

  /**
   * models/{model}:batchEmbedContents with one request per text, so each text gets its own vector
   * (request shape from ai.google.dev/gemini-api/docs/embeddings). No taskType: newer models refuse it.
   */
  async embed(model: string, texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const id = stripModelsPrefix(model);
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += GEMINI_EMBED_BATCH) {
      const part = texts.slice(i, i + GEMINI_EMBED_BATCH);
      const res = await this.fetch(`${this.base}/models/${encodeURIComponent(id)}:batchEmbedContents`, {
        method: "POST",
        headers: this.headers(),
        signal: signal ?? AbortSignal.timeout(120_000),
        body: JSON.stringify({ requests: part.map((text) => ({ model: `models/${id}`, content: { parts: [{ text }] } })) }),
      });
      if (!res.ok) {
        const ev = mapApiError(await readError(res));
        throw new Error(`Embeddings failed: ${ev.type === "error" ? ev.message : res.statusText}`);
      }
      const body = (await res.json()) as { embeddings?: { values?: number[] }[] };
      const vecs = body.embeddings ?? [];
      if (vecs.length !== part.length || vecs.some((v) => !v.values?.length)) throw new Error(`Embeddings failed: expected ${part.length} vectors, got ${vecs.length}`);
      for (const v of vecs) out.push(v.values!);
    }
    return out;
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const page = await this.getJson<{ models?: GeminiModel[] }>("models?pageSize=1");
      return { ok: true, detail: page.models?.length ? "Connected" : "Connected, no models listed", latencyMs: Date.now() - t0 };
    } catch (err) {
      if (err instanceof GeminiHttpError) {
        const ev = mapApiError(err.info);
        return { ok: false, detail: ev.type === "error" ? ev.message : err.message };
      }
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  private async modelInfo(id: string, signal?: AbortSignal): Promise<GeminiModel | undefined> {
    if (!this.models.has(id)) {
      try {
        this.models.set(id, await this.getJson<GeminiModel>(`models/${encodeURIComponent(id)}`, signal));
      } catch {
        return undefined;
      }
    }
    return this.models.get(id);
  }

  /** The request body for streamGenerateContent. Thinking is set only for models that report it. */
  async buildBody(req: ChatRequest, budget = false): Promise<Record<string, unknown>> {
    const model = stripModelsPrefix(req.model);
    const info = await this.modelInfo(model, req.signal);
    const { systemInstruction, contents } = toGeminiContents(req.messages);
    const thinking = info?.thinking === true;
    const level = req.reasoning;
    const generationConfig: Record<string, unknown> = {
      ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      ...(thinking
        ? { thinkingConfig: { includeThoughts: true, ...(level ? (budget ? { thinkingBudget: BUDGET[level] } : { thinkingLevel: LEVEL[level] }) : {}) } }
        : {}),
    };
    return {
      contents,
      ...(systemInstruction ? { systemInstruction } : {}),
      ...(req.tools?.length
        ? {
            tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.inputSchema })) }],
            toolConfig: { functionCallingConfig: { mode: req.toolChoice === "none" ? "NONE" : "AUTO" } },
          }
        : {}),
      ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
    };
  }

  private async post(req: ChatRequest, budget: boolean): Promise<Response> {
    const model = stripModelsPrefix(req.model);
    return this.fetch(`${this.base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: this.headers(),
      signal: req.signal ?? null,
      body: JSON.stringify(await this.buildBody(req, budget)),
    });
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const model = stripModelsPrefix(req.model);
    let res: Response;
    try {
      const budget = this.budgetOnly.has(model);
      res = await this.post(req, budget);
      if (!res.ok && !budget && req.reasoning) {
        const err = await readError(res);
        // Older thinking models take a token budget, not a level. Remember it and retry once.
        if (err.status === 400 && /thinking.?level/i.test(err.message)) {
          this.budgetOnly.add(model);
          res = await this.post(req, true);
        } else {
          yield mapApiError(err);
          return;
        }
      }
    } catch (err) {
      if (isAbort(err)) {
        yield { type: "finish", reason: "error" };
        return;
      }
      yield errorEvent("network", err instanceof Error ? err.message : String(err), true);
      return;
    }
    if (!res.ok || !res.body) {
      yield mapApiError(await readError(res));
      return;
    }
    yield* this.readStream(res.body, req.signal);
  }

  private async *readStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    /** The model's parts, kept as received (text fragments joined) so they can be sent back. */
    const raw: GeminiPart[] = [];
    let thoughts = "";
    let hasSignature = false;
    let callCount = 0;
    let started = false;
    let finishReason: string | undefined;
    let finishMessage = "";
    let blocked = false;
    let usage: StreamChunk["usageMetadata"];
    let prefix = "";

    const keep = (p: GeminiPart) => {
      const last = raw[raw.length - 1];
      // Join text fragments of the same kind, but never into or across a part that has a signature.
      const joinable = p.text !== undefined && !p.thoughtSignature && last?.text !== undefined && !last.thoughtSignature && !!last.thought === !!p.thought && !last.functionCall;
      if (joinable && last) last.text += p.text ?? "";
      else raw.push({ ...p });
    };

    try {
      for await (const data of parseSse(body, signal)) {
        const chunk = JSON.parse(data) as StreamChunk;
        if (chunk.error) {
          yield mapApiError({ status: chunk.error.code ?? 500, message: chunk.error.message ?? "Stream error", ...(chunk.error.status ? { reason: chunk.error.status } : {}) });
          return;
        }
        if (!started) {
          started = true;
          prefix = `${LOCAL_ID}${(chunk.responseId ?? randomUUID()).replace(/[^A-Za-z0-9]/g, "").slice(0, 16)}_`;
          yield chunk.responseId ? { type: "start", responseId: chunk.responseId } : { type: "start" };
        }
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        if (chunk.promptFeedback?.blockReason) blocked = true;
        const cand = chunk.candidates?.[0];
        for (const p of cand?.content?.parts ?? []) {
          if (p.thoughtSignature) hasSignature = true;
          if (p.functionCall) {
            const id = p.functionCall.id || `${prefix}${callCount}`;
            callCount++;
            keep(p);
            yield { type: "tool_call_start", id, name: p.functionCall.name };
            yield { type: "tool_call_end", id, args: p.functionCall.args ?? {} };
          } else if (p.text !== undefined) {
            keep(p);
            if (!p.text) continue;
            if (p.thought) {
              thoughts += p.text;
              yield { type: "reasoning_delta", text: p.text };
            } else yield { type: "text_delta", text: p.text };
          } else if (p.thoughtSignature) keep(p);
        }
        if (cand?.finishReason) {
          finishReason = cand.finishReason;
          finishMessage = cand.finishMessage ?? "";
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
    if (signal?.aborted) {
      yield { type: "finish", reason: "error" };
      return;
    }

    // Thoughts and signatures must go back with the next turn: keep the model's parts in `opaque`.
    if (thoughts || hasSignature) yield { type: "reasoning_block", text: thoughts, opaque: { provider: "gemini", parts: raw } satisfies GeminiOpaque };
    if (usage) {
      yield {
        type: "usage",
        inputTokens: usage.promptTokenCount ?? 0,
        outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
        ...(usage.cachedContentTokenCount ? { cachedTokens: usage.cachedContentTokenCount } : {}),
      };
    }
    if (finishReason === "MALFORMED_FUNCTION_CALL") {
      yield errorEvent("invalid_tool_call", finishMessage || "Gemini produced a function call that is not valid", true);
      return;
    }
    if (finishReason === "MISSING_THOUGHT_SIGNATURE") {
      yield errorEvent("missing_thought_signature", finishMessage || "Gemini needs the thought signatures of earlier tool calls", false);
      return;
    }
    // Every complete answer ends with a finishReason (or a blocked prompt): without one the stream was cut.
    if (!finishReason && !blocked) {
      yield errorEvent("stream_truncated", "The Gemini stream ended before the model finished.", true);
      return;
    }
    let reason: "stop" | "tool_calls" | "length" | "content_filter" = "stop";
    if (blocked || (finishReason && FILTERED.has(finishReason))) reason = "content_filter";
    else if (finishReason === "MAX_TOKENS") reason = "length";
    else if (callCount > 0) reason = "tool_calls";
    yield { type: "finish", reason };
  }
}
