/**
 * "Propose zones" (roadmap/ab-bim-assistant.md AB.3, card BA10): a zone tree proposed from what the
 * model and the folder already say (Revit levels, scope boxes and worksets; the first two folder
 * levels of the project), with Vietnamese and English aliases, for the user to edit and save.
 *
 * Pure: the Core reads Revit and the folder, this module only turns names into a tree. It never
 * saves anything. Zone ids that already exist are kept as they are (an id never changes once a card
 * uses it); only new zones are added.
 */
import { parseDisciplineHints, parseLevelHints } from "./hints.js";
import { fold } from "./text.js";
import { canonicalLevel, MAX_ALIASES, parseZones, serializeZones, type ZoneNode, type ZonesBlock } from "./zones.js";

/** A Revit level as the add-in names it, with its elevation when known (any unit; only the order counts). */
export interface ProposeLevel {
  name: string;
  elevation?: number;
}

export interface ProposeInput {
  levels?: ProposeLevel[];
  /** Scope box names (`SB_L12_COR`). */
  scopeBoxes?: string[];
  /** Workset names (`MEP-HVAC`, `STR_Columns`). */
  worksets?: string[];
  /** Folder paths, relative to the project folder, at most two levels (`04_MEP/L12`). */
  folders?: string[];
  /** The zones the project file has now: kept, never renamed or re-numbered. */
  existing?: ZonesBlock;
}

/** Why a zone or discipline is proposed, shown next to it ("Revit level 'Level 12'"). */
export interface ProposeNote {
  /** A zone id, or `discipline:<id>`. */
  id: string;
  reason: string;
}

export interface ZoneProposal {
  zones: ZonesBlock;
  notes: ProposeNote[];
  /** Zone ids that were not in `existing`. */
  added: string[];
  /** Disciplines that were not in `existing`. */
  addedDisciplines: string[];
}

const BASEMENTS = { id: "b", name: "Basements", aliases: ["tầng hầm", "basement"] };
const BUILDING = { id: "bldg", name: "Building", aliases: ["tòa nhà"] };

/** Aliases people use for a level, in English and Vietnamese: L12 → "level 12", "tầng 12", "12F", "T12" is left out (a tower in Vietnam). */
export function levelAliases(level: string, revitName?: string): string[] {
  const out: string[] = [];
  const push = (s: string | undefined) => {
    if (!s) return;
    const t = s.trim();
    if (t && fold(t) !== fold(level) && !out.some((o) => fold(o) === fold(t))) out.push(t);
  };
  const l = /^L(\d+)$/.exec(level);
  const b = /^B(\d+)$/.exec(level);
  if (l) {
    push(`level ${l[1]}`);
    push(`tầng ${l[1]}`);
    push(`${l[1]}F`);
    if (l[1] === "1") push("tầng trệt");
  } else if (b) {
    push(`basement ${b[1]}`);
    push(`hầm ${b[1]}`);
  } else if (level === "RF") {
    push("roof");
    push("mái");
  }
  push(revitName);
  return out.slice(0, MAX_ALIASES);
}

const idPart = (s: string) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function levelOrder(level: string): number {
  const b = /^B(\d+)$/.exec(level);
  if (b) return -Number(b[1]);
  const l = /^L(\d+)$/.exec(level);
  if (l) return Number(l[1]);
  return level === "RF" ? 10_000 : 5_000;
}

/** Copies a tree so the caller's block is never changed. */
const clone = (z: ZonesBlock): ZonesBlock => JSON.parse(JSON.stringify(z)) as ZonesBlock;

function* walk(nodes: ZoneNode[]): Generator<ZoneNode> {
  for (const n of nodes) {
    yield n;
    yield* walk(n.children ?? []);
  }
}

/**
 * Proposes a zone tree. Levels become level zones under "Basements" (B1, B2 …) or one "Building"
 * (all other levels), unless the existing tree already has a zone for that level; scope boxes
 * whose name holds a level become areas of that level; workset and folder names give disciplines.
 */
export function proposeZones(input: ProposeInput): ZoneProposal {
  const zones = clone(input.existing ?? { tree: [], disciplines: [], packages: [], milestones: [] });
  const notes: ProposeNote[] = [];
  const added: string[] = [];
  const addedDisciplines: string[] = [];
  const ids = new Set([...walk(zones.tree)].map((n) => n.id));
  const byLevel = new Map<string, ZoneNode>();
  for (const n of walk(zones.tree)) {
    const lv = n.level ? (canonicalLevel(n.level) ?? n.level) : canonicalLevel(n.name);
    if (lv && !byLevel.has(lv)) byLevel.set(lv, n);
  }
  const uniqueId = (base: string) => {
    let id = base.slice(0, 64);
    for (let i = 2; ids.has(id); i++) id = `${base.slice(0, 60)}-${i}`;
    ids.add(id);
    return id;
  };
  const top = (spec: { id: string; name: string; aliases: string[] }): ZoneNode => {
    const have = zones.tree.find((n) => n.id === spec.id);
    if (have) return have;
    const node: ZoneNode = { id: uniqueId(spec.id), name: spec.name, aliases: [...spec.aliases] };
    zones.tree.push(node);
    added.push(node.id);
    notes.push({ id: node.id, reason: spec.id === "b" ? "groups the basement levels" : "groups the levels above ground" });
    return node;
  };

  // Levels, lowest first (elevation when every level has one, else the level number).
  const levels = [...(input.levels ?? [])]
    .map((l) => ({ ...l, level: canonicalLevel(l.name) ?? parseLevelHints(l.name).find((h) => h.confidence >= 0.8)?.level }))
    .filter((l): l is ProposeLevel & { level: string } => !!l.level);
  const withElevation = levels.every((l) => typeof l.elevation === "number" && Number.isFinite(l.elevation));
  levels.sort((a, b) => (withElevation ? (a.elevation ?? 0) - (b.elevation ?? 0) : levelOrder(a.level) - levelOrder(b.level)) || levelOrder(a.level) - levelOrder(b.level));
  for (const l of levels) {
    if (byLevel.has(l.level)) continue;
    const parent = l.level.startsWith("B") ? top(BASEMENTS) : top(BUILDING);
    const node: ZoneNode = { id: uniqueId(`${parent.id}-${idPart(l.level)}`), name: l.level, level: l.level };
    const aliases = levelAliases(l.level, l.name);
    if (aliases.length) node.aliases = aliases;
    (parent.children ??= []).push(node);
    byLevel.set(l.level, node);
    added.push(node.id);
    notes.push({ id: node.id, reason: `Revit level '${l.name}'` });
  }

  // Scope boxes with a level in their name become areas of that level.
  for (const raw of input.scopeBoxes ?? []) {
    const name = raw.trim();
    if (!name || [...walk(zones.tree)].some((n) => n.scopeBox === name)) continue;
    const hint = parseLevelHints(name).find((h) => h.confidence >= 0.8);
    const level = hint ? byLevel.get(hint.level) : undefined;
    if (!hint || !level) {
      notes.push({ id: `scopebox:${name}`, reason: `scope box '${name}' names no level of the tree, not added` });
      continue;
    }
    const rest = name.slice(0, hint.start) + " " + name.slice(hint.end);
    const words = rest.replace(/[_\-.]+/g, " ").replace(/\bSB\b/gi, " ").replace(/\s+/g, " ").trim();
    const area = words ? words.charAt(0).toUpperCase() + words.slice(1).toLowerCase() : name;
    const node: ZoneNode = { id: uniqueId(`${level.id}-${idPart(area) || "area"}`), name: area.slice(0, 100), scopeBox: name };
    (level.children ??= []).push(node);
    added.push(node.id);
    notes.push({ id: node.id, reason: `Revit scope box '${name}'` });
  }

  // Disciplines from workset and folder names.
  const addDiscipline = (text: string, from: string, anyCase: boolean) => {
    for (const g of parseDisciplineHints(text, { codesAnyCase: anyCase })) {
      if (zones.disciplines.includes(g.value) || zones.disciplines.length >= 50) continue;
      zones.disciplines.push(g.value);
      addedDisciplines.push(g.value);
      notes.push({ id: `discipline:${g.value}`, reason: `${from} '${text}' (${g.reason})` });
    }
  };
  for (const w of input.worksets ?? []) addDiscipline(w, "workset", true);
  for (const f of input.folders ?? []) addDiscipline(f, "folder", true);

  return { zones, notes, added, addedDisciplines };
}

/**
 * Checks a tree the user edited before it is saved: the same rules as reading the project file
 * (`parseZones`), applied to what would be written. Returns the block as it would read back.
 */
export function checkZonesForSave(z: ZonesBlock): { ok: true; zones: ZonesBlock; warnings: string[] } | { ok: false; errors: string[] } {
  return parseZones(serializeZones(z));
}
