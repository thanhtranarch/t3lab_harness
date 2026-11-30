import type { AutocadChangeItem, DrawingRef, JsonSchema, KnowledgeToolResult, RevitChangeItem, RevitDocumentRef, ToolRisk, ToolServerInfo } from "@t3lab/protocol";
import type { AutocadRow, RevitRow } from "../changesets/changesets.js";

export interface ToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  risk: ToolRisk;
  /** Writes go to the change set when the call context has one (5.8). */
  staged?: boolean;
  /** Asks the user itself or only proposes (Hub tools): the Permission Engine does not ask (9.3). */
  selfApproval?: boolean;
  /** Network tool the CLI token may call after the user approves each call in the app (tables.verify). */
  cliAsk?: boolean;
}

export interface ToolOutput {
  text: string;
  isError: boolean;
  /** Places in drawing sets the result is about. */
  refs?: DrawingRef[];
  /** knowledge.search: queries and numbered passages, stored in the tool.result event. */
  knowledge?: KnowledgeToolResult;
}

export interface CallContext {
  conversationId: string;
  /** Folder of the conversation's project, if set. */
  rootFolder: string | null;
  signal?: AbortSignal;
  /** Set when writes must go to the conversation's change set instead of the folder (5.8). */
  staging?: Staging;
  /** Who calls, as the UI names them ("Claude Sonnet", "codex (CLI)"). */
  actorLabel?: string;
  /** The chat's Revit change set. Revit write tools only stage through it; without it they refuse. */
  revitStaging?: RevitStaging;
  /** The chat's AutoCAD change set (one per drawing). AutoCAD write tools only stage through it. */
  autocadStaging?: AutocadStaging;
  /** The run the call belongs to and its tool.call event (Hub tools act for that run; knowledge citations are numbered per run). Missing for CLI calls. */
  runId?: string;
  callEventId?: string;
  callId?: string;
  /** Knowledge bases knowledge search may read (an agent preset's list); undefined: every base of the project. */
  knowledgeBases?: string[];
}

/** The Revit change set as a Revit write tool sees it. */
export interface RevitStaging {
  stage(document: RevitDocumentRef, rows: RevitRow[]): RevitChangeItem[];
}

/** The AutoCAD change set as an AutoCAD write tool sees it. */
export interface AutocadStaging {
  stage(drawing: RevitDocumentRef, rows: AutocadRow[]): AutocadChangeItem[];
}

/** The change set overlay as a tool sees it. Paths are relative to the project folder. */
export interface Staging {
  /** Puts the new text in the change set; returns a line for the model. */
  stage(path: string, text: string): Promise<string>;
  /** The staged text of a file, if a write to it is waiting for review. */
  read(path: string): string | undefined;
  /** Staged files, for listings. */
  paths(): string[];
}

/** A source of tools: a built-in module or one MCP server. */
export interface ToolServer {
  readonly id: string;
  readonly label: string;
  readonly kind: ToolServerInfo["kind"];
  start(): Promise<void>;
  stop(): Promise<void>;
  info(): ToolServerInfo;
  listTools(): ToolDef[];
  call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput>;
}
