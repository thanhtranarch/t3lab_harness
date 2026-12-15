/**
 * Unified provider interface (docs/architecture.md section 4.2).
 * Adapters only stream; they never run tools. The Orchestrator runs tools.
 * Model ids always come from the provider at run time, never from source code.
 */

export type JsonSchema = Record<string, unknown>;

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string /* base64 */ }
  /**
   * A PDF sent natively (Anthropic document block, Gemini inline_data, OpenAI file input).
   * `data` is filled by the context engine from the blob store only for a model that takes
   * PDFs; an adapter that gets it empty, or cannot send documents, sends `fallbackText`.
   */
  | { type: "document"; mediaType: "application/pdf"; data: string /* base64, may be empty */; name: string; pages?: number; blob?: string; fallbackText: string; /** Estimated tokens of the native PDF. */ tokens?: number }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; callId: string; content: ContentPart[]; isError?: boolean }
  /** `opaque` keeps provider data that must be sent back unchanged (for example thinking blocks). */
  | { type: "reasoning"; text: string; opaque?: unknown };

export type Role = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: Role;
  parts: ContentPart[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface ModelCaps {
  streaming: boolean;
  tools: boolean;
  parallelTools: boolean;
  vision: boolean;
  pdfInput: boolean;
  reasoning: boolean;
  jsonSchemaOutput: boolean;
  promptCaching: boolean;
}

/** What a model reads besides text, when the provider says (see limits.ts for the sources). */
export type InputModality = "text" | "image" | "pdf" | "audio" | "video";

export interface ModelInfo {
  id: string;
  displayName: string;
  /** Input tokens the model takes, from the provider's model list. */
  contextWindow?: number;
  maxOutput?: number;
  caps: ModelCaps;
  /** Input modalities as the provider reported them (OpenRouter, llama.cpp `architecture.input_modalities`). */
  inputModalities?: InputModality[];
  /** Images in one request (the provider's documented limit when the API does not report it). */
  maxImages?: number;
  /** Native PDF input limits for this model (pages and bytes per request). */
  pdfLimits?: { maxPages: number; maxBytes: number };
  /**
   * Where `contextWindow` came from: the API, the model's training length (llama.cpp `n_ctx_train`),
   * or the context a local server has the model loaded with right now (Ollama `GET /api/ps`
   * `context_length`, LM Studio `loaded_instances[].config.context_length`).
   */
  windowFrom?: "api" | "train" | "loaded";
  /** Longest context the model was trained for, when the server reports it besides the window in use (Ollama `model_info`). */
  trainWindow?: number;
  /**
   * Where `caps.tools` and `caps.vision` came from: "server" when the server listed them for this
   * model (Ollama `capabilities`, LM Studio `trained_for_tool_use` and `vision`), "default" when they
   * are the adapter's guess. Undefined for providers whose caps always come from their own API.
   */
  capsFrom?: "server" | "default";
  source: "api" | "probe" | "user";
}

export type ReasoningLevel = "off" | "low" | "medium" | "high";

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  toolChoice?: "auto" | "none";
  maxOutputTokens?: number;
  reasoning?: ReasoningLevel;
  /**
   * Constrained output (LM07): the JSON schema the answer must follow. An adapter sends it only to
   * a model whose `caps.jsonSchemaOutput` is true (`response_format` json_schema, Ollama `format`);
   * other adapters ignore it, so the caller still parses and validates the answer.
   */
  responseSchema?: { name?: string; schema: JsonSchema };
  signal?: AbortSignal;
}

export type FinishReason = "stop" | "tool_calls" | "length" | "content_filter" | "error";

export type StreamEvent =
  | { type: "start"; responseId?: string }
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  /** A finished reasoning block, with provider data to send back on the next turn. */
  | { type: "reasoning_block"; text: string; opaque?: unknown }
  | { type: "tool_call_start"; id: string; name: string }
  | { type: "tool_call_delta"; id: string; argsJsonDelta: string }
  | { type: "tool_call_end"; id: string; args: unknown }
  | { type: "usage"; inputTokens: number; outputTokens: number; cachedTokens?: number }
  | { type: "finish"; reason: FinishReason }
  | { type: "error"; code: string; message: string; retryable: boolean };

export type ProviderKind = "anthropic" | "openai" | "gemini" | "openai-compatible" | "ollama" | "mock" | "bedrock" | "vertex" | "azure" | "chatgpt-plan";

export interface HealthResult {
  ok: boolean;
  detail?: string;
  latencyMs?: number;
}

export interface ProviderAdapter {
  readonly kind: ProviderKind;
  listModels(): Promise<ModelInfo[]>;
  chat(req: ChatRequest): AsyncIterable<StreamEvent>;
  healthCheck(): Promise<HealthResult>;
  /** One vector per text, in the same order. Only for providers with an embeddings endpoint. */
  embed?(model: string, texts: string[], signal?: AbortSignal): Promise<number[][]>;
  /** Models that can embed, when the provider says which (Gemini). Otherwise use listModels. */
  listEmbeddingModels?(): Promise<ModelInfo[]>;
  /** Relevance 0..1 of each document to the query, in input order. Only for servers with a `/rerank` endpoint. */
  rerank?(model: string, query: string, documents: string[], signal?: AbortSignal): Promise<number[]>;
  /**
   * Context the model is loaded with right now on a local server (Ollama, LM Studio); undefined
   * when it is not loaded or the server does not say. Called before a run, so it must be quick.
   */
  loadedWindow?(model: string, signal?: AbortSignal): Promise<number | undefined>;
}

export const NO_CAPS: ModelCaps = {
  streaming: true,
  tools: false,
  parallelTools: false,
  vision: false,
  pdfInput: false,
  reasoning: false,
  jsonSchemaOutput: false,
  promptCaching: false,
};
