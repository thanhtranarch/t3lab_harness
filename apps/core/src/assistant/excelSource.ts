/**
 * A task register in Excel or CSV as a source (roadmap/ab-bim-assistant.md AB.4, card BA25): a file
 * in the project folder and a column map (which column holds the id, title, due date, critical flag,
 * zone and owner). Rows become signals; a due date and a critical flag feed the rank with the reason
 * shown on the card. Read-only. (Planner and To Do through Graph are not wired yet.)
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { unguardCsvText } from "@t3lab/protocol";
import { readXlsx } from "../knowledge/office.js";
import type { SignalDraft } from "./localSources.js";

export interface RegisterMap {
  /** A path relative to the project folder (`.xlsx` or `.csv`). */
  file: string;
  sheet?: string;
  /** Column header names (matched case and accents ignored); found from the headers when left out. */
  columns: { id?: string; title?: string; due?: string; critical?: string; zone?: string; owner?: string; status?: string };
}

const MAX_BYTES = 20 * 1024 * 1024;
const GUESS: Record<keyof RegisterMap["columns"], RegExp> = {
  id: /^(?:id|no\.?|ref|stt|ma|#)$/i,
  title: /^(?:task|title|description|item|activity|cong viec|noi dung|hang muc)$/i,
  due: /^(?:due|due date|deadline|finish|end|han|ngay het han|han chot)$/i,
  critical: /^(?:critical|critical path|priority|uu tien|quan trong)$/i,
  zone: /^(?:zone|level|area|location|khu vuc|tang|vi tri)$/i,
  owner: /^(?:owner|assignee|responsible|by|nguoi phu trach|phu trach)$/i,
  status: /^(?:status|state|trang thai)$/i,
};
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").trim().toLowerCase();

/** Excel's serial date, `dd/mm/yyyy` (day first) or ISO → `YYYY-MM-DD`. */
export function registerDate(v: string): string | undefined {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dm = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (dm) return `${dm[3]}-${dm[2]!.padStart(2, "0")}-${dm[1]!.padStart(2, "0")}`;
  if (/^\d{5}(?:\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000).toISOString().slice(0, 10);
  return undefined;
}

const truthy = (v: string) => /^(?:y|yes|x|true|1|critical|high|cao|co|có)$/i.test(fold(v));

/** The header row and data rows of the register file. */
export function readRegisterRows(abs: string, sheet?: string): string[][] {
  if (statSync(abs).size > MAX_BYTES) throw new Error("The register is larger than 20 MB");
  if (/\.csv$/i.test(abs)) {
    return unguardCsvText(readFileSync(abs, "utf8")).split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"').trim()));
  }
  const sheets = readXlsx(readFileSync(abs));
  const sh = (sheet ? sheets.find((s) => fold(s.name) === fold(sheet)) : undefined) ?? sheets[0];
  if (!sh) return [];
  return sh.rows.map((r) => r.cells.map((c) => (c ?? "").toString()));
}

/** Resolves the column map against the header: given names first, then the usual names. */
export function resolveColumns(header: readonly string[], cols: RegisterMap["columns"]): Partial<Record<keyof RegisterMap["columns"], number>> {
  const out: Partial<Record<keyof RegisterMap["columns"], number>> = {};
  const h = header.map(fold);
  for (const k of Object.keys(GUESS) as (keyof RegisterMap["columns"])[]) {
    const want = cols[k];
    const i = want ? h.indexOf(fold(want)) : h.findIndex((x) => GUESS[k].test(x));
    if (i >= 0) out[k] = i;
  }
  return out;
}

/** Rows → signal drafts. A row's key is its id (or its title): an edited row is read again when its due date or status changes. */
export function registerDrafts(rows: readonly string[][], map: RegisterMap, o: { projectId: string; now: string }): { drafts: SignalDraft[]; columns: Partial<Record<keyof RegisterMap["columns"], number>> } {
  const [header, ...data] = rows;
  if (!header) return { drafts: [], columns: {} };
  const c = resolveColumns(header, map.columns);
  if (c.title === undefined) return { drafts: [], columns: c };
  const drafts: SignalDraft[] = [];
  for (const r of data.slice(0, 2000)) {
    const title = r[c.title]?.trim();
    if (!title) continue;
    const id = (c.id !== undefined ? r[c.id]?.trim() : "") || title.slice(0, 80);
    const due = c.due !== undefined ? registerDate(r[c.due] ?? "") : undefined;
    const critical = c.critical !== undefined && truthy(r[c.critical] ?? "");
    const status = c.status !== undefined ? fold(r[c.status] ?? "") : "";
    const closed = /^(?:done|closed|complete|completed|xong|hoan thanh)$/.test(status);
    const zone = c.zone !== undefined ? r[c.zone]?.trim() : "";
    const owner = c.owner !== undefined ? r[c.owner]?.trim() : "";
    drafts.push({
      input: {
        projectId: o.projectId, source: "excel", externalId: `${map.file}#${id}#${due ?? ""}#${closed ? "closed" : "open"}`, time: o.now, ...(owner ? { author: owner } : {}),
        title: `${title}${zone ? ` (${zone})` : ""}`.slice(0, 200), excerpt: [owner ? `Owner: ${owner}` : "", due ? `Due ${due}` : "", critical ? "Critical" : "", `Register ${map.file}`].filter(Boolean).join(". "),
        kind: closed ? "fyi" : due ? "deadline" : "request",
      },
      hints: { event: closed ? "closed" : "new", label: map.file, path: map.file, ...(due ? { due: { date: due, from: `the register ${map.file.split("/").pop()}` } } : {}), ...(critical ? { critical: true } : {}) },
    });
  }
  return { drafts, columns: c };
}

/** Reads the register of a project from its folder. */
export function readRegister(root: string, map: RegisterMap, o: { projectId: string; now: string }) {
  const rel = map.file.replace(/\\/g, "/");
  if (rel.split("/").some((p) => p === ".." || p === "") || /^[a-z]:/i.test(rel)) throw new Error("The register must be a path inside the project folder");
  return registerDrafts(readRegisterRows(join(root, ...rel.split("/")), map.sheet), map, o);
}
