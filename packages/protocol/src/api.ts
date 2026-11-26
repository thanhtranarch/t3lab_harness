/**
 * UI <-> Core WebSocket API (docs/architecture.md section 3.3).
 * Requests are JSON-RPC style: { id, method, params } -> { id, result } | { id, error }.
 * The Core also pushes { type: "event", event } for subscribed conversations.
 */
import { z } from "zod";
import type { BusEvent } from "./events.js";
import type { HealthResult, ModelInfo, ProviderKind } from "./provider.js";
import type { PermissionRequestedPayload, ToolInfo, ToolServerInfo } from "./tools.js";

export const RequestSchemas = {
  "core.info": z.object({}),
  "conversation.create": z.object({ title: z.string().min(1).max(200).optional(), projectId: z.string().optional() }),
  "conversation.list": z.object({ projectId: z.string().optional() }),
  "project.list": z.object({}),
  "project.create": z.object({ name: z.string().min(1).max(120), instructions: z.string().max(20_000).optional(), rootFolder: z.string().max(1000).optional() }),
  "project.update": z.object({ id: z.string(), name: z.string().min(1).max(120).optional(), instructions: z.string().max(20_000).optional(), rootFolder: z.string().max(1000).nullable().optional() }),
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
  "permission.respond": z.object({ requestId: z.string(), decision: z.enum(["allow_once", "allow_conversation", "deny"]) }),
  "tools.list": z.object({}),
  /** Runs one tool outside a model turn, for the `t3` CLI. Write tools still ask the user. */
  "tools.call": z.object({
    toolId: z.string().min(1),
    args: z.unknown().default({}),
    projectId: z.string().optional(),
    conversationId: z.string().optional(),
    /** Who is calling, shown in the UI, e.g. "claude-code". */
    client: z.string().max(60).optional(),
  }),
  /** Pushes permission events of every conversation to this client, so approvals show wherever the user is. */
  "approvals.subscribe": z.object({}),
  "tools.servers": z.object({}),
  "providers.list": z.object({}),
  "provider.models": z.object({ accountId: z.string() }),
  "provider.health": z.object({ accountId: z.string() }),
} as const;

export type Method = keyof typeof RequestSchemas;
export type Params<M extends Method> = z.input<(typeof RequestSchemas)[M]>;

export interface Project {
  id: string;
  name: string;
  /** Always sent to the model as the system prompt for this project's chats. */
  instructions: string;
  /** Folder the built-in Files tool may read. */
  rootFolder: string | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  projectId: string | null;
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
  "core.info": { version: string; dataDir: string; mcpConfigPath: string; mcpConfigError?: string; cli: { enabled: boolean; discoveryFile?: string } };
  "conversation.create": Conversation;
  "conversation.list": Conversation[];
  "project.list": Project[];
  "project.create": Project;
  "project.update": Project;
  "conversation.events": BusEvent[];
  "events.subscribe": { ok: true; replayed: number };
  "events.unsubscribe": { ok: true };
  "chat.send": { runId: string; messageId: string };
  "run.cancel": { ok: boolean };
  "permission.respond": { ok: boolean };
  "tools.list": ToolInfo[];
  "tools.call": { text: string; isError: boolean; durationMs: number; conversationId: string };
  "approvals.subscribe": { pending: BusEvent<PermissionRequestedPayload>[] };
  "tools.servers": ToolServerInfo[];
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
  code: "bad_request" | "not_found" | "unauthorized" | "forbidden" | "internal" | "unknown_method";
  message: string;
}

export type ServerMessage =
  | { id: number; result: unknown }
  | { id: number; error: RpcError }
  | { type: "event"; event: BusEvent }
  /** Permission events of any conversation, after approvals.subscribe. Separate from "event" so per-chat replay is not affected. */
  | { type: "approval"; event: BusEvent }
  | { type: "hello"; version: string };
