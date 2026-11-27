/**
 * Tools agents can use. Built-in tools and MCP tools look the same to the
 * Orchestrator. Every call goes through the Permission Engine (section 9.3).
 */
import type { DrawingRef } from "./drawings.js";
import type { KnowledgeToolResult } from "./knowledge.js";
import type { JsonSchema } from "./provider.js";

/**
 * read: never changes anything, runs without asking. write: changes files or models, asks first.
 * network: sends or fetches data over the internet (an APS download), asks first and names the destination.
 */
export type ToolRisk = "read" | "write" | "network";

export interface ToolInfo {
  /** Name the model sees, unique across servers: `<server>__<tool>`. */
  id: string;
  server: string;
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  risk: ToolRisk;
  /** With change sets on (5.8), this write tool only proposes: the change waits in the chat's change set. */
  staged?: boolean;
}

export interface ToolServerInfo {
  id: string;
  label: string;
  kind: "builtin" | "mcp-stdio";
  status: "ready" | "starting" | "error" | "stopped";
  detail?: string;
  toolCount: number;
  /** Host add-ins connected to a built-in bridge server (Revit), with the add-in version from their hello. */
  hosts?: { app: string; version: string; addinVersion?: string }[];
}

/** A run in progress (`runs.active`). */
export interface ActiveRun {
  runId: string;
  conversationId: string;
  agentId: string;
  startedAt: string;
}

export type PermissionDecision = "allow_once" | "allow_conversation" | "deny";

export interface ToolCallPayload {
  callId: string;
  toolId: string;
  server: string;
  name: string;
  args: unknown;
  risk: ToolRisk;
  /** The call goes to the change set instead of the project folder, so it does not ask. */
  staged?: boolean;
}

export interface ToolResultPayload {
  callId: string;
  toolId: string;
  /** Text given back to the model. Long output is cut and marked. */
  text: string;
  isError: boolean;
  durationMs: number;
  /** Places in drawing sets the result points to; the chat shows them as "open sheet" buttons. */
  refs?: DrawingRef[];
  /** knowledge.search: the queries that ran and the numbered passages the answer may cite as [n]. */
  knowledge?: KnowledgeToolResult;
}

export interface PermissionRequestedPayload {
  requestId: string;
  callId: string;
  toolId: string;
  server: string;
  name: string;
  args: unknown;
  risk: ToolRisk;
  /** A delegated agent asks (Hub, 5.4): the request is shown in the parent chat, "via" this agent. */
  via?: { agentId: string; label: string; conversationId: string; runId: string };
}

export interface PermissionResolvedPayload {
  requestId: string;
  callId: string;
  decision: PermissionDecision;
}
