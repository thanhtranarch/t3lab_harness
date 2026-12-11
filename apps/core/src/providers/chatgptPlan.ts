/**
 * The ChatGPT plan as a model provider (T50): Responses API requests sent with the plan's OAuth
 * token (chatgptAuth.ts). Docs (developers.openai.com/siwc/token-sharing-open-source,
 * models-and-inference and preview-limitations, read 2026-12-08):
 * - base `https://api.openai.com/v1`, `GET /models` and `POST /responses`, `Authorization: Bearer`;
 * - every request `store: false` and `stream: true`; no `previous_response_id` (the history goes in
 *   `input`); `instructions` instead of system items; no `temperature`, `top_p`, `truncation`,
 *   `metadata`, `user`, `background` or `conversation`; no hosted tools (we send function tools only);
 * - success only after `response.completed`; `response.incomplete`, `response.failed`, `error`
 *   and a cut stream are failures; usage limits arrive as `subscription_sharing_usage_*` codes.
 * The streaming event names are the public Responses API's. The model list comes from the account
 * at run time; no model id is written here.
 */
import {
  CHATGPT_API_BASE,
  CHATGPT_PLAN_KIND,
  CHATGPT_USAGE_CODES,
  NO_CAPS,
  parseChatgptModels,
  withProviderDefaults,
  type ChatMessage,
  type ChatRequest,
  type HealthResult,
  type ModelInfo,
  type ProviderAdapter,
  type StreamEvent,
} from "@t3lab/protocol";
import { TOOL_IMAGES_NOTE } from "./openaiCompatible.js";
import { errorEvent, isAbort, retryAfterMs, withRetryAfter } from "./errors.js";
import { parseSse } from "./sse.js";

/** What the adapter needs from the sign-in. ChatgptAuth implements it. */
export interface ChatgptTokens {
  accessToken(): Promise<string>;
  expire(): void;
  setUsageLimited(on: boolean): void;
  signedOutByServer(reason: string): void;
}

export interface ChatgptPlanOptions {
  tokens: ChatgptTokens;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

type InputItem =
  | { role: "user" | "assistant" | "developer"; content: { type: string; [k: string]: unknown }[] }
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string };

/**
 * Our messages as Responses input. System text goes to `instructions` (docs: system items are
 * rejected). Reasoning parts are not sent back: with `store: false` they could not be referenced.
 */
export function toResponsesInput(messages: ChatMessage[]): { instructions?: string; input: InputItem[] } {
  const system: string[] = [];
  const input: InputItem[] = [];
  // A function_call_output is text: images the tools returned follow the outputs as one user item.
  let toolImages: { type: string; [k: string]: unknown }[] = [];
  const flushImages = () => {
    if (toolImages.length) input.push({ role: "user", content: [{ type: "input_text", text: TOOL_IMAGES_NOTE }, ...toolImages] });
    toolImages = [];
  };
  for (const m of messages) {
    if (m.role !== "tool") flushImages();
    if (m.role === "system") {
      const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
      if (text) system.push(text);
    } else if (m.role === "user") {
      const content = m.parts.flatMap((p): { type: string; [k: string]: unknown }[] =>
        p.type === "text" ? [{ type: "input_text", text: p.text }]
        : p.type === "image" ? [{ type: "input_image", image_url: `data:${p.mediaType};base64,${p.data}` }]
        : p.type === "document" ? (p.data ? [{ type: "input_file", filename: p.name, file_data: `data:application/pdf;base64,${p.data}` }] : [{ type: "input_text", text: p.fallbackText }])
        : []);
      if (content.length) input.push({ role: "user", content });
    } else if (m.role === "assistant") {
      const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
      if (text) input.push({ role: "assistant", content: [{ type: "output_text", text }] });
      for (const p of m.parts) if (p.type === "tool_call") input.push({ type: "function_call", call_id: p.id, name: p.name, arguments: JSON.stringify(p.args ?? {}) });
    } else {
      for (const p of m.parts) {
        if (p.type !== "tool_result") continue;
        input.push({ type: "function_call_output", call_id: p.callId, output: p.content.map((c) => (c.type === "text" ? c.text : "")).join("") });
        for (const c of p.content) if (c.type === "image") toolImages.push({ type: "input_image", image_url: `data:${c.mediaType};base64,${c.data}` });
      }
    }
  }
  flushImages();
  return { ...(system.length ? { instructions: system.join("\n\n") } : {}), input };
}

/** The request body. Only fields the plan flow allows. */
export function responsesBody(req: ChatRequest): Record<string, unknown> {
  const { instructions, input } = toResponsesInput(req.messages);
  return {
    model: req.model,
    ...(instructions ? { instructions } : {}),
    input,
    store: false,
    stream: true,
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema, strict: false })), tool_choice: req.toolChoice ?? "auto" } : {}),
    ...(req.maxOutputTokens ? { max_output_tokens: req.maxOutputTokens } : {}),
    ...(req.reasoning && req.reasoning !== "off" ? { reasoning: { effort: req.reasoning } } : {}),
  };
}

const isUsageCode = (code: unknown): boolean => typeof code === "string" && (CHATGPT_USAGE_CODES as readonly string[]).includes(code);

/** The code and message of an error body: OpenAI's `{ error: { code, message } }`, or `{ detail }` (docs: direct-route 401s). */
function errorOf(body: unknown): { code?: string; message?: string } {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const e = b.error && typeof b.error === "object" ? (b.error as Record<string, unknown>) : undefined;
  return {
    ...(typeof e?.code === "string" ? { code: e.code } : typeof b.code === "string" ? { code: b.code } : {}),
    ...(typeof e?.message === "string" ? { message: e.message } : typeof b.detail === "string" ? { message: b.detail } : typeof b.message === "string" ? { message: b.message } : {}),
  };
}

const USAGE_MESSAGE = "Your ChatGPT plan's usage limit for this app was reached. Open Manage usage in ChatGPT settings; T3Lab does not retry.";

export class ChatgptPlanAdapter implements ProviderAdapter {
  readonly kind = CHATGPT_PLAN_KIND;
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly o: ChatgptPlanOptions) {
    this.base = (o.baseUrl ?? CHATGPT_API_BASE).replace(/\/+$/, "");
    this.doFetch = o.fetchImpl ?? ((...a) => fetch(...a));
  }

  /** A request with the plan's token; on a 401 the token is refreshed once and the request sent again. */
  private async send(path: string, init: RequestInit): Promise<Response> {
    const go = async () => this.doFetch(`${this.base}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await this.o.tokens.accessToken()}` } });
    let res = await go();
    if (res.status === 401) {
      const body = await res.clone().json().catch(() => ({}));
      if (errorOf(body).code === "subscription_sharing_invalid_user") {
        this.o.tokens.signedOutByServer("OpenAI could not validate your ChatGPT plan for this app. Sign in again.");
        return res;
      }
      this.o.tokens.expire();
      res = await go();
    }
    return res;
  }

  /** Docs: the same token as inference, refreshed when the account changes. Never a fixed list. */
  async listModels(): Promise<ModelInfo[]> {
    const res = await this.send("/models", { method: "GET", headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`The ChatGPT plan's model list was refused (HTTP ${res.status}): ${errorOf(await res.json().catch(() => ({}))).message ?? ""}`.trim());
    return parseChatgptModels(await res.json()).map((m) =>
      withProviderDefaults(CHATGPT_PLAN_KIND, {
        id: m.slug,
        displayName: m.displayName,
        ...(m.contextWindow ? { contextWindow: m.contextWindow, windowFrom: "api" as const } : {}),
        // [VERIFY] Function tools are not in the docs' unsupported list; image input only when the list says so.
        caps: { ...NO_CAPS, tools: true, vision: m.vision ?? false },
        ...(m.vision ? { inputModalities: ["text", "image"] as ("text" | "image")[] } : {}),
        source: "api",
      }),
    );
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const n = (await this.listModels()).length;
      return { ok: true, detail: `${n} models`, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    let res: Response;
    try {
      res = await this.send("/responses", { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(responsesBody(req)), ...(req.signal ? { signal: req.signal } : {}) });
    } catch (err) {
      if (isAbort(err)) return yield { type: "finish", reason: "stop" };
      const code = (err as { code?: unknown }).code;
      yield errorEvent(code === "unauthorized" || code === "forbidden" || code === "bad_request" ? "plan_unavailable" : "network", err instanceof Error ? err.message : String(err), false);
      return;
    }
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      const e = errorOf(body);
      if (res.status === 429 && isUsageCode(e.code)) {
        this.o.tokens.setUsageLimited(true);
        return yield errorEvent("usage_limit", USAGE_MESSAGE, false);
      }
      const retryable = res.status === 429 || res.status >= 500;
      return yield withRetryAfter(errorEvent(res.status === 401 ? "unauthorized" : res.status === 400 ? "invalid_request" : `http_${res.status}`, `ChatGPT plan request failed (HTTP ${res.status})${e.message ? `: ${e.message}` : ""}`, retryable), retryAfterMs(res.headers));
    }
    yield* this.readStream(res.body, req.signal);
  }

  private async *readStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    /** Function calls by output item id: the call id and name, and whether they were started. */
    const calls = new Map<string, { callId: string; name: string; args: string }>();
    let sawCall = false;
    let completed = false;
    try {
      for await (const data of parseSse(body, signal)) {
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = ev.type;
        if (type === "response.created") {
          const r = ev.response as { id?: string } | undefined;
          yield { type: "start", ...(r?.id ? { responseId: r.id } : {}) };
        } else if (type === "response.output_text.delta" && typeof ev.delta === "string") {
          yield { type: "text_delta", text: ev.delta };
        } else if ((type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") && typeof ev.delta === "string") {
          yield { type: "reasoning_delta", text: ev.delta };
        } else if (type === "response.output_item.added") {
          const item = ev.item as { type?: string; id?: string; call_id?: string; name?: string } | undefined;
          if (item?.type === "function_call" && item.id && item.call_id && item.name) {
            calls.set(item.id, { callId: item.call_id, name: item.name, args: "" });
            sawCall = true;
            yield { type: "tool_call_start", id: item.call_id, name: item.name };
          }
        } else if (type === "response.function_call_arguments.delta" && typeof ev.delta === "string") {
          const c = calls.get(String(ev.item_id));
          if (c) {
            c.args += ev.delta;
            yield { type: "tool_call_delta", id: c.callId, argsJsonDelta: ev.delta };
          }
        } else if (type === "response.output_item.done") {
          const item = ev.item as { type?: string; id?: string; arguments?: string } | undefined;
          const c = item?.id ? calls.get(item.id) : undefined;
          if (item?.type === "function_call" && c) {
            const raw = typeof item.arguments === "string" ? item.arguments : c.args;
            let args: unknown = {};
            try {
              args = raw ? JSON.parse(raw) : {};
            } catch {
              yield errorEvent("invalid_tool_args", `The model sent arguments for ${c.name} that are not JSON.`, false);
              return;
            }
            yield { type: "tool_call_end", id: c.callId, args };
          }
        } else if (type === "response.completed") {
          const r = ev.response as { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } } | undefined;
          const u = r?.usage;
          if (u) yield { type: "usage", inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, ...(u.input_tokens_details?.cached_tokens ? { cachedTokens: u.input_tokens_details.cached_tokens } : {}) };
          this.o.tokens.setUsageLimited(false);
          completed = true;
          yield { type: "finish", reason: sawCall ? "tool_calls" : "stop" };
          return;
        } else if (type === "response.incomplete") {
          const why = (ev.response as { incomplete_details?: { reason?: string } } | undefined)?.incomplete_details?.reason;
          completed = true;
          yield { type: "finish", reason: why === "content_filter" ? "content_filter" : "length" };
          return;
        } else if (type === "response.failed" || type === "error") {
          const e = type === "error" ? errorOf({ error: ev }) : errorOf((ev.response as Record<string, unknown> | undefined) ?? {});
          if (isUsageCode(e.code)) {
            this.o.tokens.setUsageLimited(true);
            yield errorEvent("usage_limit", USAGE_MESSAGE, false);
          } else {
            yield errorEvent(e.code ?? "provider_error", e.message ?? "The ChatGPT plan request failed.", false);
          }
          return;
        }
      }
    } catch (err) {
      if (isAbort(err) || signal?.aborted) return yield { type: "finish", reason: "stop" };
      yield errorEvent("network", err instanceof Error ? err.message : String(err), true);
      return;
    }
    if (signal?.aborted) return yield { type: "finish", reason: "stop" };
    // Docs: treat inference as successful only after response.completed.
    if (!completed) yield errorEvent("stream_cut", "The ChatGPT plan's answer stopped before it was complete.", true);
  }
}
