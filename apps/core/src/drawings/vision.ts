/**
 * Vision OCR of whole pages and title blocks (docs/architecture.md 2.7 step 3, 8.1): the "Page
 * reader model" per project, its consent, the strict request and answer, the cache and the runs.
 *
 * - The reader is a model from the live lists that takes images (tables/readers.ts); no model id
 *   in the code. Nothing is sent before the user turns it on for the project. A reader on this PC
 *   or the office network runs without asking; a cloud reader only after the user agreed that page
 *   images leave this PC for its host. The consent is stored with that host and is void when the
 *   account's host changes (the same rule as the table reader, tables/scan.ts).
 * - The worker renders the page (or the title block strip) with the scanned-table crop path
 *   (`table_crop`), clamped to the provider's image limits; one image per request; at background
 *   priority through the inference queue (4.5). Each run is capped by the page limit, shown first
 *   with its estimated tokens (and cost when the model has a price), and stops when the run token
 *   or cost budget of Run guards is used up.
 * - Answers are cached by the file's content hash, page, mode and model in
 *   <data>/vision-ocr/<sha256>/, and applied to the drawing index as text of source "vision", so
 *   drawings.find, page_text, sheets, register and the knowledge base read it like OCR text.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  costOf,
  isLocalWhere,
  pageReadSettings,
  priceFor,
  VISION_FIELDS,
  type ChatRequest,
  type GuardSettings,
  type PageReaderView,
  type PageReadSettings,
  type PriceTable,
  type SheetBox,
  type VisionMode,
  type VisionPageRead,
  type VisionPlan,
  type VisionReadResult,
} from "@t3lab/protocol";
import { z } from "zod";
import type { ProviderRegistry } from "../providers/registry.js";
import { hostOf, readerModel } from "../tables/readers.js";
import { collect } from "../tables/scan.js";
import { imageLimits } from "../tables/verify.js";
import type { DrawingIndex, OpenSet } from "./index.js";
import { pageLines } from "./sheets.js";

export class PageReaderError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "consent_required", message: string) {
    super(message);
  }
}

/** The knowledge worker calls the reader makes (`table_crop` renders any box of a page). */
export interface PageImageWorker {
  request<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
}

export interface PageReaderOptions {
  drawings: DrawingIndex;
  worker?: PageImageWorker;
  providers?: ProviderRegistry;
  /** <data>/vision-ocr; without it everything lives in memory (tests). */
  dir?: string;
  /** Run guards: the token and cost budget of one run apply to a reading run too. */
  guards?: () => Pick<GuardSettings, "budgetTokens" | "budgetCost" | "disabledAccounts">;
  /** The user's model prices, for the estimate and the cost budget. */
  prices?: () => PriceTable;
  /** Pages got vision text: the knowledge base reads the document again. */
  onChanged?: (projectId: string, path: string) => void;
  now?: () => Date;
}

/* ── The strict answer ── */

const Field = z.string().max(300).optional();
export const VisionAnswerSchema = z.object({
  lines: z.array(z.object({ text: z.string().max(4000), handwritten: z.boolean().default(false) })).max(5000),
  titleBlock: z.object(Object.fromEntries(VISION_FIELDS.map((f) => [f, Field])) as Record<(typeof VISION_FIELDS)[number], typeof Field>).default({}),
  notes: z.string().max(2000).optional(),
});
export type VisionAnswer = z.infer<typeof VisionAnswerSchema>;

const FIELD_HELP: Record<(typeof VISION_FIELDS)[number], string> = {
  number: "sheet or drawing number, e.g. A-101 or KT-01",
  name: "sheet or drawing title",
  revision: "current revision, e.g. C or P02",
  project: "project name",
  projectNo: "project or job number",
  client: "client or owner",
  scale: "scale, e.g. 1:100",
  date: "issue date as printed",
  drawnBy: "drawn by",
  checkedBy: "checked by",
  approvedBy: "approved by",
  status: "status or stage",
  size: "paper size, e.g. A1",
};

/** The JSON schema the model is asked to follow (sent as text: not every API takes a schema). */
export const VISION_JSON_SCHEMA = {
  type: "object",
  required: ["lines", "titleBlock"],
  additionalProperties: false,
  properties: {
    lines: {
      type: "array",
      description: "the text in reading order, one entry per printed or written line",
      items: {
        type: "object",
        required: ["text", "handwritten"],
        additionalProperties: false,
        properties: { text: { type: "string", description: "exactly as written" }, handwritten: { type: "boolean", description: "true for text written by hand" } },
      },
    },
    titleBlock: {
      type: "object",
      additionalProperties: false,
      description: "fields printed in the title block; leave out any you cannot see",
      properties: Object.fromEntries(VISION_FIELDS.map((f) => [f, { type: "string", description: FIELD_HELP[f] }])),
    },
    notes: { type: "string" },
  },
} as const;

const RULES =
  "Copy text exactly as written: keep Vietnamese diacritics, units, symbols (x, ×, ², Ø) and number formats like 16,2. Do not translate, do not describe the drawing, and do not guess text you cannot read: leave it out. Mark every line written by hand (mark-ups, notes, a signature with a name) with handwritten: true.";

const SYSTEM: Record<VisionMode, string> = {
  page: [
    "You read a scanned drawing or document page for a search index.",
    "Give all text on the page in reading order: top to bottom and left to right, each column, box, table row or note block in turn, the title block last. One entry per line of text.",
    RULES,
    "If the page has a title block, also fill titleBlock with the fields printed in it.",
    `Answer with one JSON object only, no prose and no code fence, following this JSON schema: ${JSON.stringify(VISION_JSON_SCHEMA)}`,
  ].join("\n"),
  "title-block": [
    "The image is the right part of a drawing sheet, where the title block usually is.",
    "Fill titleBlock with the fields printed in the title block: the value next to or under each label, not the label. Leave out fields that are not on the sheet.",
    "In lines give the text of the title block in reading order, one entry per line.",
    RULES,
    `Answer with one JSON object only, no prose and no code fence, following this JSON schema: ${JSON.stringify(VISION_JSON_SCHEMA)}`,
  ].join("\n"),
};

export function visionRequest(mode: VisionMode, page: number, image: { mediaType: string; data: string }, model: string, maxOutputTokens: number): ChatRequest {
  const text = mode === "page" ? `Page ${page}: read all text.` : `Page ${page}: read the title block.`;
  return {
    model,
    maxOutputTokens,
    messages: [
      { role: "system", parts: [{ type: "text", text: SYSTEM[mode] }] },
      { role: "user", parts: [{ type: "text", text }, { type: "image", mediaType: image.mediaType, data: image.data }] },
    ],
  };
}

/** Strict: one JSON object of the schema (a code fence around it is tolerated). */
export function parseVisionAnswer(raw: string): { ok: true; value: VisionAnswer } | { ok: false; error: string } {
  let s = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  if (fence) s = fence[1]!.trim();
  let json: unknown;
  try {
    json = JSON.parse(s);
  } catch (err) {
    return { ok: false, error: `not JSON (${err instanceof Error ? err.message.slice(0, 80) : "parse error"})` };
  }
  const p = VisionAnswerSchema.safeParse(json);
  if (!p.success) return { ok: false, error: `does not follow the schema (${p.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")})` };
  return { ok: true, value: p.data };
}

/** The title block strip: the bounding box of the places titleBlockItems looks (bottom right corner, right edge strip). */
export function titleBlockBox(width: number, height: number): SheetBox {
  return { x: width * 0.6, y: 0, w: width * 0.4, h: height };
}

/** Rough tokens of one page read: the image (about w x h / 750 at the size sent), the instructions and the answer. */
export function estimatePageTokens(box: Pick<SheetBox, "w" | "h">, maxSide: number, mode: VisionMode, textChars = 0): { input: number; output: number } {
  const scale = Math.min(200 / 72, maxSide / Math.max(1, box.w, box.h));
  const img = Math.ceil((box.w * scale * box.h * scale) / 750);
  const output = mode === "page" ? Math.max(800, Math.ceil((textChars / 4) * 1.3) + 200) : 300;
  return { input: img + 900, output };
}

const clean = (s: string | undefined) => s?.replace(/\s+/g, " ").trim() || undefined;

/* ── The store and runs ── */

interface ShaIndex {
  /** "<page>:<mode>" → the file of the answer in use. */
  active: Record<string, string>;
}

interface SettingsFile {
  projects: Record<string, Partial<PageReadSettings>>;
}

const modelKey = (accountId: string, model: string) => createHash("sha256").update(`${accountId}\n${model}`).digest("hex").slice(0, 12);
const fileOf = (page: number, mode: VisionMode, accountId: string, model: string) => `p${page}-${mode}-${modelKey(accountId, model)}.json`;

export class PageReader {
  private settingsData: SettingsFile = { projects: {} };
  /** Answers and indexes by sha (memory for tests, a read-through cache otherwise). */
  private readonly memo = new Map<string, { index: ShaIndex; files: Map<string, VisionPageRead> }>();

  constructor(private readonly opts: PageReaderOptions) {
    const f = this.settingsPath();
    if (f && existsSync(f)) {
      try {
        const body = JSON.parse(readFileSync(f, "utf8")) as Partial<SettingsFile>;
        this.settingsData = { projects: body.projects ?? {} };
      } catch {
        // a broken file: defaults (nothing is sent with defaults)
      }
    }
    opts.drawings.visionOf = (sha) => this.stored(sha);
  }

  private now(): string {
    return (this.opts.now?.() ?? new Date()).toISOString();
  }

  private settingsPath(): string | undefined {
    return this.opts.dir ? join(this.opts.dir, "settings.json") : undefined;
  }

  private saveSettings(): void {
    const f = this.settingsPath();
    if (!f) return;
    mkdirSync(this.opts.dir!, { recursive: true });
    writeFileSync(`${f}.part`, `${JSON.stringify({ version: 1, ...this.settingsData }, null, 2)}\n`);
    renameSync(`${f}.part`, f);
  }

  /* ── Cache by content hash, page, mode and model ── */

  private shaEntry(sha: string): { index: ShaIndex; files: Map<string, VisionPageRead> } {
    let e = this.memo.get(sha);
    if (e) return e;
    e = { index: { active: {} }, files: new Map() };
    if (this.opts.dir) {
      try {
        e.index = JSON.parse(readFileSync(join(this.opts.dir, sha, "index.json"), "utf8")) as ShaIndex;
      } catch {
        // nothing read yet
      }
    }
    this.memo.set(sha, e);
    if (this.memo.size > 50) this.memo.delete(this.memo.keys().next().value!);
    return e;
  }

  private readFile(sha: string, name: string): VisionPageRead | undefined {
    const e = this.shaEntry(sha);
    const hit = e.files.get(name);
    if (hit || !this.opts.dir) return hit;
    try {
      const v = JSON.parse(readFileSync(join(this.opts.dir, sha, name), "utf8")) as VisionPageRead;
      e.files.set(name, v);
      return v;
    } catch {
      return undefined;
    }
  }

  /** The answers in use for a file version (what the drawing index applies when the set opens). */
  stored(sha: string): VisionPageRead[] {
    const e = this.shaEntry(sha);
    return Object.values(e.index.active).flatMap((name) => this.readFile(sha, name) ?? []);
  }

  /** A cached answer of this model for this page and mode. */
  cached(sha: string, page: number, mode: VisionMode, accountId: string, model: string): VisionPageRead | undefined {
    return this.readFile(sha, fileOf(page, mode, accountId, model));
  }

  private store(sha: string, r: VisionPageRead): void {
    const e = this.shaEntry(sha);
    const name = fileOf(r.page, r.mode, r.accountId, r.model);
    e.files.set(name, r);
    e.index.active[`${r.page}:${r.mode}`] = name;
    if (!this.opts.dir) return;
    const dir = join(this.opts.dir, sha);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.part`), JSON.stringify(r));
    renameSync(join(dir, `${name}.part`), join(dir, name));
    writeFileSync(join(dir, "index.json.part"), JSON.stringify(e.index));
    renameSync(join(dir, "index.json.part"), join(dir, "index.json"));
  }

  private activate(open: OpenSet, r: VisionPageRead): void {
    const e = this.shaEntry(open.sha);
    const name = fileOf(r.page, r.mode, r.accountId, r.model);
    if (e.index.active[`${r.page}:${r.mode}`] !== name) this.store(open.sha, r);
    this.opts.drawings.setVision(open, r);
  }

  /* ── Settings and consent ── */

  settingsView(projectId: string): PageReaderView {
    const settings = pageReadSettings(this.settingsData.projects[projectId]);
    const acc = settings.reader ? this.opts.providers?.account(settings.reader.accountId) : undefined;
    const host = hostOf(acc?.baseUrl);
    const where = acc?.where;
    const cloud = !!settings.reader && !isLocalWhere(where);
    const needsConsent = settings.enabled && cloud && (!settings.consent || settings.consent.host !== (host ?? acc?.label ?? ""));
    return { settings, ...(where ? { where } : {}), ...(host ? { host } : {}), ...(needsConsent ? { needsConsent } : {}) };
  }

  /**
   * Saves a project's page reader. Turning on a cloud reader needs `consent` (the user saw "Page
   * images leave this PC" with the host); the consent is stored with that host.
   */
  async setSettings(projectId: string, input: Partial<PageReadSettings>, consent?: boolean): Promise<PageReaderView> {
    const before = pageReadSettings(this.settingsData.projects[projectId]);
    const next: PageReadSettings = { ...before, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
    if (input.reader === null) next.enabled = false;
    if (next.reader) {
      const acc = this.opts.providers?.account(next.reader.accountId);
      if (!acc) throw new PageReaderError("bad_request", "Unknown model account. Pick the page reader from the list.");
      const m = await readerModel(this.opts.providers, next.reader.accountId, next.reader.model);
      if (m && !m.images) throw new PageReaderError("bad_request", `${next.reader.model} does not take images. Pick a model with image input.`);
      const host = hostOf(acc.baseUrl) ?? acc.label;
      const cloud = !isLocalWhere(acc.where);
      if (next.enabled && cloud) {
        if (consent) next.consent = { host, at: this.now() };
        else if (next.consent?.host !== host) throw new PageReaderError("consent_required", `Page images leave this PC: pages go to ${host}. Confirm to turn the page reader on.`);
      }
      if (!cloud) delete next.consent;
    } else {
      delete next.consent;
    }
    this.settingsData.projects[projectId] = next;
    this.saveSettings();
    return this.settingsView(projectId);
  }

  private blocked(view: PageReaderView): string | undefined {
    const s = view.settings;
    if (!s.reader) return "No page reader model is chosen for this project.";
    if (!s.enabled) return "The page reader is off for this project. Turn it on first; nothing is sent before that.";
    if (!this.opts.providers?.get(s.reader.accountId)) return "The page reader's model account is not connected.";
    if (view.needsConsent) return `Page images would leave this PC for ${view.host ?? "a cloud server"}. Turn the reader on again and confirm.`;
    return undefined;
  }

  /* ── Plan and run ── */

  /** Pages a run looks at: the ones named, or all scans without text (page) / sheets without number or title (title-block). */
  private wanted(open: OpenSet, mode: VisionMode, pages: number[] | undefined): number[] {
    if (pages?.length) {
      for (const n of pages) if (n < 1 || n > open.set.pages) throw new PageReaderError("bad_request", `${open.set.path} has ${open.set.pages} pages`);
      return [...new Set(pages)].sort((a, b) => a - b);
    }
    return open.set.sheets.filter((s) => (mode === "page" ? s.text === "none" : !s.number || !s.name)).map((s) => s.page);
  }

  private box(open: OpenSet, page: number, mode: VisionMode): SheetBox {
    const p = open.pages[page - 1]!;
    return mode === "page" ? { x: 0, y: 0, w: p.width, h: p.height } : titleBlockBox(p.width, p.height);
  }

  async plan(root: string, projectId: string, path: string, mode: VisionMode, pages?: number[]): Promise<VisionPlan> {
    const open = await this.opts.drawings.open(root, path);
    return (await this.planFor(open, projectId, mode, pages)).plan;
  }

  private async planFor(open: OpenSet, projectId: string, mode: VisionMode, pages: number[] | undefined) {
    const view = this.settingsView(projectId);
    const s = view.settings;
    const want = this.wanted(open, mode, pages);
    const reader = s.reader;
    const cached = reader ? want.filter((n) => this.cached(open.sha, n, mode, reader.accountId, reader.model)) : [];
    const toSend = want.filter((n) => !cached.includes(n));
    const send = toSend.slice(0, s.maxPages);
    const acc = reader ? this.opts.providers?.account(reader.accountId) : undefined;
    const lim = imageLimits(acc?.kind);
    const per = send.map((n) => estimatePageTokens(this.box(open, n, mode), lim.maxSide, mode, pageLines(open.pages[n - 1]!).reduce((sum, l) => sum + l.text.length, 0)));
    const tokIn = per.reduce((a, t) => a + t.input, 0);
    const tokOut = per.reduce((a, t) => a + t.output, 0);
    let blocked = this.blocked(view);
    const model = !blocked && reader && send.length ? await readerModel(this.opts.providers, reader.accountId, reader.model) : undefined;
    if (!blocked && model) {
      if (!model.images) blocked = `${reader!.model} does not take images. Pick a model with image input.`;
      else if (model.maxImages === 0) blocked = `${reader!.model} takes no images in one request.`;
      else {
        const biggest = Math.max(...per.map((t) => t.input + t.output));
        if (model.contextWindow && biggest > model.contextWindow) blocked = `One page needs about ${biggest} tokens; ${reader!.model} reads ${model.contextWindow}. Pick a model with a larger window.`;
      }
    }
    const price = reader && this.opts.prices ? priceFor(this.opts.prices(), reader.accountId, reader.model) : undefined;
    const plan: VisionPlan = {
      mode,
      pages: send,
      cached,
      skipped: toSend.length - send.length,
      estTokens: tokIn + tokOut,
      ...(price ? { estCost: { value: costOf(price, tokIn, tokOut), currency: this.opts.prices!().currency } } : {}),
      maxSide: lim.maxSide,
      reader,
      ...(view.where ? { where: view.where } : {}),
      ...(view.host ? { host: view.host } : {}),
      ...(blocked ? { blocked } : {}),
    };
    return { plan, view, model, lim };
  }

  /** Reads the planned pages with the page reader model; cached pages are applied without sending anything. */
  async read(root: string, projectId: string, path: string, mode: VisionMode, pages: number[] | undefined, signal?: AbortSignal): Promise<VisionReadResult> {
    const open = await this.opts.drawings.open(root, path);
    const { plan, view, model, lim } = await this.planFor(open, projectId, mode, pages);
    if (plan.blocked) throw new PageReaderError(view.needsConsent ? "consent_required" : "bad_request", plan.blocked);
    const reader = plan.reader!;
    const out: VisionReadResult = { mode, read: 0, cached: 0, invalid: 0, failed: 0, tokens: { input: 0, output: 0 }, notes: [], set: open.set };
    for (const n of plan.cached) {
      this.activate(open, this.cached(open.sha, n, mode, reader.accountId, reader.model)!);
      out.cached++;
    }
    if (plan.pages.length && !this.opts.worker) throw new PageReaderError("bad_request", "The knowledge worker is not available in this setup");
    const reg = this.opts.providers!;
    const guards = this.opts.guards?.();
    const budgeted = guards && !guards.disabledAccounts.includes(reader.accountId);
    const price = this.opts.prices ? priceFor(this.opts.prices(), reader.accountId, reader.model) : undefined;
    const maxOut = Math.min(model?.maxOutput ?? 8192, mode === "page" ? 8192 : 2048);
    for (const n of plan.pages) {
      if (signal?.aborted) throw new Error("Cancelled");
      if (budgeted && guards.budgetTokens && out.tokens.input + out.tokens.output >= guards.budgetTokens) {
        out.stopped = `Stopped before page ${n}: the run token budget (${guards.budgetTokens}) is used up (Settings → Run guards).`;
        break;
      }
      if (budgeted && guards.budgetCost && price && costOf(price, out.tokens.input, out.tokens.output) >= guards.budgetCost) {
        out.stopped = `Stopped before page ${n}: the run cost budget is used up (Settings → Run guards).`;
        break;
      }
      try {
        const img = await this.opts.worker!.request<{ mediaType: string; data: string }>("table_crop", { path: open.file, page: n, box: this.box(open, n, mode), max_side: lim.maxSide, max_bytes: lim.maxBytes }, signal);
        const { text, usage, error } = await collect(reg.chat(reader.accountId, { ...visionRequest(mode, n, img, reader.model, maxOut), ...(signal ? { signal } : {}) }, "background"));
        if (error) throw new Error(error);
        if (usage) {
          out.tokens.input += usage.input;
          out.tokens.output += usage.output;
        }
        const parsed = parseVisionAnswer(text);
        if (!parsed.ok) {
          out.invalid++;
          out.notes.push(`Page ${n}: the model's answer was not valid (${parsed.error}); nothing was stored.`);
          continue;
        }
        const fields = Object.fromEntries(VISION_FIELDS.flatMap((f) => {
          const v = clean(parsed.value.titleBlock[f]);
          return v ? [[f, v]] : [];
        }));
        const r: VisionPageRead = {
          page: n,
          mode,
          accountId: reader.accountId,
          model: reader.model,
          at: this.now(),
          lines: parsed.value.lines.flatMap((l) => (clean(l.text) ? [{ text: clean(l.text)!, ...(l.handwritten ? { handwritten: true } : {}) }] : [])),
          fields,
          ...(clean(parsed.value.notes) ? { notes: clean(parsed.value.notes)! } : {}),
          ...(usage ? { tokens: usage } : {}),
        };
        this.store(open.sha, r);
        this.opts.drawings.setVision(open, r);
        out.read++;
      } catch (err) {
        if (signal?.aborted) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        out.failed++;
        out.notes.push(`Page ${n}: ${msg.slice(0, 200)}`);
      }
    }
    if (out.read || out.cached) this.opts.onChanged?.(projectId, open.set.path);
    out.set = open.set;
    return out;
  }
}
