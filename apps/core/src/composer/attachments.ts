/**
 * The composer's `@` mentions and attachments (roadmap step 17): suggests project
 * files and knowledge documents, and resolves what the user attached into the text
 * the model gets. Everything here is checked in the Core: a path outside the project
 * folder is refused whatever the UI sent.
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  KNOWLEDGE_TEXT_EXTENSIONS,
  MAX_ATTACHMENT_CHARS,
  MAX_OFFICE_FILE_BYTES,
  MAX_OFFICE_UPLOAD_BYTES,
  MAX_PDF_UPLOAD_BYTES,
  MAX_TEXT_FILE_BYTES,
  MAX_TEXT_UPLOAD_BYTES,
  attachmentModelText,
  knowledgeCitation,
  nativePdfTokens,
  officeFormat,
  type AgentMentionSuggestion,
  type AttachmentRef,
  type MentionKind,
  type OfficeFormat,
  type TeamMentionSuggestion,
  type ProviderKind,
  type DrawingRef,
  type MentionSuggestion,
  type MessageAttachment,
  type ResolvedAttachment,
} from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import type { DrawingIndex } from "../drawings/index.js";
import { readPdfText } from "../drawings/pdf.js";
import { fold, pageLines, type PageText } from "../drawings/sheets.js";
import type { KnowledgeService } from "../knowledge/service.js";
import { insideRoot } from "../tools/files.js";
import { SkillError, type SkillStore } from "../skills/skills.js";
import type { BlobStore } from "./blobs.js";
import { cutRows, headingRows, officeText, rowsNote } from "./office.js";

/**
 * What one message's attachments may take for the chosen model (limits.ts, attachmentLimits),
 * and whether its PDFs go natively. Without limits the fixed defaults apply.
 */
export interface ResolveLimits {
  perFileTokens: number;
  totalTokens: number;
  maxAttachments: number;
  window: number;
  /** The model reads PDFs: send them as documents within these limits. */
  nativePdf?: { kind: ProviderKind; maxPages: number; maxBytes: number };
}

const CHARS_PER_TOKEN = 4;

/** Files looked at per listing, so a huge folder cannot stall the picker. */
const MAX_WALK = 5000;
/** A folder listing is reused this long while the user types. */
const LIST_TTL_MS = 10_000;

export class ComposerError extends Error {
  constructor(readonly code: "bad_request" | "not_found" | "forbidden", message: string) {
    super(message);
  }
}

const slash = (p: string) => p.split(sep).join("/");
const baseName = (p: string) => p.split("/").pop() ?? p;
const mb = (n: number) => `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;

/** Text files the picker offers: the knowledge text types plus a few common BIM exchange formats. */
const TEXT_EXTENSIONS = [...KNOWLEDGE_TEXT_EXTENSIONS, ".ifc", ".htm", ".html", ".sql", ".bcf", ".rtf", ".py", ".cs", ".ts", ".js", ".toml"];
type FileFormat = "text" | "pdf" | OfficeFormat;
export const mentionFormat = (path: string): FileFormat | undefined => {
  const p = path.toLowerCase();
  if (p.endsWith(".pdf")) return "pdf";
  const office = officeFormat(p);
  if (office) return office;
  return TEXT_EXTENSIONS.some((e) => p.endsWith(e)) ? "text" : undefined;
};

/**
 * The text fields of an Excel or Word attachment within `max` characters: a workbook is cut after
 * the last whole row, with a note saying how many of its rows the model gets; a Word file is cut as text.
 */
export function officeFields(format: OfficeFormat, text: string, max: number): { text: string; chars: number; truncated: boolean; note?: string } {
  if (format === "docx") return capText(text, max);
  const cut = cutRows(text, max);
  return { text: cut.text, chars: text.length, truncated: cut.truncated, ...(cut.truncated ? { note: rowsNote(cut.rows, headingRows(text)) } : {}) };
}

/** Reads an Excel or Word file, or refuses it with the reason. */
function readOffice(format: OfficeFormat, name: string, buf: Buffer): string {
  try {
    return officeText(format, buf);
  } catch (err) {
    throw new ComposerError("bad_request", `${name} could not be read as ${format === "xlsx" ? "an Excel workbook" : "a Word document"}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Cuts text to the attachment limit. */
export function capText(text: string, max = MAX_ATTACHMENT_CHARS): { text: string; chars: number; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), chars: text.length, truncated: true } : { text, chars: text.length, truncated: false };
}

/** Characters one attachment may hold: the model's per-file limit, or the fixed default without a model. */
export const charsFor = (lim: ResolveLimits | undefined, tokens?: number): number => (lim ? Math.max(256, (tokens ?? lim.perFileTokens) * CHARS_PER_TOKEN) : MAX_ATTACHMENT_CHARS);

/**
 * Fills in the token estimate (about 4 characters per token) from the text the model will read,
 * or from the native PDF; records the full size and the limit when the text was cut.
 */
export function finish(a: Omit<MessageAttachment, "tokens">, limitTokens?: number): MessageAttachment {
  const full = { ...a, tokens: 0 };
  const tokens = a.native ? a.native.tokens : Math.ceil(attachmentModelText(full).length / CHARS_PER_TOKEN);
  return {
    ...full,
    tokens,
    ...(a.truncated ? { fullTokens: Math.ceil(a.chars / CHARS_PER_TOKEN) } : {}),
    ...(limitTokens !== undefined ? { limitTokens } : {}),
  };
}

/** The native part of a PDF when the model reads PDFs and the file fits its limits and the budget. */
function nativeFor(lim: ResolveLimits | undefined, bytes: number, pages: number, budget: number | undefined): { ok: true; tokens: number } | undefined {
  const n = lim?.nativePdf;
  if (!n || bytes > n.maxBytes || pages < 1 || pages > n.maxPages) return undefined;
  const tokens = nativePdfTokens(n.kind, pages, lim.window);
  return tokens <= (budget ?? lim.perFileTokens) ? { ok: true, tokens } : undefined;
}

/** Page texts as one string, with a header per page so citations can name the page. */
export function pdfPagesText(pages: PageText[]): string {
  return pages
    .map((p, i) => {
      const body = pageLines(p).map((l) => l.text).join("\n");
      return body ? `--- Page ${i + 1} ---\n${body}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

/** A page that gives no text at all (a scan not read with OCR yet). */
const noText = (p: PageText) => !p.ocr && !pageLines(p).length;

function pdfNote(pages: PageText[]): string | undefined {
  const scans = pages.filter(noText).length;
  if (!scans) return undefined;
  if (scans === pages.length) return "This PDF has no text layer (a scan), so there is no text to give. Read it with OCR in the Drawings view, then attach it again.";
  return `${scans} of ${pages.length} pages have no text layer (scans) and are left out. Read them with OCR in the Drawings view.`;
}

/**
 * Ranks names against what the user typed: every word must appear in the path
 * (case and diacritics ignored); a match at the start of the file name ranks first,
 * then one inside the name, then one in the folder, then shorter paths.
 */
export function rankPaths<T>(items: T[], query: string, pathOf: (t: T) => string, limit: number): T[] {
  const words = fold(query).split(/[\s/\\]+/).filter(Boolean);
  const scored: { t: T; s: number }[] = [];
  for (const t of items) {
    const path = fold(pathOf(t));
    if (!words.every((w) => path.includes(w))) continue;
    const name = baseName(path);
    const first = words[0] ?? "";
    const s = !first ? 0 : name.startsWith(first) ? 0 : name.includes(first) ? 1 : 2;
    scored.push({ t, s: s * 10_000 + path.length });
  }
  return scored.sort((a, b) => a.s - b.s).slice(0, limit).map((x) => x.t);
}

/** Where the `@` picker gets agents and teams (agent teams, N02c); both lists are the registry's and the team file's now. */
export interface MentionSource {
  agents(): AgentMentionSuggestion[];
  teams(): TeamMentionSuggestion[];
}

export class Composer {
  private mentions: MentionSource | undefined;
  private readonly listings = new Map<string, { at: number; files: { path: string; size: number; format: FileFormat }[] }>();

  constructor(
    private readonly store: Store,
    private readonly drawings: DrawingIndex,
    private readonly kb?: KnowledgeService,
    private readonly now: () => number = Date.now,
    /** Skills for `$` attachments. */
    private readonly skills?: SkillStore,
    /** PDF bytes for native input. */
    private readonly blobs?: BlobStore,
  ) {}

  /** Files of the project folder the picker offers, with the files tool's ignore list (dot names, node_modules). */
  private async listFiles(root: string): Promise<{ path: string; size: number; format: FileFormat }[]> {
    const key = resolve(root);
    const hit = this.listings.get(key);
    if (hit && this.now() - hit.at < LIST_TTL_MS) return hit.files;
    const files: { path: string; size: number; format: FileFormat }[] = [];
    let seen = 0;
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (seen >= MAX_WALK || depth > 12) return;
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        if (++seen > MAX_WALK) return;
        const full = join(dir, e.name);
        if (e.isDirectory()) await walk(full, depth + 1);
        else if (e.isFile()) {
          const format = mentionFormat(e.name);
          if (!format) continue;
          const s = await stat(full).catch(() => undefined);
          files.push({ path: slash(relative(key, full)), size: s?.size ?? 0, format });
        }
      }
    };
    await walk(key, 0);
    this.listings.set(key, { at: this.now(), files });
    return files;
  }

  /** Connects the agents and teams of the `@` picker. */
  setMentionSource(source: MentionSource): void {
    this.mentions = source;
  }

  /** The `@` picker: project files, knowledge documents, agents and teams that match the query (`kinds`: only these groups; none: all). */
  async suggest(projectId: string, query: string, limit: number, kinds?: readonly MentionKind[]): Promise<MentionSuggestion[]> {
    const project = this.store.getProject(projectId);
    if (!project) throw new ComposerError("not_found", "Project not found");
    const want = (k: MentionKind) => !kinds || kinds.includes(k);
    const named = <T extends { name: string }>(items: T[], extra: (t: T) => string): T[] => {
      const words = fold(query).split(/\s+/).filter(Boolean);
      return items.filter((t) => words.every((w) => fold(`${t.name} ${extra(t)}`).includes(w))).slice(0, limit);
    };
    const agents = want("agent") && this.mentions ? named(this.mentions.agents(), (a) => `${a.agentId} ${a.role ?? ""}`) : [];
    const teams = want("team") && this.mentions ? named(this.mentions.teams(), (t) => t.leadName) : [];
    if (!want("file") && !want("knowledge")) return [...agents, ...teams];
    const docs: Extract<MentionSuggestion, { kind: "knowledge" }>[] = (this.kb?.list(projectId) ?? []).flatMap((b) =>
      b.documents.map((d) => ({ kind: "knowledge" as const, documentId: d.id, kbId: b.id, kbName: b.name, path: d.path, name: baseName(d.path), ...(d.title ? { title: d.title } : {}), pages: d.pages, status: d.status })),
    );
    const files: Extract<MentionSuggestion, { kind: "file" }>[] = project.rootFolder
      ? (await this.listFiles(project.rootFolder)).map((f) => ({ kind: "file" as const, path: f.path, name: baseName(f.path), size: f.size, format: f.format }))
      : [];
    const kbHits = want("knowledge") ? rankPaths(docs, query, (d) => `${d.kind === "knowledge" ? `${d.kbName} ${d.title ?? ""} ` : ""}${d.path}`, want("file") ? Math.ceil(limit / 3) : limit) : [];
    const fileHits = want("file") ? rankPaths(files, query, (f) => f.path, limit - kbHits.length) : [];
    return [...fileHits, ...kbHits, ...agents, ...teams];
  }

  /**
   * Resolves every attachment, or throws for the first one that is refused (chat.send). With
   * limits, the count and the total budget of the model are enforced: each attachment gets at
   * most what is left of the total, so the last ones are cut first.
   */
  async resolveAll(projectId: string | null, refs: AttachmentRef[], signal?: AbortSignal, lim?: ResolveLimits): Promise<MessageAttachment[]> {
    if (lim && refs.length > lim.maxAttachments)
      throw new ComposerError("bad_request", `This model takes at most ${lim.maxAttachments} ${lim.maxAttachments === 1 ? "attachment" : "attachments"} per message (its window is ${lim.window.toLocaleString("en-US")} tokens). Remove some, or pick a model with a larger window.`);
    const out: MessageAttachment[] = [];
    let left = lim?.totalTokens;
    for (const r of refs) {
      const budget = left === undefined ? undefined : Math.max(256, Math.min(lim!.perFileTokens, left));
      const a = await this.resolve(projectId, r, signal, lim, budget);
      out.push(a);
      if (left !== undefined) left = Math.max(0, left - a.tokens);
    }
    return out;
  }

  /** Resolves each attachment separately, so the composer can show which one is refused (composer.resolve). */
  async resolveEach(projectId: string | null, refs: AttachmentRef[], signal?: AbortSignal, lim?: ResolveLimits): Promise<ResolvedAttachment[]> {
    const out: ResolvedAttachment[] = [];
    for (const r of refs) {
      try {
        out.push({ attachment: await this.resolve(projectId, r, signal, lim) });
      } catch (err) {
        out.push({ error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  }

  async resolve(projectId: string | null, ref: AttachmentRef, signal?: AbortSignal, lim?: ResolveLimits, budget?: number): Promise<MessageAttachment> {
    const limitTokens = lim ? (budget ?? lim.perFileTokens) : undefined;
    const max = charsFor(lim, limitTokens);
    if (ref.kind === "text") {
      if (ref.text.length > MAX_TEXT_UPLOAD_BYTES) throw new ComposerError("bad_request", `${ref.name} is too large. Text attachments can be up to ${mb(MAX_TEXT_UPLOAD_BYTES)}.`);
      const origin = ref.origin ?? "upload";
      if (origin === "xlsx" || origin === "docx")
        return finish({
          kind: "text", format: origin, name: ref.name, origin, ...(ref.size !== undefined ? { size: ref.size } : {}),
          ...officeFields(origin, ref.text, max),
        }, limitTokens);
      const pdfBytes = origin === "pdf" && ref.blob && this.blobs?.has(ref.blob) ? (ref.size ?? 0) : undefined;
      const nat = pdfBytes !== undefined ? nativeFor(lim, pdfBytes, ref.pages ?? 0, limitTokens) : undefined;
      const note = nat ? undefined : ref.scannedPages ? (ref.scannedPages === ref.pages ? "This PDF has no text layer (a scan), so there is no text to give. Put it in the project folder and read it with OCR in the Drawings view." : `${ref.scannedPages} of ${ref.pages} pages have no text layer (scans) and are left out.`) : undefined;
      return finish({
        kind: "text", format: origin === "pdf" ? "pdf" : "text", name: ref.name, origin,
        ...(ref.size !== undefined ? { size: ref.size } : {}), ...(ref.pages ? { pages: ref.pages } : {}), ...(ref.scannedPages ? { scannedPages: ref.scannedPages } : {}),
        ...capText(ref.text, max), ...(note ? { note } : {}), ...(ref.refs?.length ? { refs: ref.refs } : {}),
        ...(nat && ref.blob ? { native: { mediaType: "application/pdf" as const, blob: ref.blob, bytes: pdfBytes!, pages: ref.pages ?? 1, tokens: nat.tokens } } : {}),
      }, limitTokens);
    }
    if (ref.kind === "skill") return this.skill(projectId, ref.id, ref.args ?? {}, max, limitTokens);
    if (!projectId) throw new ComposerError("bad_request", "This chat has no project, so there is nothing to mention.");
    const project = this.store.getProject(projectId);
    if (!project) throw new ComposerError("not_found", "Project not found");
    if (ref.kind === "knowledge") return this.knowledgeRef(projectId, ref.documentId);
    if (!project.rootFolder) throw new ComposerError("bad_request", "The project has no folder. Set one in the project settings.");
    return this.projectFile(project.rootFolder, ref.path, signal, lim, limitTokens);
  }

  /** A `$` skill: its instructions with the arguments filled in, as a tagged text attachment. */
  private skill(projectId: string | null, id: string, args: Record<string, string>, max: number, limitTokens: number | undefined): MessageAttachment {
    if (!this.skills) throw new ComposerError("bad_request", "Skills are not available.");
    let r: ReturnType<SkillStore["render"]>;
    try {
      r = this.skills.render(id, args, projectId ?? undefined);
    } catch (err) {
      if (err instanceof SkillError) throw new ComposerError(err.code, err.message);
      throw err;
    }
    // Only the declared arguments are kept, so the stored message shows what the skill used.
    const used = Object.fromEntries(r.skill.arguments.flatMap((a) => (args[a.name] !== undefined ? [[a.name, args[a.name]!]] : a.default !== undefined ? [[a.name, a.default]] : [])));
    return finish({
      kind: "text", format: "text", origin: "skill", name: r.skill.name,
      skill: { id: r.skill.id, source: r.skill.source, args: used, ...(r.skill.agent ? { agent: r.skill.agent } : {}) },
      ...capText(r.text, max),
      ...(r.skill.agent ? { note: `This skill is written for the agent "${r.skill.agent}".` } : {}),
    }, limitTokens);
  }

  private knowledgeRef(projectId: string, documentId: string): MessageAttachment {
    for (const b of this.kb?.list(projectId) ?? []) {
      const d = b.documents.find((x) => x.id === documentId);
      if (!d) continue;
      const title = d.title && d.title !== baseName(d.path) ? d.title : undefined;
      const citation = knowledgeCitation({ path: d.path });
      const facts = [d.pages ? `${d.pages} pages` : "", `${d.chunks} passages`, d.status === "indexed" || d.status === "embedded" || d.status === "embedding" ? "" : `status: ${d.status}`].filter(Boolean).join(", ");
      const text = [
        `Knowledge document${title ? ` "${title}"` : ""}: ${d.path} in the knowledge base "${b.name}" (${facts}).`,
        `The user points you to this document. Search it with knowledge.search (document: "${d.path}") and cite passages as ${citation.replace("]", ", p. N]")}${d.kind === "text" ? ` or ${citation.replace("]", ", line N]")}` : ""}.`,
      ].join("\n");
      return finish({
        kind: "knowledge", format: "reference", name: baseName(d.path), path: d.path, documentId: d.id, kbId: b.id, kbName: b.name, citation,
        size: d.size, ...(d.pages ? { pages: d.pages } : {}), text, chars: text.length, truncated: false,
        ...(d.kind === "pdf" ? { refs: [{ path: d.path, page: 1 }] } : {}),
      });
    }
    throw new ComposerError("not_found", "This knowledge document is not in the chat's project.");
  }

  private async projectFile(root: string, path: string, signal?: AbortSignal, lim?: ResolveLimits, limitTokens?: number): Promise<MessageAttachment> {
    const max = charsFor(lim, limitTokens);
    const rel = path.replace(/\\/g, "/");
    let file: string;
    try {
      file = insideRoot(root, rel);
      // Links that point out of the folder are refused too.
      const realFile = await realpath(file).catch(() => undefined);
      if (realFile) {
        const realRoot = await realpath(root);
        insideRoot(realRoot, relative(realRoot, realFile));
      }
    } catch {
      throw new ComposerError("forbidden", `Path is outside the project folder: ${path}`);
    }
    const s = await stat(file).catch(() => undefined);
    if (!s?.isFile()) throw new ComposerError("not_found", `File not found in the project folder: ${path}`);
    const relPath = slash(relative(resolve(root), file));
    const name = baseName(relPath);
    if (mentionFormat(relPath) === "pdf") {
      const open = await this.drawings.open(root, relPath).catch((err: Error) => {
        throw new ComposerError("bad_request", err.message);
      });
      const sheet = open.set.sheets[0];
      const ref: DrawingRef = { path: relPath, page: 1, ...(sheet?.number ? { label: sheet.number } : {}) };
      // A model that reads PDFs gets the file itself (pages and scans included); the text layer stays as the fallback.
      const nat = this.blobs ? nativeFor(lim, s.size, open.set.pages, limitTokens) : undefined;
      const blob = nat ? this.blobs!.put(await readFile(file)) : undefined;
      const note = nat ? undefined : pdfNote(open.pages);
      return finish({
        kind: "file", format: "pdf", name, path: relPath, size: s.size, pages: open.set.pages,
        ...(open.pages.some(noText) ? { scannedPages: open.pages.filter(noText).length } : {}),
        ...capText(pdfPagesText(open.pages), max), ...(note ? { note } : {}), refs: [ref],
        ...(nat && blob ? { native: { mediaType: "application/pdf" as const, blob, bytes: s.size, pages: open.set.pages, tokens: nat.tokens } } : {}),
      }, limitTokens);
    }
    const office = officeFormat(relPath);
    if (office) {
      if (s.size > MAX_OFFICE_FILE_BYTES) throw new ComposerError("bad_request", `${name} is ${mb(s.size)}. ${office === "xlsx" ? "Workbooks" : "Word files"} up to ${mb(MAX_OFFICE_FILE_BYTES)} can be attached${office === "xlsx" ? "; ask the assistant to read parts of it with the Excel tools" : ""}.`);
      if (signal?.aborted) throw new ComposerError("bad_request", "Cancelled");
      const text = readOffice(office, name, await readFile(file));
      return finish({ kind: "file", format: office, name, path: relPath, size: s.size, ...officeFields(office, text, max) }, limitTokens);
    }
    if (s.size > MAX_TEXT_FILE_BYTES) throw new ComposerError("bad_request", `${name} is ${mb(s.size)}. Files up to ${mb(MAX_TEXT_FILE_BYTES)} can be attached; ask the assistant to read parts of it with the files tool.`);
    if (signal?.aborted) throw new ComposerError("bad_request", "Cancelled");
    const buf = await readFile(file);
    if (buf.subarray(0, 8000).includes(0)) throw new ComposerError("bad_request", `${name} looks like a binary file. Only text files, PDFs, Excel workbooks (.xlsx) and Word files (.docx) can be attached.`);
    return finish({ kind: "file", format: "text", name, path: relPath, size: s.size, ...capText(buf.toString("utf8").replace(/^﻿/, ""), max) }, limitTokens);
  }

  /** A PDF picked from disk: its text layer as a text attachment (it is not in the project folder, so no drawing index). */
  async pdfUpload(name: string, base64: string, lim?: ResolveLimits): Promise<{ attachment: MessageAttachment; ref: AttachmentRef }> {
    const data = Buffer.from(base64, "base64");
    if (data.length > MAX_PDF_UPLOAD_BYTES) throw new ComposerError("bad_request", `${name} is ${mb(data.length)}. PDFs up to ${mb(MAX_PDF_UPLOAD_BYTES)} can be attached from disk; put larger ones in the project folder and mention them with @.`);
    let pages: PageText[];
    try {
      pages = (await readPdfText(new Uint8Array(data))).pages;
    } catch (err) {
      throw new ComposerError("bad_request", `${name} could not be read as a PDF: ${err instanceof Error ? err.message : String(err)}`);
    }
    const scanned = pages.filter(noText).length;
    // Kept by hash, so a model that reads PDFs can get the file itself when the message is sent.
    const blob = this.blobs && data.length <= MAX_PDF_UPLOAD_BYTES ? this.blobs.put(data) : undefined;
    const ref: AttachmentRef = { kind: "text", name, origin: "pdf", text: pdfPagesText(pages).slice(0, MAX_TEXT_UPLOAD_BYTES), size: data.length, pages: pages.length, ...(scanned ? { scannedPages: scanned } : {}), ...(blob ? { blob } : {}) };
    return { attachment: await this.resolve(null, ref, undefined, lim), ref };
  }

  /**
   * An Excel workbook or Word file picked from disk: its tables or text as a text attachment. The
   * reference carries the whole text (up to the upload limit, cut at a row end), so the cut for
   * the model is made again on send with that model's limits.
   */
  async officeUpload(name: string, base64: string, lim?: ResolveLimits): Promise<{ attachment: MessageAttachment; ref: AttachmentRef }> {
    const format = officeFormat(name);
    if (!format) throw new ComposerError("bad_request", `${name} is not an Excel workbook (.xlsx) or a Word file (.docx).`);
    const data = Buffer.from(base64, "base64");
    if (data.length > MAX_OFFICE_UPLOAD_BYTES) throw new ComposerError("bad_request", `${name} is ${mb(data.length)}. ${format === "xlsx" ? "Workbooks" : "Word files"} up to ${mb(MAX_OFFICE_UPLOAD_BYTES)} can be attached from disk; put larger ones in the project folder and mention them with @.`);
    const text = readOffice(format, name, data);
    const ref: AttachmentRef = { kind: "text", name, origin: format, text: officeFields(format, text, MAX_TEXT_UPLOAD_BYTES).text, size: data.length };
    return { attachment: await this.resolve(null, ref, undefined, lim), ref };
  }
}
