/**
 * Tables on scanned pages (docs/architecture.md 8.1 "Scanned tables"): the store of drafts and
 * reviewed tables, the "Table reader model" settings, stage 2 runs and review.
 *
 * - Stage 1 drafts come with each OCR'd page (the worker's `ocr_page` returns `tables`) and are
 *   kept as JSON in <data>/scan-tables/<sha256>.json, by the file's content hash and page. Pages
 *   OCR'd before this version get theirs with `detect` (the worker's `scan_tables` on the cached
 *   OCR lines). No migration: the knowledge base reads this file when it chunks a PDF.
 * - Stage 2 sends each chosen draft's crop (rendered by the worker, clamped to the provider's
 *   image limits) and the draft to the reader model at background priority. A reader on this PC
 *   or the office network runs without asking. A cloud reader runs only when the user turned it on
 *   after "Page images leave this PC: <host>"; the consent names the host and is void when the
 *   account's host changes. Nothing is sent before the user turns the reader on for that base or
 *   document. Each run is capped by page and table counts.
 * - Review: edits, accept, reject. The knowledge base re-reads the document afterwards.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isLocalWhere,
  scanTableConfidence,
  scanTableRows,
  supportsImages,
  tableReadSettings,
  type ChunkSettings,
  type ModelInfo,
  type ScanCell,
  type ScanTable,
  type ScanTablesFile,
  type ScanVerifyPlan,
  type ScanVerifyResult,
  type SheetBox,
  type StreamEvent,
  type TableReadSettings,
  type TableSettingsView,
  type WorkerScanTable,
} from "@t3lab/protocol";
import type { DrawingIndex, OcrPage, OpenSet } from "../drawings/index.js";
import { pageTextSource } from "../drawings/sheets.js";
import { tokensOf, type Chunk } from "../knowledge/chunk.js";
import { csvTable, markdownTable } from "../knowledge/formats.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { estimateTableTokens, imageLimits, keepDraft, mergeVerify, parseVerifyAnswer, verifyRequest } from "./verify.js";

export class ScanTablesError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "consent_required", message: string) {
    super(message);
  }
}

/** The worker calls this store makes (the knowledge worker, or a fake in tests). */
export interface ScanWorker {
  request<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
}

export interface ScanTablesOptions {
  drawings: DrawingIndex;
  worker?: ScanWorker;
  providers?: ProviderRegistry;
  /** <data>/scan-tables; without it everything lives in memory (tests). */
  dir?: string;
  /** Knowledge bases of the project that hold this path (for their settings). */
  basesWithPath?: (projectId: string, path: string) => string[];
  /** A table changed in review or stage 2: the knowledge base reads the document again. */
  onChanged?: (projectId: string, path: string) => void;
  now?: () => Date;
}

interface PageEntry {
  tables: ScanTable[];
  at: string;
}

interface ShaFile {
  sha: string;
  path: string;
  pages: Record<string, PageEntry>;
}

interface SettingsFile {
  kbs: Record<string, Partial<TableReadSettings>>;
  docs: Record<string, Partial<TableReadSettings>>;
}

const docKey = (projectId: string, path: string) => `${projectId}\n${path}`;
const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
};

export async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file).on("data", (b) => h.update(b)).on("error", reject).on("end", () => resolve());
  });
  return h.digest("hex");
}

/** A worker table as stored: id, page, method "ocr", status "draft". */
export function fromWorker(page: number, t: WorkerScanTable): ScanTable {
  return {
    id: `p${page}-t${t.index}`,
    page,
    index: t.index,
    box: t.box,
    rows: t.rows,
    cols: t.cols,
    headerRows: t.headerRows,
    detection: t.detection,
    rotated: t.rotated ?? 0,
    skew: t.skew ?? 0,
    method: "ocr",
    confidence: t.confidence,
    status: "draft",
    cells: t.cells.map((c) => ({ ...c })),
  };
}

/**
 * On a mixed page (a text layer plus a scanned area) only the tables in the scanned area are kept:
 * a table whose cells sit on text-layer text is a vector table, read from the text layer instead.
 */
export function scannedOnly(open: Pick<OpenSet, "layer">, page: number, tables: WorkerScanTable[]): WorkerScanTable[] {
  const layer = open.layer[page - 1] ?? [];
  if (!layer.length) return tables;
  return tables.filter((t) => {
    const b = t.box;
    const inside = layer.filter((l) => l.str.trim() && l.x + l.w / 2 >= b.x && l.x + l.w / 2 <= b.x + b.w && l.y + l.h / 2 >= b.y && l.y + l.h / 2 <= b.y + b.h).length;
    const withText = t.cells.filter((c) => c.text.trim()).length;
    return inside < Math.max(2, withText * 0.3);
  });
}

/** Text tables first, then scanned ones by page: the number K of "[file, p. N, table K]". */
export function scanTableNumber(textTables: number, all: readonly ScanTable[], t: ScanTable): number {
  return textTables + all.indexOf(t) + 1;
}

export class ScanTables {
  private readonly memo = new Map<string, ShaFile>();
  private settingsData: SettingsFile = { kbs: {}, docs: {} };

  constructor(private readonly opts: ScanTablesOptions) {
    const f = this.settingsPath();
    if (f && existsSync(f)) {
      try {
        const body = JSON.parse(readFileSync(f, "utf8")) as Partial<SettingsFile>;
        this.settingsData = { kbs: body.kbs ?? {}, docs: body.docs ?? {} };
      } catch {
        // a broken file: defaults (nothing is sent with defaults)
      }
    }
  }

  private now(): string {
    return (this.opts.now?.() ?? new Date()).toISOString();
  }

  /* ── Storage ── */

  private shaPath(sha: string): string | undefined {
    return this.opts.dir ? join(this.opts.dir, `${sha}.json`) : undefined;
  }

  private settingsPath(): string | undefined {
    return this.opts.dir ? join(this.opts.dir, "settings.json") : undefined;
  }

  private load(sha: string, path = ""): ShaFile {
    const hit = this.memo.get(sha);
    if (hit) return hit;
    const f = this.shaPath(sha);
    let v: ShaFile = { sha, path, pages: {} };
    if (f && existsSync(f)) {
      try {
        v = JSON.parse(readFileSync(f, "utf8")) as ShaFile;
      } catch {
        // read again from the OCR cache
      }
    }
    this.memo.set(sha, v);
    if (this.memo.size > 50) this.memo.delete(this.memo.keys().next().value!);
    return v;
  }

  private save(v: ShaFile): void {
    this.memo.set(v.sha, v);
    const f = this.shaPath(v.sha);
    if (!f) return;
    mkdirSync(this.opts.dir!, { recursive: true });
    writeFileSync(`${f}.part`, JSON.stringify(v));
    renameSync(`${f}.part`, f);
  }

  private saveSettings(): void {
    const f = this.settingsPath();
    if (!f) return;
    mkdirSync(this.opts.dir!, { recursive: true });
    writeFileSync(`${f}.part`, `${JSON.stringify({ version: 1, ...this.settingsData }, null, 2)}\n`);
    renameSync(`${f}.part`, f);
  }

  /** All tables of a file version, by page then index. */
  tablesOf(sha: string): ScanTable[] {
    const v = this.load(sha);
    return Object.keys(v.pages)
      .map(Number)
      .sort((a, b) => a - b)
      .flatMap((p) => [...v.pages[String(p)]!.tables].sort((a, b) => a.index - b.index));
  }

  /**
   * Stage 1 drafts of an OCR'd page. A page already stored keeps its tables (they may be reviewed
   * or verified); a page read again from the OCR cache adds nothing new.
   */
  ingest(open: Pick<OpenSet, "sha" | "set" | "layer">, r: Pick<OcrPage, "page" | "tables">): void {
    if (!r.tables) return;
    const v = this.load(open.sha, open.set.path);
    if (v.pages[String(r.page)]) return;
    v.path = open.set.path;
    v.pages[String(r.page)] = { tables: scannedOnly(open, r.page, r.tables).map((t) => fromWorker(r.page, t)), at: this.now() };
    this.save(v);
  }

  /* ── Listing ── */

  async list(root: string, path: string): Promise<ScanTablesFile> {
    const open = await this.opts.drawings.open(root, path);
    return this.fileView(open);
  }

  private fileView(open: OpenSet): ScanTablesFile {
    const v = this.load(open.sha, open.set.path);
    // Pages OCR'd earlier whose drafts were not stored yet (a cached OCR result with tables).
    let added = false;
    open.pages.forEach((pg, i) => {
      if (!pg.ocr || v.pages[String(i + 1)]) return;
      const r = this.opts.drawings.ocrResult(open, i + 1);
      if (r?.tables) {
        v.pages[String(i + 1)] = { tables: scannedOnly(open, i + 1, r.tables).map((t) => fromWorker(i + 1, t)), at: this.now() };
        added = true;
      }
    });
    if (added) this.save(v);
    const unread = open.pages.flatMap((p, i) => (pageTextSource(p) === "none" ? [i + 1] : []));
    return { path: open.set.path, sha: open.sha, pages: Object.keys(v.pages).map(Number).sort((a, b) => a - b), tables: this.tablesOf(open.sha), unread };
  }

  /** Stage 1 for OCR'd pages without stored tables (OCR read before this version). Local worker only. */
  async detect(root: string, path: string, pages: number[] | undefined, signal?: AbortSignal): Promise<ScanTablesFile> {
    if (!this.opts.worker) throw new ScanTablesError("bad_request", "The knowledge worker is not available in this setup");
    const open = await this.opts.drawings.open(root, path);
    const v = this.load(open.sha, open.set.path);
    const want = (pages?.length ? pages : open.pages.map((_, i) => i + 1)).filter((n) => open.pages[n - 1]?.ocr && !v.pages[String(n)]);
    for (const n of want) {
      if (signal?.aborted) throw new Error("Cancelled");
      const cached = this.opts.drawings.ocrResult(open, n);
      const r = await this.opts.worker.request<{ page: number; tables: WorkerScanTable[] }>("scan_tables", { path: open.file, page: n, ...(cached ? { items: cached.items } : {}) }, signal);
      v.pages[String(n)] = { tables: scannedOnly(open, n, r.tables).map((t) => fromWorker(n, t)), at: this.now() };
      this.save(v);
    }
    return this.fileView(open);
  }

  /* ── Settings ── */

  /** The settings of a base (kbId) or of a document (its own, else its base's, else the defaults). */
  settingsView(projectId: string, q: { path?: string; kbId?: string }): TableSettingsView {
    let source: TableSettingsView["source"] = "default";
    let raw: Partial<TableReadSettings> | undefined;
    let kbId: string | undefined;
    if (q.kbId) {
      raw = this.settingsData.kbs[q.kbId];
      if (raw) source = "knowledge-base";
      kbId = q.kbId;
    } else if (q.path) {
      raw = this.settingsData.docs[docKey(projectId, q.path)];
      if (raw) source = "document";
      else {
        const bases = this.opts.basesWithPath?.(projectId, q.path) ?? [];
        kbId = bases.find((id) => this.settingsData.kbs[id]?.reader) ?? bases.find((id) => this.settingsData.kbs[id]);
        raw = kbId ? this.settingsData.kbs[kbId] : undefined;
        if (raw) source = "knowledge-base";
      }
    }
    return this.view(tableReadSettings(raw), source, kbId);
  }

  private view(settings: TableReadSettings, source: TableSettingsView["source"], kbId?: string): TableSettingsView {
    const acc = settings.reader ? this.opts.providers?.account(settings.reader.accountId) : undefined;
    const host = hostOf(acc?.baseUrl);
    const where = acc?.where;
    const cloud = !!settings.reader && !isLocalWhere(where);
    const needsConsent = settings.enabled && cloud && (!settings.consent || settings.consent.host !== (host ?? acc?.label ?? ""));
    return { settings, source, ...(kbId ? { kbId } : {}), ...(where ? { where } : {}), ...(host ? { host } : {}), ...(needsConsent ? { needsConsent } : {}) };
  }

  /**
   * Saves the settings of a base or document. Turning on a cloud reader needs `consent` (the user
   * saw "Page images leave this PC" with the host); the consent is stored with that host.
   */
  async setSettings(projectId: string, scope: { kbId: string } | { path: string }, input: Partial<TableReadSettings>, consent?: boolean): Promise<TableSettingsView> {
    const key = "kbId" in scope ? scope.kbId : docKey(projectId, scope.path);
    const bucket = "kbId" in scope ? this.settingsData.kbs : this.settingsData.docs;
    const before = tableReadSettings(bucket[key]);
    const next: TableReadSettings = { ...before, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
    if (input.reader === null) next.enabled = false;
    if (next.reader) {
      const acc = this.opts.providers?.account(next.reader.accountId);
      if (!acc) throw new ScanTablesError("bad_request", "Unknown model account. Pick the table reader from the list.");
      const m = await this.modelInfo(next.reader.accountId, next.reader.model);
      if (m && !m.images) throw new ScanTablesError("bad_request", `${next.reader.model} does not take images. Pick a model with image input.`);
      const host = hostOf(acc.baseUrl) ?? acc.label;
      const cloud = !isLocalWhere(acc.where);
      if (next.enabled && cloud) {
        if (consent) next.consent = { host, at: this.now() };
        else if (next.consent?.host !== host) {
          throw new ScanTablesError("consent_required", `Page images leave this PC: table crops go to ${host}. Confirm to turn the table reader on.`);
        }
      }
      if (!cloud) delete next.consent;
    } else {
      delete next.consent;
    }
    bucket[key] = next;
    this.saveSettings();
    return "kbId" in scope ? this.settingsView(projectId, { kbId: scope.kbId }) : this.settingsView(projectId, { path: scope.path });
  }

  /** The base settings used to chunk (threshold, drafts searchable). */
  kbSettings(kbId: string): TableReadSettings {
    return tableReadSettings(this.settingsData.kbs[kbId]);
  }

  /* ── Readers: models with image input from the live lists ── */

  private async modelInfo(accountId: string, model: string): Promise<{ images: boolean } | undefined> {
    const adapter = this.opts.providers?.get(accountId);
    if (!adapter) return undefined;
    let list: ModelInfo[];
    try {
      list = await adapter.listModels();
    } catch {
      return undefined; // the server is off: checked again when a run starts
    }
    const m = list.find((x) => x.id === model);
    if (!m) return undefined;
    return { images: await this.takesImages(accountId, m) };
  }

  private async takesImages(accountId: string, m: ModelInfo): Promise<boolean> {
    if (supportsImages(m)) return true;
    const probe = (this.opts.providers?.get(accountId) as { visionOf?: (model: string) => Promise<boolean | undefined> } | undefined)?.visionOf;
    return probe ? (await probe(m.id).catch(() => undefined)) === true : false;
  }

  async readers(): Promise<{ accountId: string; label: string; where?: "this-pc" | "lan" | "cloud"; host?: string; models: ModelInfo[]; error?: string }[]> {
    const reg = this.opts.providers;
    if (!reg) return [];
    return Promise.all(
      reg.list().filter((a) => a.kind !== "mock").map(async (a) => {
        const host = hostOf(a.baseUrl);
        const base = { accountId: a.id, label: a.label, ...(a.where ? { where: a.where } : {}), ...(host ? { host } : {}) };
        try {
          const all = await reg.get(a.id)!.listModels();
          const models: ModelInfo[] = [];
          for (const m of all.slice(0, 200)) if (await this.takesImages(a.id, m)) models.push(m);
          return { ...base, models };
        } catch (err) {
          return { ...base, models: [], error: err instanceof Error ? err.message : String(err) };
        }
      }),
    );
  }

  /* ── Stage 2 ── */

  private pick(all: ScanTable[], ids: string[] | undefined, s: TableReadSettings): { chosen: ScanTable[]; skipped: number } {
    const wanted = ids?.length ? all.filter((t) => ids.includes(t.id)) : all.filter((t) => t.status === "draft" && t.method === "ocr");
    const chosen: ScanTable[] = [];
    const pages = new Set<number>();
    for (const t of wanted) {
      if (t.status === "rejected") continue;
      if (chosen.length >= s.maxTables) break;
      if (!pages.has(t.page) && pages.size >= s.maxPages) continue;
      pages.add(t.page);
      chosen.push(t);
    }
    return { chosen, skipped: wanted.filter((t) => t.status !== "rejected").length - chosen.length };
  }

  private blocked(view: TableSettingsView): string | undefined {
    const s = view.settings;
    if (!s.reader) return "No table reader model is chosen for this document or its knowledge base.";
    if (!s.enabled) return "The table reader is off for this document. Turn it on first; nothing is sent before that.";
    if (!this.opts.providers?.get(s.reader.accountId)) return "The table reader's model account is not connected.";
    if (view.needsConsent) return `Page images would leave this PC for ${view.host ?? "a cloud server"}. Turn the reader on again and confirm.`;
    return undefined;
  }

  async plan(root: string, projectId: string, path: string, ids?: string[]): Promise<ScanVerifyPlan> {
    const open = await this.opts.drawings.open(root, path);
    const view = this.settingsView(projectId, { path: open.set.path });
    const s = view.settings;
    const { chosen, skipped } = this.pick(this.fileView(open).tables, ids, s);
    const kind = s.reader ? this.opts.providers?.account(s.reader.accountId)?.kind : undefined;
    const lim = imageLimits(kind);
    const blocked = this.blocked(view);
    return {
      tables: chosen.length,
      pages: new Set(chosen.map((t) => t.page)).size,
      skipped,
      estTokens: chosen.reduce((sum, t) => sum + estimateTableTokens(t, lim.maxSide), 0),
      reader: s.reader,
      ...(view.where ? { where: view.where } : {}),
      ...(view.host ? { host: view.host } : {}),
      ...(blocked ? { blocked } : {}),
      ids: chosen.map((t) => t.id),
    };
  }

  /** Runs stage 2 on the chosen tables (all drafts not yet checked when none are named), within the limits. */
  async verify(root: string, projectId: string, path: string, ids: string[] | undefined, signal?: AbortSignal): Promise<ScanVerifyResult> {
    const open = await this.opts.drawings.open(root, path);
    const view = this.settingsView(projectId, { path: open.set.path });
    const why = this.blocked(view);
    if (why) throw new ScanTablesError(view.needsConsent ? "consent_required" : "bad_request", why);
    if (!this.opts.worker) throw new ScanTablesError("bad_request", "The knowledge worker is not available in this setup");
    const reader = view.settings.reader!;
    const reg = this.opts.providers!;
    const acc = reg.account(reader.accountId);
    const lim = imageLimits(acc?.kind);
    const v = this.load(open.sha, open.set.path);
    this.fileView(open);
    const { chosen } = this.pick(this.tablesOf(open.sha), ids, view.settings);
    const out: ScanVerifyResult = { verified: 0, changedCells: 0, invalid: 0, failed: 0, notes: [], file: this.fileView(open) };
    for (const t of chosen) {
      if (signal?.aborted) throw new Error("Cancelled");
      const info = { accountId: reader.accountId, model: reader.model, at: this.now() };
      let next: ScanTable;
      try {
        const img = await this.opts.worker.request<{ mediaType: string; data: string }>("table_crop", { path: open.file, page: t.page, box: t.box, max_side: lim.maxSide, max_bytes: lim.maxBytes }, signal);
        const req = verifyRequest(t, img, reader.model, Math.min(16_000, 400 + t.cells.length * 80));
        const { text, usage, error } = await collect(reg.chat(reader.accountId, { ...req, ...(signal ? { signal } : {}) }, "background"));
        if (error) throw new Error(error);
        const parsed = parseVerifyAnswer(text);
        const withUsage = usage ? { ...info, tokens: usage } : info;
        if (parsed.ok) {
          next = mergeVerify(t, parsed.value, withUsage);
          out.changedCells += next.verify!.changed;
          out.verified++;
        } else {
          next = keepDraft(t, withUsage, `The model's answer was not valid: ${parsed.error}. The OCR draft is kept.`);
          out.invalid++;
          out.notes.push(`Table ${t.id}: ${next.verify!.note}`);
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        next = keepDraft(t, info, `The model could not be reached: ${msg.slice(0, 200)}`);
        out.failed++;
        out.notes.push(`Table ${t.id}: ${msg.slice(0, 200)}`);
      }
      this.replace(v, next);
    }
    if (chosen.length) this.opts.onChanged?.(projectId, open.set.path);
    out.file = this.fileView(open);
    return out;
  }

  private replace(v: ShaFile, t: ScanTable): void {
    const entry = v.pages[String(t.page)];
    if (!entry) return;
    entry.tables = entry.tables.map((x) => (x.id === t.id ? t : x));
    this.save(v);
  }

  /* ── Review ── */

  async review(root: string, projectId: string, path: string, id: string, action: "accept" | "reject" | "draft" | "edit", cell?: { r: number; c: number; text: string }): Promise<ScanTablesFile> {
    const open = await this.opts.drawings.open(root, path);
    this.fileView(open);
    const v = this.load(open.sha, open.set.path);
    const t = this.tablesOf(open.sha).find((x) => x.id === id);
    if (!t) throw new ScanTablesError("not_found", `No table ${id} in ${open.set.path}`);
    let next: ScanTable = { ...t, reviewedAt: this.now() };
    if (action === "edit") {
      if (!cell) throw new ScanTablesError("bad_request", "cell is required to edit");
      const target = t.cells.find((c) => c.r === cell.r && c.c === cell.c);
      if (!target) throw new ScanTablesError("bad_request", `No cell at row ${cell.r}, column ${cell.c}`);
      const cells: ScanCell[] = t.cells.map((c) => (c === target ? { ...c, text: cell.text, alt: c.alt ?? c.text, changed: "user", conf: 1, agreed: false } : c));
      next = { ...next, cells, confidence: scanTableConfidence(cells, t.detection === "borderless") };
    } else {
      next.status = action === "accept" ? "accepted" : action === "reject" ? "rejected" : "draft";
    }
    this.replace(v, next);
    this.opts.onChanged?.(projectId, open.set.path);
    return this.fileView(open);
  }

  async exportCsv(root: string, path: string, id: string): Promise<{ name: string; mediaType: string; text: string }> {
    const open = await this.opts.drawings.open(root, path);
    const t = this.fileView(open).tables.find((x) => x.id === id);
    if (!t) throw new ScanTablesError("not_found", `No table ${id} in ${open.set.path}`);
    const base = (open.set.path.split("/").pop() ?? "table").replace(/\.pdf$/i, "");
    // A byte order mark, so Excel opens Vietnamese text as UTF-8.
    return { name: `${base} p${t.page} table ${t.index}.csv`, mediaType: "text/csv", text: `﻿${csvTable(scanTableRows(t))}` };
  }

  /* ── Knowledge chunks ── */

  /** Whether a table becomes a knowledge chunk, and as what. */
  static chunkKind(t: ScanTable, s: TableReadSettings): "table" | "draft" | undefined {
    if (t.status === "rejected") return undefined;
    if (t.status === "accepted" || t.confidence >= s.threshold) return "table";
    return s.draftsSearchable ? "draft" : undefined;
  }

  /** Scanned tables as chunks after the text-layer tables, numbered on from them. */
  chunks(sha: string, kbId: string, title: string, s: ChunkSettings, firstOrdinal: number, numberFrom: number): Chunk[] {
    const set = this.kbSettings(kbId);
    const all = this.tablesOf(sha);
    const out: Chunk[] = [];
    const maxC = s.maxTokens * 4;
    all.forEach((t, i) => {
      const kind = ScanTables.chunkKind(t, set);
      if (!kind) return;
      const n = numberFrom + i + 1;
      const how = t.method === "ocr+ai" ? "scanned, OCR + AI" : "scanned, OCR";
      const heading = `${title} > Table ${n} (p. ${t.page}, ${kind === "draft" ? "draft, " : ""}${how})`;
      const rows = scanTableRows(t);
      const head = rows.slice(0, Math.max(1, t.headerRows));
      const body = rows.slice(head.length);
      const prefix = kind === "draft" ? "[draft] " : "";
      let part: string[][] = [];
      const flush = () => {
        const text = `${prefix}${markdownTable([...head, ...part])}`;
        out.push({ ordinal: firstOrdinal + out.length, page: t.page, heading, text, tokens: tokensOf(text), box: t.box as SheetBox, range: `table ${n}` });
        part = [];
      };
      for (const r of body) {
        if (part.length && markdownTable([...head, ...part, r]).length > maxC) flush();
        part.push(r);
      }
      flush();
    });
    return out;
  }
}

/** Text and token use of a streamed answer. */
async function collect(stream: AsyncIterable<StreamEvent>): Promise<{ text: string; usage?: { input: number; output: number }; error?: string }> {
  let text = "";
  let usage: { input: number; output: number } | undefined;
  for await (const ev of stream) {
    if (ev.type === "text_delta") text += ev.text;
    else if (ev.type === "usage") usage = { input: ev.inputTokens, output: ev.outputTokens };
    else if (ev.type === "error") return { text, ...(usage ? { usage } : {}), error: ev.message };
  }
  return { text, ...(usage ? { usage } : {}) };
}
