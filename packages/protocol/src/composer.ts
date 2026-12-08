/**
 * Composer (docs/architecture.md 11, screen 2; roadmap step 17): `@` mentions of
 * project files and knowledge documents, and text, PDF, Excel (.xlsx) or Word (.docx)
 * files picked from disk.
 *
 * The UI sends what the user attached as references (AttachmentRef). The Core
 * resolves them into MessageAttachment: the text the model gets, capped, with its
 * size and token estimate. The resolved attachments are stored in message.created,
 * so the history, the context meter and the run summary all see the same thing.
 */
import { z } from "zod";
import type { DrawingRef } from "./drawings.js";

/**
 * Characters of one attachment when no model is known (the default window of a small local
 * server). With a model, the cap comes from its window (limits.ts, attachmentLimits).
 */
export const MAX_ATTACHMENT_CHARS = 20_000;
/** Attachments (besides images) on one message at most; the model's window may allow fewer (limits.ts). */
export const MAX_ATTACHMENTS = 16;
/** Project text files larger than this are refused, not read. */
export const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024;
/** Text files picked from disk or dropped: larger ones are refused. */
export const MAX_TEXT_UPLOAD_BYTES = 2 * 1024 * 1024;
/** PDFs picked from disk or dropped: larger ones are refused (put them in the project folder). */
export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Base64 characters of a PDF upload. */
export const MAX_PDF_UPLOAD_BASE64 = Math.ceil(MAX_PDF_UPLOAD_BYTES / 3) * 4;
/** Excel (.xlsx) and Word (.docx) files picked from disk or dropped: larger ones are refused. */
export const MAX_OFFICE_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Base64 characters of an Excel or Word upload. */
export const MAX_OFFICE_UPLOAD_BASE64 = Math.ceil(MAX_OFFICE_UPLOAD_BYTES / 3) * 4;
/** Excel and Word files of the project folder larger than this are refused, not read. */
export const MAX_OFFICE_FILE_BYTES = 20 * 1024 * 1024;

/** Office files the composer reads: an Excel workbook gives Markdown tables per sheet, a Word file its text. */
export type OfficeFormat = "xlsx" | "docx";
/** The office format of a file name, or undefined. */
export function officeFormat(name: string): OfficeFormat | undefined {
  const n = name.toLowerCase();
  return n.endsWith(".xlsx") ? "xlsx" : n.endsWith(".docx") ? "docx" : undefined;
}

const DrawingRefSchema = z.object({
  path: z.string().min(1).max(1000),
  page: z.number().int().min(1),
  label: z.string().max(300).optional(),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
});

/**
 * What the UI attaches:
 * - file: a file of the project folder (an `@` mention), resolved and checked in the Core;
 * - knowledge: a knowledge base document of the chat's project, sent as a reference;
 * - text: text the user gave (a dropped text file, the extracted text of a dropped PDF, /search hits).
 */
export const AttachmentRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), path: z.string().min(1).max(1000) }),
  z.object({ kind: z.literal("knowledge"), documentId: z.string().min(1).max(100) }),
  /** A skill picked with `$`: the Core reads the skill file and fills in the arguments. */
  z.object({ kind: z.literal("skill"), id: z.string().min(1).max(200), args: z.record(z.string(), z.string().max(2000)).default({}) }),
  z.object({
    kind: z.literal("text"),
    name: z.string().trim().min(1).max(300),
    text: z.string().max(MAX_TEXT_UPLOAD_BYTES),
    /**
     * Where the text came from: a file from disk, a PDF from disk (its text), an Excel workbook
     * from disk (Markdown tables), a Word file from disk (its text), or a knowledge search.
     */
    origin: z.enum(["upload", "pdf", "xlsx", "docx", "search"]).default("upload"),
    /** Size of the file on disk, in bytes. */
    size: z.number().int().min(0).optional(),
    pages: z.number().int().min(0).optional(),
    scannedPages: z.number().int().min(0).optional(),
    /** Sheets the text points to (search hits), so the run summary lists them as sources. */
    refs: z.array(DrawingRefSchema).max(50).optional(),
    /** A PDF from disk kept by the Core (sha-256 of its bytes), so a model that reads PDFs gets the file itself. */
    blob: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }),
]);
export type AttachmentRef = z.input<typeof AttachmentRefSchema>;

/** A PDF picked from disk, for composer.resolve only: the Core reads its text layer and returns a text attachment. */
export const PdfUploadSchema = z.object({
  name: z.string().trim().min(1).max(300),
  data: z.string().min(1).max(MAX_PDF_UPLOAD_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64"),
});

/** An Excel (.xlsx) or Word (.docx) file picked from disk, for composer.resolve only: the Core reads it and returns a text attachment. */
export const OfficeUploadSchema = z.object({
  name: z.string().trim().min(1).max(300).refine((n) => officeFormat(n) !== undefined, "must end in .xlsx or .docx"),
  data: z.string().min(1).max(MAX_OFFICE_UPLOAD_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64"),
});

/** One attachment as the model gets it and the chat shows it. */
export interface MessageAttachment {
  kind: "file" | "knowledge" | "text";
  /**
   * text: plain text. pdf: the text layer of a PDF. xlsx: an Excel workbook as Markdown tables per
   * sheet. docx: the text of a Word file. reference: a pointer, no content (knowledge documents).
   */
  format: "text" | "pdf" | OfficeFormat | "reference";
  /** File name or a short title, shown on the chip. */
  name: string;
  /** Project-relative path, forward slashes (project files and knowledge documents). */
  path?: string;
  documentId?: string;
  kbId?: string;
  kbName?: string;
  /** How the answer should cite it, e.g. "[Fire spec.pdf]". */
  citation?: string;
  origin?: "upload" | "pdf" | OfficeFormat | "search" | "skill";
  /** A skill attachment: the skill id ("project:check-sheet-naming") and the arguments it was filled in with. */
  skill?: { id: string; source: string; args: Record<string, string>; agent?: string };
  /** Bytes on disk. */
  size?: number;
  pages?: number;
  /** PDF pages without a text layer. */
  scannedPages?: number;
  /** What the model gets (already cut to MAX_ATTACHMENT_CHARS). */
  text: string;
  /** Characters before cutting. */
  chars: number;
  truncated: boolean;
  /** A short line for the user and the model, e.g. "No text layer: read it with OCR in the Drawings view." */
  note?: string;
  /** Estimated tokens of the model text (about 4 characters per token), or of the native PDF. */
  tokens: number;
  /** Estimated tokens of the whole text before it was cut. */
  fullTokens?: number;
  /** Tokens one attachment could take for the model it was resolved for (limits.ts). */
  limitTokens?: number;
  /** The PDF itself goes to the model (document block), with `text` as the fallback for other models. */
  native?: { mediaType: "application/pdf"; blob: string; bytes: number; pages: number; tokens: number };
  /** Sheets to open: the first page of a PDF, or the hits of a search. */
  refs?: DrawingRef[];
}

/** composer.resolve answers each attachment with the resolved one or why it was refused. */
export type ResolvedAttachment = { attachment: MessageAttachment; error?: undefined } | { attachment?: undefined; error: string };

/** The groups of the `@` picker, in menu order (composer.suggest `kinds`). Agents and Teams: agent teams (roadmap/n-agent-teams-plan.md NP.1.4). */
export const MENTION_KINDS = ["file", "knowledge", "agent", "team"] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];

/** An agent in the `@` picker. In a team chat `role` is its role in the team; `ready` is false when it cannot run now. */
export interface AgentMentionSuggestion {
  kind: "agent";
  agentId: string;
  name: string;
  role?: string;
  ready: boolean;
}
/** A saved agent team in the `@` picker; picking it attaches the open chat to the team (teamChat.attach). */
export interface TeamMentionSuggestion {
  kind: "team";
  teamId: string;
  name: string;
  leadName: string;
  /** Members, the lead included. */
  members: number;
  /** The lead is known, ready and allowed (AgentTeamInfo.usable). */
  usable: boolean;
}

/** One row of the `@` picker. */
export type MentionSuggestion =
  | { kind: "file"; path: string; name: string; size?: number; format: "text" | "pdf" | OfficeFormat }
  | { kind: "knowledge"; documentId: string; kbId: string; kbName: string; path: string; name: string; title?: string; pages?: number | null; status: string }
  | AgentMentionSuggestion
  | TeamMentionSuggestion;

/** A suggestion that becomes an attachment (a project file or a knowledge document). */
export type AttachableMention = Extract<MentionSuggestion, { kind: "file" | "knowledge" }>;
export const isAttachableMention = (s: MentionSuggestion): s is AttachableMention => s.kind === "file" || s.kind === "knowledge";

/** The opening tag of an attachment block in the model text; the summary skips these. */
export const ATTACHMENT_TAG = "<attachment";

/** The text the model reads for one attachment: a tagged block with its name, source and any note. */
export function attachmentModelText(a: MessageAttachment): string {
  const attrs = [`name="${a.name.replace(/"/g, "'")}"`];
  if (a.path) attrs.push(`path="${a.path.replace(/"/g, "'")}"`);
  attrs.push(`type="${a.kind === "knowledge" ? "knowledge document" : a.format === "pdf" ? "pdf text" : a.format === "xlsx" ? "excel workbook" : a.format === "docx" ? "word document" : a.origin === "search" ? "knowledge search" : a.origin === "skill" ? "skill" : "text"}"`);
  if (a.skill) attrs.push(`skill="${a.skill.id.replace(/"/g, "'")}"`);
  if (a.pages) attrs.push(`pages="${a.pages}"`);
  const lines = [`${ATTACHMENT_TAG} ${attrs.join(" ")}>`];
  if (a.note) lines.push(`(${a.note})`);
  if (a.text) lines.push(a.text);
  if (a.truncated) lines.push(`(Cut at ${a.text.length.toLocaleString("en-US")} of ${a.chars.toLocaleString("en-US")} characters.${a.path ? " Read the rest with the files or drawings tools." : ""})`);
  lines.push("</attachment>");
  return lines.join("\n");
}

/** "[Spec.pdf, p. 14]" or "[notes.md, line 12]": the citation form answers use for knowledge. */
export function knowledgeCitation(h: { path: string; page?: number | undefined; line?: number | undefined; range?: string | undefined }): string {
  return `[${knowledgeDocName(h.path)}${h.page ? `, p. ${h.page}` : h.range ? `, ${h.range}` : h.line ? `, line ${h.line}` : ""}]`;
}

/** Short name of a knowledge document: the file name, or host and path of a web page. */
export function knowledgeDocName(path: string): string {
  const web = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(path);
  if (web) {
    const rest = web[2]!.replace(/\/+$/, "");
    const tail = rest.split("/").filter(Boolean).pop();
    return `${web[1]!.replace(/^www\./, "")}${tail ? `/…/${tail}`.replace("/…/", rest.split("/").filter(Boolean).length > 1 ? "/…/" : "/") : ""}`;
  }
  return path.split("/").pop() ?? path;
}
