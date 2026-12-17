/**
 * DXF drawings, IFC models and tables in PDFs (docs/architecture.md 8.1, v1 formats).
 *
 * The Python knowledge worker reads them (ezdxf, ifcopenshell, pdfplumber: the "formats" extra,
 * installed when the user turns on "CAD/IFC formats" in Connections, Knowledge worker). What it
 * returns is kept as JSON in <data>/formats, by the file's SHA-256, so the agent tools and the
 * knowledge base read a file once. DWG is a closed format and is not read.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChunkSettings, KnowledgeProgress, KnowledgeTable, SheetBox } from "@t3lab/protocol";
import type { KnowledgeWorker } from "../worker/knowledge.js";
import { sha256File } from "../util/walk.js";
import { chunkUnits, tokensOf, type Chunk, type Unit } from "./chunk.js";
import type { IdsCheck, IdsDocument } from "../rules/ids.js";

/** ezdxf reads the whole drawing into memory (about 5 times the file). */
export const MAX_DXF_BYTES = 200 * 1024 * 1024;
/** ifcopenshell holds the model in memory (about 10 times the file); larger models are refused. */
export const MAX_IFC_BYTES = 300 * 1024 * 1024;
/** IDS files are XML requirement lists; the worker reads at most this much. */
export const MAX_IDS_BYTES = 10 * 1024 * 1024;

export interface DxfText { text: string; layer: string; at: [number, number]; kind: "TEXT" | "MTEXT"; height: number }
export interface DxfInsert { block: string; layer: string; at: [number, number]; attribs: Record<string, string> }
export interface DxfLayout {
  name: string;
  kind: "model" | "paper";
  paper?: string;
  entities: number;
  types: Record<string, number>;
  texts: DxfText[];
  dimensions: { text: string; value: number | null; layer: string; at: [number, number] }[];
  inserts: DxfInsert[];
  titleBlocks: DxfInsert[];
  layers: string[];
  truncated: boolean;
  summary: string;
}
export interface DxfExtract {
  format: "dxf";
  version: string;
  release: string;
  units: string;
  size: number;
  layers: { name: string; color: number; linetype: string; on: boolean; frozen: boolean; locked: boolean; entities: number }[];
  blocks: { name: string; count: number; attdefs: { tag: string; prompt: string; default: string }[] }[];
  layouts: DxfLayout[];
  repaired: number;
  ms: number;
}

export interface IfcNode { id: string; cls: string; name: string; elevation?: number; children?: IfcNode[]; elements?: number; classes?: Record<string, number> }
export interface IfcElement { id: string; cls: string; name: string; type?: string; storey?: string; tag?: string; psets?: Record<string, Record<string, unknown>>; qtos?: Record<string, Record<string, unknown>> }
export interface IfcExtract {
  format: "ifc";
  schema: string;
  size: number;
  project: (IfcNode & { longName: string }) | null;
  sites: IfcNode[];
  buildings: IfcNode[];
  storeys: IfcNode[];
  counts: Record<string, number>;
  spatial: IfcNode | null;
  elements: IfcElement[];
  truncated: boolean;
  total: number;
  ms: number;
}

export interface TablesExtract {
  pages: number;
  read: number;
  tables: KnowledgeTable[];
  scanned: number[];
  ms: number;
}

export class FormatsError extends Error {}

export const FORMATS_MISSING = "CAD/IFC formats are not installed. Turn on \"CAD/IFC formats\" in Connections, Knowledge worker (a one-time download), then try again.";
export const DWG_NOTE = "DWG is not supported here: it is a closed format. To read or change the drawing, open it in AutoCAD and work on the open drawing with the AutoCAD tools.";

export function isDwg(path: string): boolean {
  return /\.dwg$/i.test(path);
}


export interface FormatsOptions {
  worker: Pick<KnowledgeWorker, "request" | "hasExtra">;
  /** <data>/formats; without it nothing is kept on disk (tests). */
  cacheDir?: string;
}

/** Runs the worker's extractors with a cache by content hash. One file at a time per kind is fine: the worker queues. */
export class Formats {
  /** In-memory copies (also when there is no cache folder). */
  private readonly memo = new Map<string, unknown>();
  /** Files being read now → progress, for the knowledge base's progress bar. */
  readonly progress = new Map<string, KnowledgeProgress>();

  constructor(private readonly opts: FormatsOptions) {}

  available(): boolean {
    return this.opts.worker.hasExtra("formats");
  }

  private async cached<T>(file: string, kind: string, limit: number, run: (onProgress: (p: KnowledgeProgress) => void) => Promise<T>, sha?: string): Promise<T> {
    const s = statSync(file);
    if (s.size > limit) throw new FormatsError(`The file is ${Math.round(s.size / 1048576)} MB; the limit for ${kind.toUpperCase()} is ${limit / 1048576} MB.`);
    const hash = sha ?? (await sha256File(file));
    const key = `${hash}.${kind}`;
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const path = this.opts.cacheDir ? join(this.opts.cacheDir, `${key}.json`) : undefined;
    if (path && existsSync(path)) {
      try {
        const v = JSON.parse(readFileSync(path, "utf8")) as T;
        this.memo.set(key, v);
        return v;
      } catch {
        // a broken cache file is read again
      }
    }
    if (!this.available()) throw new FormatsError(FORMATS_MISSING);
    this.progress.set(file, { stage: "starting", done: 0, total: 1 });
    try {
      const v = await run((p) => this.progress.set(file, p));
      if (path) {
        mkdirSync(this.opts.cacheDir!, { recursive: true });
        writeFileSync(`${path}.part`, JSON.stringify(v));
        renameSync(`${path}.part`, path);
      }
      if (this.memo.size > 20) this.memo.delete(this.memo.keys().next().value!);
      this.memo.set(key, v);
      return v;
    } finally {
      this.progress.delete(file);
    }
  }

  dxf(file: string, signal?: AbortSignal, sha?: string): Promise<DxfExtract> {
    if (isDwg(file)) return Promise.reject(new FormatsError(DWG_NOTE));
    return this.cached(file, "dxf", MAX_DXF_BYTES, (p) => this.opts.worker.request<DxfExtract>("dxf_extract", { path: file }, signal, p), sha);
  }

  ifc(file: string, signal?: AbortSignal, sha?: string): Promise<IfcExtract> {
    return this.cached(file, "ifc", MAX_IFC_BYTES, (p) => this.opts.worker.request<IfcExtract>("ifc_extract", { path: file }, signal, p), sha);
  }

  /** Reads an IDS file (BK14). Needs the worker, not the formats extra. Not cached: IDS files are small. */
  async idsRead(file: string, signal?: AbortSignal): Promise<IdsDocument> {
    const s = statSync(file);
    if (s.size > MAX_IDS_BYTES) throw new FormatsError(`The IDS file is ${Math.round(s.size / 1048576)} MB; the limit is ${MAX_IDS_BYTES / 1048576} MB.`);
    return this.opts.worker.request<IdsDocument>("ids_read", { path: file }, signal);
  }

  /** Checks an IFC file with an IDS file in the worker (T3Lab's own IDS 1.0 checker). Cached by both files' hashes. */
  async idsCheck(idsFile: string, ifcFile: string, signal?: AbortSignal): Promise<IdsCheck> {
    const idsHash = await sha256File(idsFile);
    return this.cached(ifcFile, `ids-${idsHash.slice(0, 16)}`, MAX_IFC_BYTES, (p) => this.opts.worker.request<IdsCheck>("ids_check", { path: idsFile, ifc: ifcFile }, signal, p));
  }

  tables(file: string, signal?: AbortSignal, sha?: string): Promise<TablesExtract> {
    return this.cached(file, "tables", 500 * 1024 * 1024, (p) => this.opts.worker.request<TablesExtract>("tables_extract", { path: file }, signal, p), sha);
  }

  /** The tables of a file read earlier, without running anything. */
  cachedTables(sha: string): TablesExtract | undefined {
    const key = `${sha}.tables`;
    if (this.memo.has(key)) return this.memo.get(key) as TablesExtract;
    const path = this.opts.cacheDir ? join(this.opts.cacheDir, `${key}.json`) : undefined;
    if (!path || !existsSync(path)) return undefined;
    try {
      return JSON.parse(readFileSync(path, "utf8")) as TablesExtract;
    } catch {
      return undefined;
    }
  }
}

/* ── Chunks with citations ── */

const layoutName = (l: DxfLayout) => (l.kind === "model" ? "model space" : `layout ${l.name}`);
const attribs = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}=${v}`).join("; ");

/**
 * A DXF as chunks: a summary per layout (with its title block), then one section per layer of the
 * layout with its texts, dimensions and block attributes. Citation: "A-101.dxf, layout A1, layer A-ANNO".
 */
export function chunkDxf(x: DxfExtract, title: string, s: ChunkSettings): Chunk[] {
  const units: Unit[] = [{ text: title, para: true, heading: 1 }];
  const off = new Set(x.layers.filter((l) => !l.on || l.frozen).map((l) => l.name));
  for (const l of x.layouts) {
    const where = layoutName(l);
    if (!l.texts.length && !l.dimensions.length && !l.inserts.length && !l.entities) continue;
    units.push({ text: l.kind === "model" ? "Model space" : `Layout ${l.name}`, para: true, heading: 2, range: where });
    units.push({ text: l.summary, para: true, range: where });
    for (const tb of l.titleBlocks) units.push({ text: `Title block ${tb.block}: ${attribs(tb.attribs)}`, para: true, range: where });
    for (const layer of l.layers) {
      const range = `${where}, layer ${layer}`;
      const texts = l.texts.filter((t) => t.layer === layer);
      const dims = l.dimensions.filter((d) => d.layer === layer);
      const ins = l.inserts.filter((i) => i.layer === layer && !l.titleBlocks.some((t) => t.block === i.block && t.at[0] === i.at[0] && t.at[1] === i.at[1]));
      if (!texts.length && !dims.length && !ins.length) continue;
      units.push({ text: `Layer ${layer}${off.has(layer) ? " (off or frozen)" : ""}`, para: true, heading: 3, range });
      for (const t of texts) units.push({ text: t.text, range });
      if (dims.length) units.push({ text: `Dimensions: ${dims.map((d) => d.text).filter(Boolean).join(", ")}`, para: true, range });
      for (const i of ins) units.push({ text: `${i.block}: ${attribs(i.attribs)}`, range });
    }
  }
  return chunkUnits(units, s);
}

const fmtVal = (v: unknown): string => (typeof v === "number" ? String(Math.round(v * 1000) / 1000) : Array.isArray(v) ? v.map(fmtVal).join(", ") : String(v));
const props = (sets: Record<string, Record<string, unknown>> | undefined) =>
  Object.entries(sets ?? {})
    .map(([name, p]) => `${name}: ${Object.entries(p).map(([k, v]) => `${k} ${fmtVal(v)}`).join(", ")}`)
    .join(". ");

/** One line per element: class, GlobalId, name, type and its properties. */
export function ifcElementLine(e: IfcElement): string {
  const head = `${e.cls} ${e.id}${e.name ? ` "${e.name}"` : ""}${e.type ? `, type ${e.type}` : ""}${e.tag ? `, tag ${e.tag}` : ""}`;
  const rest = [props(e.psets), props(e.qtos)].filter(Boolean).join(". ");
  return rest ? `${head}. ${rest}` : head;
}

/**
 * An IFC model as chunks: the project summary, then per storey and IFC class one section with a
 * line per element. A match on an element line cites "Model.ifc, IfcWall 2O2Fr$t4X7Zf8NOew3FLOH";
 * other hits cite the storey and class.
 */
export function chunkIfc(x: IfcExtract, title: string, s: ChunkSettings): Chunk[] {
  const units: Unit[] = [{ text: title, para: true, heading: 1 }];
  const storeys = x.storeys.map((st) => `${st.name}${st.elevation !== undefined ? ` (elevation ${st.elevation})` : ""}`).join(", ");
  const counts = Object.entries(x.counts).map(([c, n]) => `${n} ${c}`).join(", ");
  units.push({ text: "Project", para: true, heading: 2, range: "project" });
  units.push({
    text: `${x.schema} model${x.project ? ` of project ${x.project.name}${x.project.longName ? ` (${x.project.longName})` : ""}` : ""}. Sites: ${x.sites.map((n) => n.name).join(", ") || "none"}. Buildings: ${x.buildings.map((n) => n.name).join(", ") || "none"}. Storeys: ${storeys || "none"}. Elements: ${counts || "none"}.${x.truncated ? ` Properties were read for the first ${x.elements.length} of ${x.total} elements.` : ""}`,
    para: true,
    range: "project",
  });
  const order = [...x.storeys.map((st) => st.name), ""];
  const groups = new Map<string, Map<string, IfcElement[]>>();
  for (const e of x.elements) {
    const st = e.storey ?? "";
    if (!order.includes(st)) order.splice(order.length - 1, 0, st);
    const g = groups.get(st) ?? new Map<string, IfcElement[]>();
    g.set(e.cls, [...(g.get(e.cls) ?? []), e]);
    groups.set(st, g);
  }
  for (const st of order) {
    const g = groups.get(st);
    if (!g) continue;
    const stName = st || "No storey";
    units.push({ text: stName, para: true, heading: 2, range: stName });
    for (const [cls, els] of [...g].sort((a, b) => a[0].localeCompare(b[0]))) {
      const range = `${stName}, ${cls}`;
      units.push({ text: `${cls} (${els.length})`, para: true, heading: 3, range });
      for (const e of els) units.push({ text: ifcElementLine(e), range, ref: `${e.cls} ${e.id}` });
    }
  }
  return chunkUnits(units, s);
}

const mdCell = (c: string) => c.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** A table as a markdown table: header row, separator, body rows. */
export function markdownTable(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill("")];
  const line = (r: string[]) => `| ${pad(r).map(mdCell).join(" | ")} |`;
  return [line(rows[0]!), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n");
}

/** CSV with quotes where needed (RFC 4180). */
export function csvTable(rows: string[][]): string {
  const q = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(q).join(",")).join("\r\n");
}

/**
 * Tables of a PDF as chunks after the page text: markdown with the page citation, cut into parts
 * that each repeat the header row. `range` is "table 3" (numbered through the document).
 */
export function chunkTables(tables: KnowledgeTable[], title: string, s: ChunkSettings, firstOrdinal: number): Chunk[] {
  const out: Chunk[] = [];
  const maxC = s.maxTokens * 4;
  tables.forEach((t, i) => {
    const n = i + 1;
    const heading = `${title} > Table ${n} (p. ${t.page})`;
    const [head, ...body] = t.rows;
    let part: string[][] = [];
    const flush = () => {
      const text = markdownTable([head!, ...part]);
      out.push({ ordinal: firstOrdinal + out.length, page: t.page, heading, text, tokens: tokensOf(text), box: t.box as SheetBox, range: `table ${n}` });
      part = [];
    };
    for (const r of body) {
      if (part.length && markdownTable([head!, ...part, r]).length > maxC) flush();
      part.push(r);
    }
    flush();
  });
  return out;
}
