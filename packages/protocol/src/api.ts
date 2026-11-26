/**
 * UI <-> Core WebSocket API (docs/architecture.md section 3.3).
 * Requests are JSON-RPC style: { id, method, params } -> { id, result } | { id, error }.
 * The Core also pushes { type: "event", event } for subscribed conversations.
 */
import { z } from "zod";
import type { BusEvent } from "./events.js";
import type { HealthResult, ModelInfo, ProviderKind } from "./provider.js";

export const RequestSchemas = {
  "core.info": z.object({}),
  "conversation.create": z.object({ title: z.string().min(1).max(200).optional() }),
  "conversation.list": z.object({}),
  "conversation.events": z.object({ conversationId: z.string(), afterSeq: z.number().int().min(0).default(0) }),
  "events.subscribe": z.object({ conversationId: z.string(), afterSeq: z.number().int().min(0).default(0) }),
  "events.unsubscribe": z.object({ conversationId: z.string() }),
  "chat.send": z.object({
    conversationId: z.string(),
    accountId: z.string(),
    model: z.string().min(1),
    text: z.string().min(1).max(200_000),
    reasoning: z.enum(["off", "low", "medium", "high"]).optional(),
  }),
  "run.cancel": z.object({ runId: z.string() }),
  "providers.list": z.object({}),
  "provider.models": z.object({ accountId: z.string() }),
  "provider.health": z.object({ accountId: z.string() }),
} as const;

export type Method = keyof typeof RequestSchemas;
export type Params<M extends Method> = z.input<(typeof RequestSchemas)[M]>;

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderAccount {
  id: string;
  kind: ProviderKind;
  label: string;
  /** Where the key or login comes from, shown in the UI. Never the secret itself. */
  credential: "env" | "keychain" | "none" | "local";
}

export interface Results {
  "core.info": { version: string; dataDir: string };
  "conversation.create": Conversation;
  "conversation.list": Conversation[];
  "conversation.events": BusEvent[];
  "events.subscribe": { ok: true; replayed: number };
  "events.unsubscribe": { ok: true };
  "chat.send": { runId: string; messageId: string };
  "run.cancel": { ok: boolean };
  "providers.list": ProviderAccount[];
  "provider.models": ModelInfo[];
  "provider.health": HealthResult;
}

export interface RpcRequest<M extends Method = Method> {
  id: number;
  method: M;
  params: Params<M>;
}

export interface RpcError {
  code: "bad_request" | "not_found" | "unauthorized" | "internal" | "unknown_method";
  message: string;
}

export type ServerMessage =
  | { id: number; result: unknown }
  | { id: number; error: RpcError }
  | { type: "event"; event: BusEvent }
  | { type: "hello"; version: string };
