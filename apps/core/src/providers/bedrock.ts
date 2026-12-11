import type { BedrockClient, FoundationModelSummary } from "@aws-sdk/client-bedrock";
import type { BedrockRuntimeClient, ContentBlock, ConverseStreamCommandInput, ConverseStreamCommandOutput, Message, Tool, ToolResultContentBlock } from "@aws-sdk/client-bedrock-runtime";
import { NO_CAPS, type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { DEFAULT_CLOUD_MAX_OUTPUT, errorEvent, isAbort, nextOutputLimit, retryAfterMs, withRetryAfter } from "./errors.js";
import { nodeNetwork } from "../net/proxy.js";

interface Options {
  region: string;
  credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
  endpoint?: string;
  runtimeEndpoint?: string;
}

/**
 * The AWS SDK is about 1 MB of code that only Bedrock users need: it is loaded on the first request, not
 * at start (Core cold start, roadmap O04). Loaded once; a failed load is tried again next time.
 */
let sdk: Promise<{ bedrock: typeof import("@aws-sdk/client-bedrock"); runtime: typeof import("@aws-sdk/client-bedrock-runtime"); handler: typeof import("@smithy/node-http-handler") }> | undefined;
/** True once the SDK has been loaded (tests: a Core that never uses Bedrock never loads it). */
export const bedrockSdkLoaded = () => sdk !== undefined;
function loadSdk() {
  sdk ??= Promise.all([import("@aws-sdk/client-bedrock"), import("@aws-sdk/client-bedrock-runtime"), import("@smithy/node-http-handler")])
    .then(([bedrock, runtime, handler]) => ({ bedrock, runtime, handler }), (err) => { sdk = undefined; throw err; });
  return sdk;
}

const text = (parts: ChatRequest["messages"][number]["parts"]) => parts.map((part) => part.type === "text" ? part.text : "").join("");

/** Our messages as Converse messages and system blocks. */
export function requestMessages(req: ChatRequest) {
  const messages: Message[] = [];
  const system: { text: string }[] = [];
  for (const message of req.messages) {
    if (message.role === "system") {
      const value = text(message.parts);
      if (value) system.push({ text: value });
      continue;
    }
    const role = message.role === "assistant" ? "assistant" : "user";
    const content: ContentBlock[] = [];
    for (const part of message.parts) {
      switch (part.type) {
        case "text":
          if (part.text) content.push({ text: part.text });
          break;
        case "document":
          if (part.fallbackText) content.push({ text: part.fallbackText });
          break;
        case "image": {
          const format = part.mediaType.split("/")[1];
          if (format === "jpeg" || format === "png" || format === "gif" || format === "webp") {
            content.push({ image: { format, source: { bytes: Buffer.from(part.data, "base64") } } });
          }
          break;
        }
        case "tool_call":
          content.push({ toolUse: { toolUseId: part.id, name: part.name, input: (part.args ?? {}) as never } });
          break;
        case "tool_result": {
          // Images a tool returned (export_image) go in the result, after its text.
          const value = text(part.content);
          const images = part.content.flatMap((c): ToolResultContentBlock[] => {
            if (c.type !== "image") return [];
            const format = c.mediaType.split("/")[1];
            return format === "jpeg" || format === "png" || format === "gif" || format === "webp" ? [{ image: { format, source: { bytes: Buffer.from(c.data, "base64") } } }] : [];
          });
          const blocks: ToolResultContentBlock[] = images.length ? [...(value ? [{ text: value }] : []), ...images] : [{ text: value }];
          content.push({ toolResult: { toolUseId: part.callId, status: part.isError ? "error" : "success", content: blocks } });
          break;
        }
      }
    }
    if (!content.length) continue;
    const previous = messages.at(-1);
    if (previous?.role === role) previous.content?.push(...content);
    else messages.push({ role, content });
  }
  return { messages, system };
}

function modelInfo(id: string, displayName: string, model: FoundationModelSummary): ModelInfo {
  const vision = model.inputModalities?.includes("IMAGE") ?? false;
  return {
    id, displayName, source: "api",
    caps: { ...NO_CAPS, streaming: true, tools: true, parallelTools: true, vision },
    inputModalities: vision ? ["text", "image"] : ["text"],
  };
}

/** Claude on Bedrock, using the signed control plane and the native Converse stream. */
export class BedrockAdapter implements ProviderAdapter {
  readonly kind = "bedrock";
  private made?: { generation: number; control: BedrockClient; runtime: BedrockRuntimeClient };
  /** Output limits the API named per model, and models that refused cache points (learned at run time). */
  private readonly outputLimits = new Map<string, number>();
  private readonly noCache = new Set<string>();

  constructor(private readonly options: Options) {}

  /**
   * The AWS SDK uses node:https, not fetch, so Settings → Network reaches it through agents: with a
   * proxy or an extra root certificate in force the clients use HTTP/1.1 with the Core's tunnel
   * agents; otherwise the SDK's own handler. New clients when the settings change.
   */
  private async clients(): Promise<{ control: BedrockClient; runtime: BedrockRuntimeClient }> {
    const lib = await loadSdk();
    const net = nodeNetwork();
    const generation = net?.generation ?? 0;
    if (this.made?.generation === generation) return this.made;
    const { options } = this;
    const requestHandler = net?.customized() ? new lib.handler.NodeHttpHandler({ httpAgent: net.agents.httpAgent, httpsAgent: net.agents.httpsAgent }) : undefined;
    const config = { region: options.region, credentials: options.credentials, maxAttempts: 1, ...(requestHandler ? { requestHandler } : {}) };
    this.made = {
      generation,
      control: new lib.bedrock.BedrockClient({ ...config, ...(options.endpoint ? { endpoint: options.endpoint } : {}) }),
      runtime: new lib.runtime.BedrockRuntimeClient({ ...config, ...(options.runtimeEndpoint ? { endpoint: options.runtimeEndpoint } : {}) }),
    };
    return this.made;
  }

  async listModels(): Promise<ModelInfo[]> {
    const abortSignal = AbortSignal.timeout(15_000);
    const lib = await loadSdk();
    const { control } = await this.clients();
    const { modelSummaries } = await control.send(new lib.bedrock.ListFoundationModelsCommand({ byProvider: "Anthropic" }), { abortSignal });
    const byId = new Map<string, FoundationModelSummary>();
    const models = new Map<string, ModelInfo>();
    for (const m of modelSummaries ?? []) {
      if (!m.modelId || !m.responseStreamingSupported || !m.outputModalities?.includes("TEXT")) continue;
      byId.set(m.modelId, m);
      if (m.inferenceTypesSupported?.includes("ON_DEMAND")) models.set(m.modelId, modelInfo(m.modelId, m.modelName ?? m.modelId, m));
    }
    try {
      for await (const page of lib.bedrock.paginateListInferenceProfiles({ client: control, stopOnSameToken: true }, {}, { abortSignal })) {
        for (const profile of page.inferenceProfileSummaries ?? []) {
          const id = profile.inferenceProfileId;
          const model = profile.models?.map(({ modelArn }) => byId.get(modelArn?.split("/").at(-1) ?? "")).find((m) => m !== undefined);
          if (id && model && profile.status === "ACTIVE") models.set(id, modelInfo(id, profile.inferenceProfileName ?? id, model));
        }
      }
    } catch (err) {
      // Foundational models can still be used when IAM does not grant profile listing.
      if ((err as Error).name !== "AccessDeniedException" || !models.size) throw err;
    }
    return [...models.values()];
  }

  async healthCheck(): Promise<HealthResult> {
    const t0 = Date.now();
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} models available`, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /** The ConverseStream input: messages, the output limit and, unless the model refused them, cache points. */
  converseInput(req: ChatRequest, maxTokens: number): ConverseStreamCommandInput {
    const { system, messages } = requestMessages(req);
    const cache = !this.noCache.has(req.model);
    const point = { cachePoint: { type: "default" as const } };
    const tools: Tool[] = (req.tools ?? []).map((tool) => ({ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.inputSchema as never } } }));
    // Prompt caching (Converse cache points): after the tools, after the system prompt and after the
    // history, so a tool loop reads everything before its newest step from the cache. Prefixes under
    // the model's minimum are not cached; models without caching refuse them (then sent without).
    const last = messages.at(-1);
    if (cache && last?.content?.length) last.content = [...last.content, point];
    return {
      modelId: req.model, messages,
      ...(system.length ? { system: cache ? [...system, point] : system } : {}),
      inferenceConfig: { maxTokens },
      ...(tools.length && req.toolChoice !== "none" ? { toolConfig: { toolChoice: { auto: {} }, tools: cache ? [...tools, point] : tools } } : {}),
    };
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    try {
      /** This request only: the room left in the window when input + maxTokens did not fit. */
      const lib = await loadSdk();
      let room: number | undefined;
      let result: ConverseStreamCommandOutput | undefined;
      for (let attempt = 0; !result; attempt++) {
        // The model list names no output limits: a provider default, lowered per model by what the API says.
        const maxTokens = req.maxOutputTokens ?? room ?? this.outputLimits.get(req.model) ?? DEFAULT_CLOUD_MAX_OUTPUT;
        try {
          result = await (await this.clients()).runtime.send(new lib.runtime.ConverseStreamCommand(this.converseInput(req, maxTokens)), req.signal ? { abortSignal: req.signal } : {});
        } catch (err) {
          const e = err as Error;
          // Nothing has streamed yet, so a 400 that names what to change can go again.
          if (attempt >= 3 || e.name !== "ValidationException" || req.signal?.aborted) throw err;
          const next = req.maxOutputTokens === undefined ? nextOutputLimit(e.message, maxTokens, req.model, this.outputLimits) : undefined;
          if (next) room = next.learned ? undefined : next.maxTokens;
          else if (!this.noCache.has(req.model) && /cach/i.test(e.message)) this.noCache.add(req.model);
          else throw err;
        }
      }
      const tools = new Map<number, { id: string; json: string }>();
      let finish: "stop" | "tool_calls" | "length" | "content_filter" | undefined;
      for await (const event of result.stream ?? []) {
        req.signal?.throwIfAborted();
        if (event.messageStart) {
          const responseId = result.$metadata.requestId;
          yield { type: "start", ...(responseId ? { responseId } : {}) };
        } else if (event.contentBlockStart?.start?.toolUse) {
          const { toolUseId, name } = event.contentBlockStart.start.toolUse;
          const index = event.contentBlockStart.contentBlockIndex;
          if (toolUseId && name && index !== undefined) {
            tools.set(index, { id: toolUseId, json: "" });
            yield { type: "tool_call_start", id: toolUseId, name };
          }
        } else if (event.contentBlockDelta) {
          const { contentBlockIndex, delta } = event.contentBlockDelta;
          if (delta?.text) yield { type: "text_delta", text: delta.text };
          const pending = tools.get(contentBlockIndex ?? -1);
          const args = delta?.toolUse?.input;
          if (pending && args) {
            pending.json += args;
            yield { type: "tool_call_delta", id: pending.id, argsJsonDelta: args };
          }
        } else if (event.contentBlockStop) {
          const index = event.contentBlockStop.contentBlockIndex ?? -1;
          const pending = tools.get(index);
          if (pending) {
            let args: unknown;
            try { args = JSON.parse(pending.json || "{}"); }
            catch { yield errorEvent("invalid_tool_json", "Bedrock returned invalid tool arguments.", false); return; }
            tools.delete(index);
            yield { type: "tool_call_end", id: pending.id, args };
          }
        } else if (event.messageStop) {
          const reason = event.messageStop.stopReason;
          finish = reason === "tool_use" ? "tool_calls" : reason === "max_tokens" || reason === "model_context_window_exceeded" ? "length"
            : reason === "guardrail_intervened" || reason === "content_filtered" ? "content_filter" : "stop";
        } else if (event.metadata?.usage) {
          // inputTokens leaves out cache reads and writes: like every adapter, report the whole prompt.
          const { inputTokens, outputTokens, cacheReadInputTokens, cacheWriteInputTokens } = event.metadata.usage;
          const whole = (inputTokens ?? 0) + (cacheReadInputTokens ?? 0) + (cacheWriteInputTokens ?? 0);
          yield { type: "usage", inputTokens: whole, outputTokens: outputTokens ?? 0, ...(cacheReadInputTokens ? { cachedTokens: cacheReadInputTokens } : {}) };
        }
      }
      if (finish) yield { type: "finish", reason: finish };
      else yield errorEvent("incomplete_stream", "The Bedrock stream ended before the model finished.", true);
    } catch (err) {
      if (req.signal?.aborted || isAbort(err)) yield { type: "finish", reason: "error" };
      else {
        const failure = err as Error & { $metadata?: { httpStatusCode?: number }; $retryable?: unknown; $response?: { headers?: Record<string, string | undefined> } };
        const status = failure.$metadata?.httpStatusCode ?? 0;
        const headers = failure.$response?.headers;
        const wait = headers ? retryAfterMs({ get: (name) => headers[name] ?? headers[name.toLowerCase()] ?? null }) : undefined;
        yield withRetryAfter(errorEvent(failure.name || "bedrock", failure.message || "Bedrock request failed.", status === 429 || status >= 500 || !!failure.$retryable), wait);
      }
    }
  }
}
