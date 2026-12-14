import { classifyHost, NO_CAPS, withProviderDefaults, type ChatMessage, type ChatRequest, type HealthResult, type InputModality, type ModelInfo, type ProviderAdapter, type ProviderKind, type StreamEvent } from "@t3lab/protocol";
import { errorEvent, isAbort, retryAfterMs, withRetryAfter } from "./errors.js";
import { parseSse } from "./sse.js";
import { parseRerankResponse } from "../knowledge/rerank.js";

export interface OpenAICompatibleOptions {
  kind: Extract<ProviderKind, "openai" | "openai-compatible" | "ollama" | "azure">;
  /** For example https://api.openai.com/v1 or http://127.0.0.1:11434/v1 */
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

type OAIMessage =
  | { role: "system" | "user"; content: string | { type: string; [k: string]: unknown }[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

/** Text of a message; a PDF part counts as its text layer (servers that cannot take files). */
const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === "text" ? p.text : p.type === "document" ? p.fallbackText : "")).join("");

/**
 * `files`: send PDFs as Chat Completions file content parts, `{ type: "file", file: { filename,
 * file_data } }` (OpenAI API reference, ChatCompletionContentPartFile; PDF files guide). Only the
 * OpenAI API gets it; other servers get the text layer.
 */
export function toOpenAIMessages(messages: ChatMessage[], o: { files?: boolean } = {}): OAIMessage[] {
  const out: OAIMessage[] = [];
  // A tool message is text only: images the tools returned (export_image) follow the run of tool
  // messages as one user message, so every tool message still comes right after its tool calls.
  let toolImages: { type: string; [k: string]: unknown }[] = [];
  const flushImages = () => {
    if (toolImages.length) out.push({ role: "user", content: [{ type: "text", text: TOOL_IMAGES_NOTE }, ...toolImages] });
    toolImages = [];
  };
  for (const m of messages) {
    if (m.role !== "tool") flushImages();
    if (m.role === "system") out.push({ role: "system", content: textOf(m) });
    else if (m.role === "user") {
      const rich = m.parts.some((p) => p.type === "image" || (o.files && p.type === "document" && p.data));
      if (!rich) out.push({ role: "user", content: textOf(m) });
      else
        out.push({
          role: "user",
          content: m.parts.flatMap((p): { type: string; [k: string]: unknown }[] =>
            p.type === "text" ? [{ type: "text", text: p.text }]
            : p.type === "image" ? [{ type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } }]
            : p.type === "document" ? (o.files && p.data ? [{ type: "file", file: { filename: p.name, file_data: `data:application/pdf;base64,${p.data}` } }] : [{ type: "text", text: p.fallbackText }])
            : [],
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
        if (p.type !== "tool_result") continue;
        out.push({ role: "tool", tool_call_id: p.callId, content: p.content.map((c) => (c.type === "text" ? c.text : "")).join("") });
        for (const c of p.content) if (c.type === "image") toolImages.push({ type: "image_url", image_url: { url: `data:${c.mediaType};base64,${c.data}` } });
      }
    }
  }
  flushImages();
  return out;
}

/** The text before the images tools returned, when a provider takes images only in a user message. */
export const TOOL_IMAGES_NOTE = "Images returned by the tool calls above, in order (each result names its images):";

/** One entry of GET /models. Only `id` is standard; the rest is what some servers add. */
export type RawModel = { id: string } & Record<string, unknown>;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * Reads the limits a server reports in GET /models, each field as its server documents it:
 * - llama.cpp server (tools/server/README.md): `meta.n_ctx_train` (the server's default context
 *   when started without -c), the router's `memory.effective.n_ctx` (the loaded context), and
 *   `architecture.input_modalities` (["text", "image", ...]);
 * - vLLM (ModelCard in vllm/entrypoints/serve/engine/protocol.py): `max_model_len`;
 * - OpenRouter (GET /api/v1/models): `context_length`, `top_provider.context_length`,
 *   `top_provider.max_completion_tokens`, `architecture.input_modalities` (text, image, file, ...);
 * - Groq: `context_window`, `max_completion_tokens`; Mistral: `max_context_length`, `capabilities.vision`;
 * - LM Studio's native list: `loaded_context_length`, `max_context_length`.
 * The OpenAI API itself reports only id, created and owned_by, so its models get no window.
 */
export function toOpenAIModelInfo(kind: OpenAICompatibleOptions["kind"], m: RawModel): ModelInfo {
  const meta = obj(m.meta);
  const arch = obj(m.architecture);
  const top = obj(m.top_provider);
  const memory = obj(obj(m.memory)?.effective);
  const caps = obj(m.capabilities);
  const runtime = num(memory?.n_ctx) ?? num(meta?.n_ctx) ?? num(m.n_ctx) ?? num(m.loaded_context_length) ?? num(m.max_model_len) ?? num(top?.context_length) ?? num(m.context_length) ?? num(m.context_window) ?? num(m.max_context_length);
  const train = num(meta?.n_ctx_train);
  const contextWindow = runtime ?? train;
  const maxOutput = num(top?.max_completion_tokens) ?? num(m.max_completion_tokens) ?? num(m.max_output_tokens);
  const reported = Array.isArray(arch?.input_modalities) ? (arch!.input_modalities as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const modalities: InputModality[] | undefined = reported
    ? [...new Set(reported.flatMap((x): InputModality[] => (x === "text" ? ["text"] : x === "image" ? ["image"] : x === "file" || x === "pdf" ? ["pdf"] : x === "audio" ? ["audio"] : x === "video" ? ["video"] : [])))]
    : caps?.vision === true ? ["text", "image"] : undefined;
  return withProviderDefaults(kind, {
    id: m.id,
    displayName: typeof m.name === "string" && m.name.trim() ? m.name.trim().slice(0, 200) : m.id,
    ...(contextWindow ? { contextWindow, windowFrom: runtime ? ("api" as const) : ("train" as const) } : {}),
    ...(maxOutput ? { maxOutput } : {}),
    caps: {
      ...NO_CAPS,
      tools: true,
      vision: modalities?.includes("image") ?? false,
      // Only the OpenAI API takes PDF file parts in Chat Completions; a gateway that says "file" may still not.
      pdfInput: kind === "openai" && (modalities?.includes("pdf") ?? false),
      jsonSchemaOutput: jsonSchemaHint(kind, m),
    },
    ...(modalities ? { inputModalities: modalities } : {}),
    // Chat Completions has no field for tool support, so `tools: true` above is a guess.
    capsFrom: "default",
    source: "probe",
  });
}

/**
 * Constrained output (response_format json_schema), as far as the server says. OpenAI, Azure and
 * Ollama take it. For other servers: a `capabilities` list with "structured_outputs" or
 * "json_schema", or OpenRouter's `supported_parameters` with "structured_outputs".
 */
export function jsonSchemaHint(kind: OpenAICompatibleOptions["kind"], m: Record<string, unknown>): boolean {
  if (kind === "openai" || kind === "azure" || kind === "ollama") return true;
  const has = (v: unknown) => Array.isArray(v) && v.some((x) => x === "structured_outputs" || x === "json_schema");
  const caps = m.capabilities;
  return has(m.supported_parameters) || has(caps) || (!!caps && typeof caps === "object" && !Array.isArray(caps) && ((caps as Record<string, unknown>).structured_outputs === true || (caps as Record<string, unknown>).json_schema === true));
}

/**
 * Image input from a /models entry, when the server says so (besides what toOpenAIModelInfo reads): OpenRouter-style
 * `architecture.input_modalities`, `input_modalities` or `modalities.input`, a `capabilities` list
 * with "vision" (or an object with vision true), or LM Studio's `type: "vlm"`. False when unknown.
 */
export function takesImagesHint(m: Record<string, unknown>): boolean {
  const has = (v: unknown) => Array.isArray(v) && v.some((x) => x === "image" || x === "vision");
  const arch = m.architecture as { input_modalities?: unknown } | undefined;
  const mods = m.modalities as { input?: unknown } | undefined;
  const caps = m.capabilities;
  return has(arch?.input_modalities) || has(m.input_modalities) || has(mods?.input) || has(caps) || (!!caps && typeof caps === "object" && (caps as { vision?: unknown }).vision === true) || m.type === "vlm";
}

/**
 * What a local server says about one model besides GET /v1/models. Every field is optional: an
 * older server, or one of another kind, may report none of it.
 */
export interface LocalModelDetail {
  /** The server listed the model's capabilities (so `tools` and `vision` are its word, not a guess). */
  listed?: boolean;
  tools?: boolean;
  vision?: boolean;
  reasoning?: boolean;
  /** Context the model is loaded with now. */
  loaded?: number;
  /** Context the model is set to load with (Ollama Modelfile `num_ctx`). */
  configured?: number;
  /** Longest context the model was trained for. */
  train?: number;
}

/**
 * Ollama `POST /api/show` (docs.ollama.com/api/show): `capabilities` lists "completion", "tools",
 * "vision", "thinking", "embedding"...; `parameters` is Modelfile text with lines such as
 * "num_ctx 8192"; `model_info["<architecture>.context_length"]` is the trained length.
 */
export function ollamaShowDetail(body: unknown): LocalModelDetail {
  const b = obj(body);
  if (!b) return {};
  const out: LocalModelDetail = {};
  if (Array.isArray(b.capabilities)) {
    const caps = b.capabilities.filter((x): x is string => typeof x === "string");
    Object.assign(out, { listed: true, tools: caps.includes("tools"), vision: caps.includes("vision"), reasoning: caps.includes("thinking") });
  }
  if (typeof b.parameters === "string") {
    const m = /^\s*num_ctx\s+(\d+)\s*$/m.exec(b.parameters);
    const n = m ? num(Number(m[1])) : undefined;
    if (n) out.configured = n;
  }
  const info = obj(b.model_info);
  const arch = typeof info?.["general.architecture"] === "string" ? (info["general.architecture"] as string) : undefined;
  const train = arch ? num(info?.[`${arch}.context_length`]) : undefined;
  if (train) out.train = train;
  return out;
}

/** Ollama `GET /api/ps` (docs.ollama.com/api/ps): the loaded models with their `context_length`, by name. */
export function ollamaLoaded(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const models = obj(body)?.models;
  if (!Array.isArray(models)) return out;
  for (const m of models) {
    const e = obj(m);
    const ctx = num(e?.context_length);
    if (!e || !ctx) continue;
    for (const name of [e.name, e.model]) if (typeof name === "string") out.set(ollamaName(name), ctx);
  }
  return out;
}

/** Ollama treats "llama3.2" and "llama3.2:latest" as the same model. */
const ollamaName = (name: string) => (name.includes(":") ? name : `${name}:latest`);

/**
 * LM Studio `GET /api/v1/models` (lmstudio.ai/docs/developer/rest/list): per model `key`,
 * `max_context_length`, `capabilities.vision`, `capabilities.trained_for_tool_use` and
 * `loaded_instances[{ id, config.context_length }]`. Embedding models have no capabilities.
 */
export function lmStudioModels(body: unknown): Map<string, LocalModelDetail> {
  const out = new Map<string, LocalModelDetail>();
  const models = obj(body)?.models;
  if (!Array.isArray(models)) return out;
  for (const m of models) {
    const e = obj(m);
    if (!e || typeof e.key !== "string") continue;
    const caps = obj(e.capabilities);
    const loaded = Array.isArray(e.loaded_instances) ? e.loaded_instances.map(obj) : [];
    const d: LocalModelDetail = {};
    if (caps) Object.assign(d, { listed: true, tools: caps.trained_for_tool_use === true, vision: caps.vision === true, reasoning: !!caps.reasoning });
    const ctx = num(obj(loaded[0]?.config)?.context_length);
    if (ctx) d.loaded = ctx;
    const train = num(e.max_context_length);
    if (train) d.train = train;
    out.set(e.key, d);
    for (const inst of loaded) if (typeof inst?.id === "string" && !out.has(inst.id)) out.set(inst.id, d);
  }
  return out;
}

/** The model as the server reports it: the loaded context first, then the configured one; its own capability list over the adapter's guess. */
export function withLocalDetail(info: ModelInfo, d: LocalModelDetail | undefined): ModelInfo {
  if (!d) return info;
  const window = d.loaded ? { contextWindow: d.loaded, windowFrom: "loaded" as const } : d.configured ? { contextWindow: d.configured, windowFrom: "api" as const } : {};
  const caps = d.listed ? { ...info.caps, tools: !!d.tools, parallelTools: info.caps.parallelTools && !!d.tools, vision: !!d.vision, reasoning: !!d.reasoning } : info.caps;
  const modalities: InputModality[] | undefined = d.listed ? (d.vision ? [...new Set([...(info.inputModalities ?? ["text" as const]), "image" as const])] : (info.inputModalities ?? ["text"]).filter((x) => x !== "image")) : info.inputModalities;
  return {
    ...info,
    ...window,
    ...(d.train ? { trainWindow: d.train } : {}),
    caps,
    ...(modalities ? { inputModalities: modalities } : {}),
    ...(d.listed ? { capsFrom: "server" as const } : {}),
  };
}

/** Runs `fn` over `items`, at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]!);
    }
  }));
  return out;
}

/** How long a model's /api/show answer is reused; /api/ps is asked again after a few seconds. */
const SHOW_TTL_MS = 5 * 60_000;
const LOADED_TTL_MS = 5_000;
/** A local server answers these at once; one that does not is skipped, and the list is used as it is. */
const LOCAL_TIMEOUT_MS = 3_000;

/** OpenAI Chat Completions streaming. Also covers Ollama and LM Studio, which speak the same API. */
export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly kind: OpenAICompatibleOptions["kind"];
  private readonly base: string;
  private readonly fetch: typeof fetch;
  private readonly shown = new Map<string, { at: number; d: LocalModelDetail }>();
  /** Models whose last listing said they take a JSON schema (LM07). */
  private readonly schemaCaps = new Map<string, boolean>();
  private loadedCache?: { at: number; map: Map<string, number> | undefined };
  /** Undefined until tried; false when the server has no LM Studio list (llama.cpp, vLLM...). */
  private lmStudio?: boolean;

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
    const body = (await res.json()) as { data?: RawModel[] };
    const models = (body.data ?? []).filter((m) => typeof m?.id === "string").map((m) => {
      const info = toOpenAIModelInfo(this.kind, m);
      // Other image-input hints (LM Studio's type "vlm", a capabilities list with "vision").
      if (info.caps.vision || !takesImagesHint(m)) return info;
      return { ...info, caps: { ...info.caps, vision: true }, inputModalities: [...new Set([...(info.inputModalities ?? ["text" as const]), "image" as const])] };
    });
    const details = await this.localDetails(models.map((m) => m.id));
    const out = details ? models.map((m) => withLocalDetail(m, details.get(m.id))) : models;
    for (const m of out) this.schemaCaps.set(m.id, m.caps.jsonSchemaOutput);
    return out;
  }

  private get root(): string {
    return this.base.replace(/\/v\d+$/, "");
  }

  /** A server on this PC or the local network, where the native endpoints below are worth asking. */
  private get local(): boolean {
    try {
      return classifyHost(new URL(this.base).hostname) !== "cloud";
    } catch {
      return false;
    }
  }

  /** GET or POST JSON with a short timeout; undefined on any failure, so the plain model list still stands. */
  private async json(url: string, body?: unknown): Promise<unknown> {
    try {
      const res = await this.fetch(url, { method: body === undefined ? "GET" : "POST", headers: this.headers(), signal: AbortSignal.timeout(LOCAL_TIMEOUT_MS), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * What Ollama (/api/ps, /api/show) or LM Studio (/api/v1/models) says about each model: the
   * context it is loaded with, the tools and image input it supports. Undefined for other servers.
   */
  private async localDetails(ids: string[]): Promise<Map<string, LocalModelDetail> | undefined> {
    if (!ids.length) return undefined;
    if (this.kind === "ollama") {
      const loaded = await this.ollamaLoadedNow();
      const shown = await pool(ids, 4, (id) => this.ollamaShow(id));
      return new Map(ids.map((id, i) => {
        const ctx = loaded?.get(ollamaName(id));
        return [id, { ...shown[i], ...(ctx ? { loaded: ctx } : {}) }];
      }));
    }
    if (this.kind === "openai-compatible" && this.local) return this.lmStudioNow();
    return undefined;
  }

  private async ollamaLoadedNow(): Promise<Map<string, number> | undefined> {
    if (this.loadedCache && Date.now() - this.loadedCache.at < LOADED_TTL_MS) return this.loadedCache.map;
    const body = await this.json(`${this.root}/api/ps`);
    const map = body === undefined ? undefined : ollamaLoaded(body);
    this.loadedCache = { at: Date.now(), map };
    return map;
  }

  private async ollamaShow(model: string): Promise<LocalModelDetail> {
    const hit = this.shown.get(model);
    if (hit && Date.now() - hit.at < SHOW_TTL_MS) return hit.d;
    const body = await this.json(`${this.root}/api/show`, { model });
    const d = ollamaShowDetail(body);
    if (body !== undefined) this.shown.set(model, { at: Date.now(), d });
    return d;
  }

  private async lmStudioNow(): Promise<Map<string, LocalModelDetail> | undefined> {
    if (this.lmStudio === false) return undefined;
    const body = await this.json(`${this.root}/api/v1/models`);
    const map = body === undefined ? undefined : lmStudioModels(body);
    // Asked once per adapter: a server without this list is not LM Studio.
    if (this.lmStudio === undefined) this.lmStudio = !!map?.size;
    return map?.size ? map : undefined;
  }

  /** The context the model is loaded with now (Ollama /api/ps, LM Studio loaded instance); undefined when not loaded. */
  async loadedWindow(model: string): Promise<number | undefined> {
    if (this.kind === "ollama") return (await this.ollamaLoadedNow())?.get(ollamaName(model));
    if (this.kind === "openai-compatible" && this.local) return (await this.lmStudioNow())?.get(model)?.loaded;
    return undefined;
  }

  /**
   * Ollama only: whether a model takes images, from `POST /api/show` (`capabilities` lists "vision").
   * Called when the user lists table reader models (8.1 "Scanned tables"), never at start.
   */
  async visionOf(model: string): Promise<boolean | undefined> {
    if (this.kind !== "ollama") return undefined;
    const res = await this.fetch(`${this.root}/api/show`, { method: "POST", headers: this.headers(), body: JSON.stringify({ model }), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { capabilities?: unknown };
    return Array.isArray(body.capabilities) ? body.capabilities.includes("vision") : undefined;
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

  /** The schema fields of a request, only for a model that takes them (listed so, else the kind's default). */
  private schemaFields(req: ChatRequest): Record<string, unknown> {
    const rs = req.responseSchema;
    if (!rs) return {};
    const known = this.schemaCaps.get(req.model);
    if (!(known ?? (this.kind === "openai" || this.kind === "azure" || this.kind === "ollama"))) return {};
    return {
      response_format: { type: "json_schema", json_schema: { name: rs.name ?? "answer", strict: true, schema: rs.schema } },
      // Ollama's own field name; its /v1 endpoint takes response_format and ignores this.
      ...(this.kind === "ollama" ? { format: rs.schema } : {}),
    };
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
          messages: toOpenAIMessages(req.messages, { files: this.kind === "openai" }),
          stream: true,
          stream_options: { include_usage: true },
          ...this.schemaFields(req),
          ...(req.maxOutputTokens ? (this.kind === "azure" ? { max_completion_tokens: req.maxOutputTokens } : { max_tokens: req.maxOutputTokens }) : {}),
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
      const retryable = res.status === 429 || res.status >= 500;
      yield withRetryAfter(errorEvent(`http_${res.status}`, text.slice(0, 500) || res.statusText, retryable), retryable ? retryAfterMs(res.headers) : undefined);
      return;
    }

    yield { type: "start" };
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let finish: StreamEvent | undefined;
    let done = false;
    try {
      for await (const data of parseSse(res.body, req.signal)) {
        if (data === "[DONE]") {
          done = true;
          break;
        }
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
    if (this.kind === "azure" && !finish) {
      if (req.signal?.aborted) yield { type: "finish", reason: "error" };
      else yield errorEvent("incomplete_stream", "The Azure stream ended before the model finished.", true);
      return;
    }
    // Neither a finish_reason nor [DONE]: the connection dropped and the answer is not whole.
    // (Some local servers send [DONE] without a finish_reason; that is a finished answer.)
    if (!finish && !done) {
      if (req.signal?.aborted) yield { type: "finish", reason: "error" };
      else yield errorEvent("stream_truncated", "The stream ended before the model finished.", true);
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
