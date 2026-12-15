import type { ChangeSet, ChangeSetTarget, DeleteConsentSummary, ModelChangesSummary, IssueChangeItem, IssueDraft, DrawingRef, ImageAttachment, JsonSchema, KnowledgeToolResult, RevitDocumentRef, RevitPreview, ToolRisk, ToolServerInfo } from "@t3lab/protocol";
import type { PreviewRow } from "../hosts/preview.js";

export interface ToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  risk: ToolRisk;
  /**
   * Writes go to the change set when the call context has one (5.8). For a Revit add-in tool, or a
   * tool of a T3Lab host bridge over MCP (SketchUp, Archicad, Tekla): it has review before apply
   * (preview_token in its schema, and the running host lists "dry_run").
   */
  staged?: boolean;
  /**
   * A staged host tool (Revit, AutoCAD, SketchUp, Tekla, Archicad; wire or MCP): the runner gives the
   * call CallContext.hostPreview, and the tool previews through the one review path (hosts/review.ts).
   */
  hostReview?: boolean;
  /** Only a website's call (web connector, mode Ask) is staged, as an item of the chat's change set; every other caller runs it as before. */
  webStaged?: boolean;
  /** Asks the user itself or only proposes (Hub tools): the Permission Engine does not ask (9.3). */
  selfApproval?: boolean;
  /** Network tool the CLI token may call after the user approves each call in the app (tables.verify). */
  cliAsk?: boolean;
  /** Revit / AutoCAD add-in tools: changes the open document, or works on files (always asks). */
  hostScope?: "document" | "file";
  /** An MCP tool without annotations (it always asks). */
  unannotated?: boolean;
  /** A tool of an MCP server the user marked untrusted (it always asks). */
  untrusted?: boolean;
  /** The arguments that name files it writes (relative to the project folder); `undo`: it writes through CallContext.undoWrite when given. */
  fileWrite?: { args: string[]; undo?: boolean };
  /** Its results carry outside content (PDF, web, MCP, Revit / AutoCAD text). */
  externalContent?: boolean;
}

export interface ToolOutput {
  text: string;
  isError: boolean;
  /** Places in drawing sets the result is about. */
  refs?: DrawingRef[];
  /** knowledge.search: queries and numbered passages, stored in the tool.result event. */
  knowledge?: KnowledgeToolResult;
  /**
   * A staged Revit call could not be previewed (the add-in lacks "dry_run", or answered
   * dry_run_unsupported). Nothing ran: the runner asks the user and calls the tool directly.
   */
  previewUnavailable?: boolean;
  /** The write went through CallContext.undoWrite: the change set item that undoes it. */
  undo?: { changeSetId: string; itemId: string };
  /**
   * The add-in's delete guard refused the call (delete_needs_consent): it would also delete elements it
   * did not name. Nothing ran. The runner asks the user (in every mode) and, on Allow, calls the tool
   * again with CallContext.allowDelete.
   */
  deleteConsent?: DeleteConsentSummary;
  /** Images the tool returned (toolImages.ts limits): stored in the tool.result event, sent to a model that reads images. */
  images?: ImageAttachment[];
  /** A write in the design app ran: what it changed and what was read back (the runner puts it on the tool.result). */
  modelChanges?: ModelChangesSummary;
}

export interface CallContext {
  conversationId: string;
  /** Folder of the conversation's project, if set. */
  rootFolder: string | null;
  signal?: AbortSignal;
  /** Set when writes must go to the conversation's change set instead of the folder (5.8). */
  staging?: Staging;
  /**
   * Set for a website's call to a `webStaged` tool (web connector, mode Ask): the tool puts what it
   * would write in the chat's change set instead of writing. Never set for the desktop's own agents.
   */
  issueStaging?: IssueStaging;
  /** Who calls, as the UI names them ("Claude Sonnet", "codex (CLI)"). */
  actorLabel?: string;
  /** The run the call belongs to and its tool.call event (Hub tools act for that run; knowledge citations are numbered per run). Missing for CLI calls. */
  runId?: string;
  callEventId?: string;
  callId?: string;
  /** Knowledge bases knowledge search may read (an agent preset's list); undefined: every base of the project. */
  knowledgeBases?: string[];
  /** The chat's change sets: a host write tool with review before apply (hostReview) previews and stages through it instead of writing. */
  hostPreview?: HostPreviewStaging;
  /**
   * A write the chat's mode ran without asking (Auto or Accept edits, 9.3): write the text through the chat's change set, which keeps the old
   * text so the user can Undo it. Path relative to the project folder.
   */
  undoWrite?: (path: string, text: string | Buffer) => Promise<{ text: string; undo: { changeSetId: string; itemId: string } }>;
  /** The active profile's toolResultChars: a tool that can return very long text (MCP) cuts it at this before it is stored. */
  maxResultChars?: number;
  /** The host add-in queue lane for Revit / AutoCAD calls: "auto" in a scheduled run (J.3.5); "person" when left out. */
  lane?: "person" | "auto";
  /**
   * The user allowed the deletes a delete_needs_consent refusal listed: the host tool sends allow_delete.
   * Only the runner sets it, after the user's Allow; allow_delete from the agent's arguments is dropped.
   */
  allowDelete?: boolean;
}

/**
 * A host preview as a tool stages it: one new change set per previewed call (5.8). The target is the
 * host's ("revit" when left out; "sketchup", "archicad" or "tekla" for a preview over MCP).
 */
export interface HostPreviewStaging {
  stage(document: RevitDocumentRef, preview: RevitPreview, rows: PreviewRow[], target?: Exclude<ChangeSetTarget, "files" | "issues">): ChangeSet;
}

/** Staged "add issue" items (target "issues"): what `issues.add` does for a website. */
export interface IssueStaging {
  /** Puts the drafts in the chat's open issues set; a draft of an issue already filed or staged is skipped (its title is in `skipped`). */
  stage(drafts: IssueDraft[]): Promise<{ staged: IssueChangeItem[]; skipped: string[]; changeSetId: string }>;
}

/** The change set overlay as a tool sees it. Paths are relative to the project folder. */
export interface Staging {
  /** Puts the new text in the change set; returns a line for the model. */
  stage(path: string, text: string | Buffer): Promise<string>;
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
