/**
 * Vision OCR of whole pages and title blocks (docs/architecture.md 2.7, step 3 of the OCR ladder,
 * and 8.1): a "Page reader model" per project, picked from the live model lists filtered to image
 * input (never a model id in the code). Nothing is sent before the user turns the reader on; a
 * reader on this PC or the office network runs without asking, a cloud reader only after the user
 * agreed that page images leave this PC for its host (stored with the host, void when it changes).
 *
 * Two modes:
 * - `page`: the whole page image; the model gives the text in reading order with handwritten
 *   notes marked. The text is kept like OCR text (source "vision"), so find, page text, the sheet
 *   list, the register and the knowledge base use it.
 * - `title-block`: only the title block strip of the page; the model fills sheet number, title,
 *   revision and the other register fields that the text layer and local OCR did not find.
 *
 * Results are cached by the file's content hash, page, mode and model.
 */
import { z } from "zod";
import type { DrawingSet } from "./drawings.js";
import type { TableReaderRef } from "./scanTables.js";

export type VisionMode = "page" | "title-block";

/** Title block fields a vision read can fill (the register's columns, see drawings/sheets.ts). */
export const VISION_FIELDS = ["number", "name", "revision", "project", "projectNo", "client", "scale", "date", "drawnBy", "checkedBy", "approvedBy", "status", "size"] as const;
export type VisionField = (typeof VISION_FIELDS)[number];

export interface VisionLine {
  text: string;
  /** Handwritten (a mark-up, a signature, a note by hand), as the model saw it. */
  handwritten?: boolean;
}

/** One stored answer of the page reader model for one page and mode. */
export interface VisionPageRead {
  page: number;
  mode: VisionMode;
  accountId: string;
  model: string;
  at: string;
  /** Text in reading order (empty for a title block read that only gave fields). */
  lines: VisionLine[];
  fields: Partial<Record<VisionField, string>>;
  notes?: string;
  tokens?: { input: number; output: number };
}

export interface PageReadSettings {
  /** The vision model that reads pages; null: off. */
  reader: TableReaderRef | null;
  /** Nothing is sent before the user turns this on for the project. */
  enabled: boolean;
  /** For a cloud reader: the host the user agreed page images may go to, and when. */
  consent?: { host: string; at: string };
  /** Cost guard: pages per run. */
  maxPages: number;
  /** A large sheet (A2 and up at most image limits) is read in parts at a readable size; off: one image per page. */
  tiles: boolean;
}

export const DEFAULT_PAGE_READ_SETTINGS: PageReadSettings = { reader: null, enabled: false, maxPages: 10, tiles: true };

export function pageReadSettings(s: Partial<PageReadSettings> | null | undefined): PageReadSettings {
  return { ...DEFAULT_PAGE_READ_SETTINGS, ...(s ?? {}) };
}

export interface PageReaderView {
  settings: PageReadSettings;
  where?: "this-pc" | "lan" | "cloud";
  host?: string;
  /** A cloud reader whose consent is missing or for another host. */
  needsConsent?: boolean;
  /**
   * The vision slot's model (LM19) when it runs on this PC or the LAN and takes images: offered as the
   * page reader, with no consent step because nothing leaves (LM21). A cloud reader stays the user's choice.
   */
  localVision?: TableReaderRef;
}

/** What a run would send, shown before it starts (the cost guard). */
export interface VisionPlan {
  mode: VisionMode;
  /** Pages that would be sent. */
  pages: number[];
  /** Pages already read by this model (answered from the cache, nothing is sent). */
  cached: number[];
  /** Pages left out by the run limit. */
  skipped: number;
  estTokens: number;
  /** Estimated cost when the user has a price for the model (Settings → Model prices). */
  estCost?: { value: number; currency: string };
  /** Image size the model gets (long side in pixels), from the provider's limits. */
  maxSide: number;
  /** Images sent when large sheets are read in parts (more than one per page); left out when one per page. */
  images?: number;
  reader: TableReaderRef | null;
  where?: "this-pc" | "lan" | "cloud";
  host?: string;
  /** Why the run cannot start (no reader, off, consent missing, the model takes no images). */
  blocked?: string;
}

export interface VisionReadResult {
  mode: VisionMode;
  read: number;
  cached: number;
  invalid: number;
  failed: number;
  /** Pages not sent because the run's token or cost budget (Run guards) was used up. */
  stopped?: string;
  tokens: { input: number; output: number };
  notes: string[];
  set: DrawingSet;
}

const PageReadInput = z.object({
  reader: z.object({ accountId: z.string().min(1).max(200), model: z.string().min(1).max(300) }).nullable().optional(),
  enabled: z.boolean().optional(),
  maxPages: z.number().int().min(1).max(200).optional(),
  tiles: z.boolean().optional(),
});
const Mode = z.enum(["page", "title-block"]);
const Pages = z.array(z.number().int().min(1)).max(200).optional();

export const PageReaderRequestSchemas = {
  /** The page reader settings of a project. UI only. */
  "drawings.vision.settings": z.object({ projectId: z.string() }),
  /** Saves them. Turning on a cloud reader needs `consent: true` (the user saw "Page images leave this PC"). UI only. */
  "drawings.vision.setSettings": z.object({ projectId: z.string(), settings: PageReadInput, consent: z.boolean().optional() }),
  /** What a run would send: pages, cached pages and estimated tokens. UI only. */
  "drawings.vision.plan": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), mode: Mode, pages: Pages }),
  /** Reads the pages (all scans without text, or sheets without number or title, when none are named), within the limits. UI only. */
  "drawings.vision.read": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), mode: Mode, pages: Pages }),
};

export interface PageReaderResults {
  "drawings.vision.settings": PageReaderView;
  "drawings.vision.setSettings": PageReaderView;
  "drawings.vision.plan": VisionPlan;
  "drawings.vision.read": VisionReadResult;
}
