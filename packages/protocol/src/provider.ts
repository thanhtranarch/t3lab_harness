/**
 * Unified provider interface (docs/architecture.md section 4.2).
 * Adapters only stream; they never run tools. The Orchestrator runs tools.
 * Model ids always come from the provider at run time, never from source code.
 */

export type JsonSchema = Record<string, unknown>;

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string /* base64 */ }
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

export interface ModelInfo {
  id: string;
  displayName: string;
  contextWindow?: number;
  maxOutput?: number;
  caps: ModelCaps;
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

export type ProviderKind = "anthropic" | "openai" | "gemini" | "openai-compatible" | "ollama" | "mock";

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
