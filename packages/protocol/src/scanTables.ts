/**
 * Tables on scanned pages (docs/architecture.md 8.1 "Scanned tables"), in three stages, each
 * stored with its method and confidence:
 *
 * 1. `ocr`: the knowledge worker finds the cell grid (ruling lines, or whitespace for borderless
 *    tables) and fills it with RapidOCR text when a page is OCR'd. Local, free, offline.
 * 2. `ocr+ai`: on the user's choice, a "Table reader model" (image input, from the live provider
 *    lists) checks each draft against the cropped table image. A local model runs without asking;
 *    a cloud model only after the user agreed that page images leave this PC for its host.
 * 3. Review: the user edits cells, accepts or rejects a table. Accepted tables, and drafts above
 *    the confidence threshold, become knowledge chunks.
 */
import { z } from "zod";
import type { SheetBox } from "./drawings.js";
import type { ModelInfo } from "./provider.js";

export type ScanTableMethod = "text-layer" | "ocr" | "ocr+ai";
export type ScanTableStatus = "draft" | "accepted" | "rejected";

export interface ScanCell {
  r: number;
  c: number;
  rs: number;
  cs: number;
  text: string;
  /** 0..1: OCR score x share of the text box inside the cell; raised when the model agrees. */
  conf: number;
  /** PDF points of the page as shown. */
  box?: SheetBox;
  rotated?: boolean;
  /** ai: the model changed the text (the OCR text is in `alt`); user: edited in review. */
  changed?: "ai" | "user";
  /** The OCR text before a model or user change. */
  alt?: string;
  /** The model's reason for a change. */
  reason?: string;
  /** The model read the same text: confidence went up. */
  agreed?: boolean;
}

export interface ScanVerifyInfo {
  accountId: string;
  model: string;
  at: string;
  ok: boolean;
  /** Cells the model changed. */
  changed: number;
  /** Why the draft was kept, or what else the model said (for example a new grid). */
  note?: string;
  tokens?: { input: number; output: number };
}

export interface ScanTable {
  /** "p<page>-t<index>": stable for one file version. */
  id: string;
  page: number;
  /** 1-based within the page. */
  index: number;
  box: SheetBox;
  rows: number;
  cols: number;
  headerRows: number;
  detection: "ruled" | "borderless";
  /** 90 when the table was scanned sideways. */
  rotated: number;
  skew: number;
  method: Exclude<ScanTableMethod, "text-layer">;
  confidence: number;
  status: ScanTableStatus;
  cells: ScanCell[];
  verify?: ScanVerifyInfo;
  /** When the user last accepted, rejected or edited it. */
  reviewedAt?: string;
}

/** Stage 1 output of the worker for one page (before the Core adds id, method and status). */
export type WorkerScanTable = Omit<ScanTable, "id" | "page" | "method" | "status" | "verify" | "reviewedAt">;

export interface ScanTablesFile {
  path: string;
  sha: string;
  /** Pages read with OCR (tables found or not). */
  pages: number[];
  tables: ScanTable[];
  /** Scanned pages not read with OCR yet. */
  unread: number[];
}

export interface TableReaderRef {
  accountId: string;
  model: string;
}

export interface TableReadSettings {
  /** The model that checks drafts against the image; null: stage 2 is off. */
  reader: TableReaderRef | null;
  /** Nothing is sent before the user turns this on for the base or document. */
  enabled: boolean;
  /** For a cloud reader: the host the user agreed page images may go to, and when. */
  consent?: { host: string; at: string };
  /** Drafts at or above this confidence become knowledge chunks without review (0..1). */
  threshold: number;
  /** Drafts below the threshold are searchable too, tagged "draft". */
  draftsSearchable: boolean;
  /** Cost guard per verify run. */
  maxPages: number;
  maxTables: number;
}

export const DEFAULT_TABLE_SETTINGS: TableReadSettings = { reader: null, enabled: false, threshold: 0.9, draftsSearchable: false, maxPages: 10, maxTables: 20 };

export function tableReadSettings(s: Partial<TableReadSettings> | null | undefined): TableReadSettings {
  return { ...DEFAULT_TABLE_SETTINGS, ...(s ?? {}) };
}

/** The settings that apply to a document, and where they come from. */
export interface TableSettingsView {
  settings: TableReadSettings;
  source: "document" | "knowledge-base" | "default";
  kbId?: string;
  /** Where the reader runs and its host (for "Page images leave this PC: <host>"). */
  where?: "this-pc" | "lan" | "cloud";
  host?: string;
  /** A cloud reader whose consent is missing or for another host. */
  needsConsent?: boolean;
}

/** What a verify run would send, shown before it starts. */
export interface ScanVerifyPlan {
  tables: number;
  pages: number;
  /** Tables left out by the run limits. */
  skipped: number;
  estTokens: number;
  reader: TableReaderRef | null;
  where?: "this-pc" | "lan" | "cloud";
  host?: string;
  /** Why the run cannot start (no reader, off, consent missing). */
  blocked?: string;
  ids: string[];
}

export interface ScanVerifyResult {
  verified: number;
  changedCells: number;
  invalid: number;
  failed: number;
  notes: string[];
  file: ScanTablesFile;
}

/** Models that take images: the live list filtered by capability (never a model id in the code). */
export function supportsImages(m: Pick<ModelInfo, "caps"> & { inputModalities?: readonly string[] }): boolean {
  return !!m.caps?.vision || !!m.inputModalities?.includes("image");
}

/** A table as rows of text; a merged cell's text is in its top-left slot. */
export function scanTableRows(t: Pick<ScanTable, "rows" | "cols" | "cells">): string[][] {
  const out = Array.from({ length: t.rows }, () => Array<string>(t.cols).fill(""));
  for (const c of t.cells) if (c.r < t.rows && c.c < t.cols) out[c.r]![c.c] = c.text;
  return out;
}

/** Mean cell confidence of the cells with text (all cells when none has text). */
export function scanTableConfidence(cells: readonly ScanCell[], borderless = false): number {
  const withText = cells.filter((c) => c.text.trim());
  const list = withText.length ? withText : cells;
  const mean = list.length ? list.reduce((s, c) => s + c.conf, 0) / list.length : 0;
  return Math.round(mean * (borderless ? 0.9 : 1) * 1000) / 1000;
}

/** Below this a cell is shown as "check" in review (warn colour). */
export const LOW_CELL_CONFIDENCE = 0.8;

/** A cell marked "check": low confidence, and not already changed by the model or the user. */
export function scanCellIsLow(c: Pick<ScanCell, "conf" | "changed">): boolean {
  return !c.changed && c.conf < LOW_CELL_CONFIDENCE;
}

/** Why a table still needs a look before "accept all" may take it. */
export type ScanTableHold = "low" | "ai" | "check";

/**
 * undefined: nothing to check. low: a cell marked "check". ai: the model and the OCR text differ
 * and the user has not reviewed it. check: the model check failed or left a note, or the table as
 * a whole is below the "check" confidence (its status shows in the warn colour).
 */
export function scanTableHold(t: Pick<ScanTable, "cells" | "confidence" | "verify">): ScanTableHold | undefined {
  if (t.cells.some(scanCellIsLow)) return "low";
  if (t.cells.some((c) => c.changed === "ai")) return "ai";
  if ((t.verify && (!t.verify.ok || t.verify.note)) || t.confidence < LOW_CELL_CONFIDENCE) return "check";
  return undefined;
}

const Scope = z.union([z.object({ kbId: z.string().min(1).max(100) }), z.object({ path: z.string().min(1).max(1000) })]);
const TableSettingsInput = z.object({
  reader: z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) }).nullable().optional(),
  enabled: z.boolean().optional(),
  threshold: z.number().min(0).max(1).optional(),
  draftsSearchable: z.boolean().optional(),
  maxPages: z.number().int().min(1).max(200).optional(),
  maxTables: z.number().int().min(1).max(500).optional(),
});

export const ScanTableRequestSchemas = {
  /** Tables of a PDF: scanned-page drafts and reviewed ones (from the cache; nothing is read). */
  "tables.scan.list": z.object({ projectId: z.string(), path: z.string().min(1).max(1000) }),
  /** Stage 1 for OCR'd pages without tables yet (OCR read before this version): local worker only. UI only. */
  "tables.scan.detect": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), pages: z.array(z.number().int().min(1)).max(200).optional() }),
  /** The table settings of a base or a document. */
  "tables.scan.settings": z.object({ projectId: z.string(), path: z.string().min(1).max(1000).optional(), kbId: z.string().optional() }),
  /** Saves them. Turning on a cloud reader needs `consent: true` (the user saw "Page images leave this PC"). UI only. */
  "tables.scan.setSettings": z.object({ projectId: z.string(), scope: Scope, settings: TableSettingsInput, consent: z.boolean().optional() }),
  /** Models with image input from the live provider lists. UI only. */
  "tables.scan.readers": z.object({}),
  /** What a verify run would send: tables, pages and estimated tokens. */
  "tables.scan.plan": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), ids: z.array(z.string().max(40)).max(500).optional() }),
  /** Stage 2 on the chosen tables (all drafts when none are named), within the run limits. UI only. */
  "tables.scan.verify": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), ids: z.array(z.string().max(40)).max(500).optional() }),
  /** Review: edit a cell, accept or reject a table, or put it back to draft. Devices may accept and reject. */
  "tables.scan.review": z.object({
    projectId: z.string(),
    path: z.string().min(1).max(1000),
    id: z.string().min(1).max(40),
    action: z.enum(["accept", "reject", "draft", "edit"]),
    cell: z.object({ r: z.number().int().min(0), c: z.number().int().min(0), text: z.string().max(4000) }).optional(),
  }),
  /** One table as CSV. */
  "tables.scan.export": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), id: z.string().min(1).max(40), format: z.literal("csv").default("csv") }),
  /**
   * The accepted tables of a document in one XLSX workbook, one sheet per table. A method of its
   * own, so that an older Core refuses it instead of exporting something else.
   */
  "tables.scan.exportAccepted": z.object({ projectId: z.string(), path: z.string().min(1).max(1000) }),
};

export interface ScanTableResults {
  "tables.scan.list": ScanTablesFile;
  "tables.scan.detect": ScanTablesFile;
  "tables.scan.settings": TableSettingsView;
  "tables.scan.setSettings": TableSettingsView;
  "tables.scan.readers": { accountId: string; label: string; where?: "this-pc" | "lan" | "cloud"; host?: string; models: ModelInfo[]; error?: string }[];
  "tables.scan.plan": ScanVerifyPlan;
  "tables.scan.verify": ScanVerifyResult;
  "tables.scan.review": ScanTablesFile;
  "tables.scan.export": { name: string; mediaType: string; text: string };
  /** `tables`: sheets written; `leftOut`: tables of the document that are not accepted. */
  "tables.scan.exportAccepted": { name: string; mime: string; base64: string; tables: number; leftOut: number };
}
