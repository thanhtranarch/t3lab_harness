/**
 * What the context finder, who to ask and supplier specs read (roadmap/ab-bim-assistant.md AB.2.7
 * and AB.2.9, cards BA39, BA42, BA43): candidates from the folder index, the RFI log, mail and Teams
 * signals, model changes and the card's links; evidence about people; spec clauses and the approved
 * vendor list from the project folder. Read-only: links only, nothing is copied or sent.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { idsIn, parseSpecText, parseVendorCsv, sourceFamily, type Card, type ContextCandidate, type PersonEvidence, type SpecClause, type VendorProduct } from "@t3lab/assistant-core";
import { unguardCsvText } from "@t3lab/protocol";
import type { AssistantStore, StoredSignal } from "./store.js";

const MODEL_RE = /\.(?:rvt|ifc|nwc|nwd)$/i;
const MAX_FILES = 3000;
const MAX_SPEC_BYTES = 256 * 1024;

const signalCandidate = (s: StoredSignal): ContextCandidate | undefined => {
  const g = s.signal;
  const fam = sourceFamily(g.source);
  const zone = g.zoneGuess[0]?.value;
  const discipline = g.disciplineGuess[0]?.value;
  const base = { ref: g.link ?? `signal:${g.id}`, title: g.title, text: g.excerpt, time: g.time, ...(zone ? { zone } : {}), ...(discipline ? { discipline } : {}) };
  if (idsIn(g.title).some((x) => x.startsWith("RFI-"))) return { kind: "rfi", ...base };
  if (g.source === "changeset" || g.source === "acc" || g.source === "revizto" || (g.source === "folder" && MODEL_RE.test(g.title))) return { kind: "model", ...base };
  if (fam === "outlook" || fam === "teams" || g.source.endsWith("-shared")) return { kind: "thread", ...base };
  return undefined;
};

/** Candidates of a project for the context finder: folders and files, RFIs, threads, model changes, links of the card. */
export function contextCandidates(store: AssistantStore, projectId: string, card: Card): ContextCandidate[] {
  const out: ContextCandidate[] = [];
  const dirs = new Set<string>();
  let n = 0;
  for (const [path, seen] of store.filesSeen(projectId)) {
    if (n++ >= MAX_FILES) break;
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
    const name = parts.at(-1) ?? path;
    const kind = idsIn(name).some((x) => x.startsWith("RFI-")) ? "rfi" : MODEL_RE.test(name) ? "model" : "file";
    out.push({ kind, ref: path, title: name, time: new Date(seen.mtimeMs).toISOString() });
  }
  for (const d of dirs) out.push({ kind: "folder", ref: d, title: d.split("/").at(-1) ?? d });
  for (const s of store.recentSignals(projectId)) {
    const c = signalCandidate(s);
    if (c) out.push(c);
  }
  for (const r of card.resources) out.push({ kind: "link", ref: r.link, title: r.label });
  return out;
}

/** What the project's sources say about people: owners from assigned cards, model changes and RFI answers from signals, who raised a card. */
export function peopleEvidence(store: AssistantStore, projectId: string): PersonEvidence[] {
  const by = new Map<string, PersonEvidence>();
  const get = (name: string) => {
    const k = name.trim();
    let p = by.get(k);
    if (!p) by.set(k, (p = { name: k, changes: [], owns: [], answered: [], raised: [] }));
    return p;
  };
  for (const c of store.cards(projectId, { closed: true })) {
    if (c.kind === "task" && c.assignee?.name && (c.zone || c.discipline)) get(c.assignee.name).owns!.push({ ...(c.zone ? { zone: c.zone.value } : {}), ...(c.discipline ? { discipline: c.discipline.value } : {}) });
    const first = c.timeline[0];
    if (first?.author) get(first.author).raised!.push(c.id);
  }
  for (const s of store.recentSignals(projectId, 2000)) {
    const g = s.signal;
    if (!g.author) continue;
    const zone = g.zoneGuess[0]?.value;
    const discipline = g.disciplineGuess[0]?.value;
    const place = { ...(zone ? { zone } : {}), ...(discipline ? { discipline } : {}) };
    const c = signalCandidate(s);
    if (c?.kind === "model") get(g.author).changes!.push({ ...place, text: g.title, time: g.time });
    else if (c?.kind === "rfi" && (g.kind === "decision" || g.kind === "fyi")) get(g.author).answered!.push({ ...place, text: g.title });
  }
  return [...by.values()];
}

/**
 * Spec clauses (text or Markdown files in a folder named like "spec", one or two levels down) and the
 * approved vendor list (a CSV named like "approved vendors" or "AVL", in that folder or the project
 * folder). The folder scan does not track these kinds, so they are listed here; read only.
 */
export function specSources(root: string | null | undefined): { clauses: SpecClause[]; products: VendorProduct[] } {
  const clauses: SpecClause[] = [];
  const products: VendorProduct[] = [];
  if (!root) return { clauses, products };
  const list = (dir: string): { name: string; dir: boolean }[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).map((e) => ({ name: e.name, dir: e.isDirectory() }));
    } catch {
      return [];
    }
  };
  const specDirs: string[] = [];
  for (const a of list(root)) {
    if (!a.dir) continue;
    if (/spec/i.test(a.name)) specDirs.push(a.name);
    else for (const b of list(join(root, a.name))) if (b.dir && /spec/i.test(b.name)) specDirs.push(`${a.name}/${b.name}`);
  }
  const files: { rel: string; spec: boolean }[] = [];
  for (const d of specDirs.slice(0, 5)) for (const f of list(join(root, ...d.split("/")))) if (!f.dir) files.push({ rel: `${d}/${f.name}`, spec: /\.(?:md|txt)$/i.test(f.name) });
  for (const f of list(root)) if (!f.dir) files.push({ rel: f.name, spec: false });
  for (const f of files.slice(0, 500)) {
    const isAvl = /(approved[ _-]?vendor|(^|[^a-z])avl([^a-z]|$))[^/]*\.csv$/i.test(f.rel.split("/").pop() ?? "");
    if (!f.spec && !isAvl) continue;
    try {
      const abs = join(root, ...f.rel.split("/"));
      if (statSync(abs).size > MAX_SPEC_BYTES) continue;
      const text = readFileSync(abs, "utf8");
      if (f.spec) clauses.push(...parseSpecText(f.rel, text));
      else products.push(...parseVendorCsv(unguardCsvText(text)));
    } catch {
      // A file that went away or cannot be read is skipped.
    }
  }
  return { clauses, products };
}
