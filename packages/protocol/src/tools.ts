/**
 * Tools agents can use. Built-in tools and MCP tools look the same to the
 * Orchestrator. Every call goes through the Permission Engine (section 9.3).
 */
import type { HostVerify } from "./changesets.js";
import type { ScriptReport } from "./codeMode.js";
import type { DrawingRef, ImageAttachment } from "./drawings.js";
import type { KnowledgeToolResult } from "./knowledge.js";
import type { JsonSchema } from "./provider.js";

/**
 * Risk classes of 9.3. Every tool declares one.
 * - read: never changes anything (get elements, read PDF, search knowledge). Runs without asking.
 * - write: changes files or models (set parameter, write a file in the project). Asks.
 * - destructive: deletes or overwrites (delete elements, overwrite / delete files). Asks every time.
 * - execute: runs a command, a script or another agent. Asks every time.
 * - network: fetches a URL or uploads to the cloud. Asks, and shows the destination.
 */
export type ToolRisk = "read" | "write" | "destructive" | "execute" | "network";

export const TOOL_RISKS: readonly ToolRisk[] = ["read", "write", "destructive", "execute", "network"];

export const RISK_LABEL: Record<ToolRisk, string> = {
  read: "Read",
  write: "Write",
  destructive: "Destructive",
  execute: "Execute",
  network: "Network",
};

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
  /**
   * A staged tool of a T3Lab host (Revit, AutoCAD, SketchUp, Tekla, Archicad, over its wire or MCP):
   * it previews through the host's review before apply (a dry run staged as a change set; Apply is one Undo step).
   */
  hostReview?: boolean;
  /**
   * Only a website's call (web connector, mode Ask) is staged: it goes to the chat's change set as
   * an item the user applies or discards (`issues.add`). Every other caller runs the tool as before.
   */
  webStaged?: boolean;
  /**
   * The tool asks the user itself or only proposes (Hub tools: a delegate's own calls are checked,
   * a handoff asks, a memory is only proposed). The Permission Engine does not ask; deny rules still apply.
   */
  selfApproval?: boolean;
  /**
   * A network tool the CLI token may call, but only after the user approves the call in the app
   * (never allowed by a stored rule for the CLI): tables.verify.
   */
  cliAsk?: boolean;
  /**
   * Revit / AutoCAD add-in tools: "document" changes the open document (one Undo step each);
   * "file" works on files (open, new, save, close, rename, import, attach an xref, export, publish,
   * load a family, manage the document, reload the add-in) and always asks (9.3).
   */
  hostScope?: "document" | "file";
  /** An MCP tool whose server gave no annotations: class write by default, and it always asks. */
  unannotated?: boolean;
  /** A tool of an MCP server the user marked untrusted (it always asks). */
  untrusted?: boolean;
  /**
   * The tool writes files: the arguments (dotted names) that hold their paths, relative to the
   * project folder. The Core checks them (inside the project? protected?). `undo`: the Core keeps
   * an undo snapshot of each write (text files), which Auto and Accept edits need.
   */
  fileWrite?: { args: string[]; undo?: boolean };
  /** Its results carry outside content (PDF, web, MCP, Revit / AutoCAD text): after one, network and execute ask even with a rule (9.5). */
  externalContent?: boolean;
}

export interface ToolServerInfo {
  id: string;
  label: string;
  kind: "builtin" | "mcp-stdio" | "mcp-http";
  status: "ready" | "starting" | "error" | "stopped";
  detail?: string;
  toolCount: number;
  /** Host add-ins connected to a built-in bridge server (Revit), with the add-in version from their hello. */
  hosts?: { app: string; version: string; addinVersion?: string }[];
  /** MCP servers (supervised): how often the Core started it again after it stopped or hung. */
  restarts?: number;
  /** When the status last changed (ISO time). */
  since?: string;
  /** The last error that stopped the server, if any. */
  lastError?: string;
  /** Round trip of the last health ping, in milliseconds. */
  pingMs?: number;
  /** The last lines the server wrote to stderr (at most 20, each cut at 500 characters). */
  stderrTail?: string[];
}

/** A run in progress (`runs.active`). */
export interface ActiveRun {
  runId: string;
  conversationId: string;
  agentId: string;
  startedAt: string;
}

/** An answer on the approval card. allow_project stores the rule "allow this tool in this project" (9.3). */
export type PermissionDecision = "allow_once" | "allow_conversation" | "allow_project" | "deny";

/** The longest reason a user can give with Deny; longer text is cut. */
export const DENY_REASON_MAX = 500;

/**
 * The reason given with Deny, cleaned for the agent: line breaks kept (at most one empty line),
 * other control characters dropped, trimmed and cut at DENY_REASON_MAX. Empty or missing gives undefined.
 */
export function cleanDenyReason(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return undefined;
  return text.length > DENY_REASON_MAX ? `${text.slice(0, DENY_REASON_MAX - 1)}…` : text;
}

/** What the agent reads when the user denied a call; the user's reason, when given, is quoted. */
export function deniedText(reason?: string): string {
  const r = cleanDenyReason(reason);
  if (!r) return "The user did not allow this tool call. Do not try it again; ask the user what to do instead.";
  return `The user did not allow this tool call and said why:\n<user_reason>\n${r.replace(/<\/?user_reason>/gi, "")}\n</user_reason>\nDo not repeat the same call. Follow the user's reason: change what they asked for, or ask them what to do instead.`;
}

/** Why the Permission Engine allowed, asked or denied a call: shown on the tool row (9.3). */
export interface PermissionWhy {
  decision: "allow" | "ask" | "deny";
  reason: string;
  /** The stored rule that decided it, if any. */
  ruleId?: string;
  /** Allowed by the mode (Auto or Accept edits): listed in the run summary's "Auto-approved" row. */
  auto?: boolean;
}

export interface ToolCallPayload {
  callId: string;
  toolId: string;
  server: string;
  name: string;
  args: unknown;
  risk: ToolRisk;
  /** The call goes to the change set instead of the project folder, so it does not ask. */
  staged?: boolean;
  /** What the Permission Engine decided before the call, and why (9.3). */
  permission?: PermissionWhy;
  /** Code Mode: the harness__code_run call whose script made this call (its events also carry parentId). */
  parentCallId?: string;
  /** A recipe run's write: its own idempotency key (recipeWriteKey), from the run's clientRequestId. */
  clientRequestId?: string;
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
  /** Code Mode: the harness__code_run call whose script made this call. */
  parentCallId?: string;
  /** Code Mode: what the script of a harness__code_run call did. */
  script?: ScriptReport;
  /** An auto-approved file write with an undo snapshot: the change set item that undoes it. */
  undo?: { changeSetId: string; itemId: string };
  /**
   * Images the tool returned (an add-in's export_image, an MCP server's image block), at most
   * TOOL_IMAGE_MAX of TOOL_IMAGE_MAX_BYTES each. They go to a model that reads images with the result.
   */
  images?: ImageAttachment[];
  /** A Revit write that ran (not staged): what it changed and what the add-in read back after it. */
  modelChanges?: ModelChangesSummary;
}

/** Images of one tool result that go to the model; more are named in the text, not sent. */
export const TOOL_IMAGE_MAX = 2;
/** Largest image (decoded bytes) of a tool result that goes to the model: under the 5 MB a provider takes as base64. */
export const TOOL_IMAGE_MAX_BYTES = 3_500_000;

export interface PermissionRequestedPayload {
  requestId: string;
  callId: string;
  toolId: string;
  server: string;
  name: string;
  args: unknown;
  risk: ToolRisk;
  /** Why it asks (the rule or the mode), for the approval card. */
  reason?: string;
  /** A delegated agent asks (Hub, 5.4): the request is shown in the parent chat, "via" this agent. */
  via?: { agentId: string; label: string; conversationId: string; runId: string };
  /** A remote caller (A2A, 9.8) started the run: who (the key's name) and which published agent. Only Allow once / Deny are offered. */
  remote?: { caller: string; agent: string };
  /** A website asked through the web connector (roadmap/f-web-chats.md F.4.3): the connection's name. Only Allow once / Deny are offered. */
  web?: { connection: string };
  /** Code Mode: the harness__code_run call whose script asks. */
  parentCallId?: string;
  /** The call asks every time (destructive, execute, network, file-level host tools …): only Allow once / Deny are offered. */
  alwaysAsk?: boolean;
  /**
   * The add-in's delete guard refused the call (delete_needs_consent): it would also delete elements it
   * did not name, and nothing was changed. What would go, by category. Asks in every mode, Auto
   * included; only Allow once / Deny are offered. Allow runs the call again with allow_delete.
   */
  deletes?: DeleteConsentSummary;
}

/** The refusal code of the add-in's delete guard (t3lab_mcp hosts/revit/docs/delete-guard.md). Nothing ran. */
export const DELETE_NEEDS_CONSENT = "delete_needs_consent";
/** The argument that lets a guarded call delete what the refusal listed. Only the Harness sends it, after the user's Allow. */
export const ALLOW_DELETE_ARG = "allow_delete";

/** What a delete_needs_consent refusal says would be deleted. */
export interface DeleteConsentSummary {
  /** How many elements the call would also delete. */
  total: number;
  /** The same, by Revit category, most first ("(no category)" for helpers without one). */
  byCategory: { category: string; count: number }[];
}

/**
 * What a write in the design app changed, from the add-in's model_changes block (t3lab_mcp hosts/revit,
 * docs/review-before-apply.md, "After every write"). The agent says a write is done only when verify is verified.
 */
export interface ModelChangesSummary {
  /** Elements the call made, changed and deleted (deleted counts the named elements only). */
  created: number;
  modified: number;
  deleted: number;
  /** Elements Revit also deleted that the call did not name (joins, hosted elements, helpers). */
  deletedOther: number;
  /** Rows the add-in counted (one per element and field). */
  changesTotal: number;
  /** What the add-in read back after the commit. */
  verify: HostVerify;
}

export interface PermissionResolvedPayload {
  requestId: string;
  callId: string;
  decision: PermissionDecision;
  /** With Deny: what the user told the agent (cleaned, at most DENY_REASON_MAX characters). */
  reason?: string;
}
