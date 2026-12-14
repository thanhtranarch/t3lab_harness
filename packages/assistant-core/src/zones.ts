/**
 * The zone model of the project assistant (roadmap Appendix AB, AB.3, card BA03).
 *
 * A zone answers "where in the building" (a tree: building → level → area, at most three levels),
 * a discipline "whose work", a package "which contract". The team keeps them in the `zones` block
 * of the project file (`.t3lab/project.json`), so this module reads that block from plain JSON:
 * it never throws, drops unknown keys with a warning, and refuses personal keys (who subscribes,
 * quiet hours, accounts): those stay per user on the PC, never in the shared file.
 *
 * Pure: no I/O and no Node-only API, so the Core and the phone app (PWA) use the same code.
 */
import { fold, isIsoDate } from "./text.js";

/** Tree depth: building → level → area. */
export const MAX_ZONE_DEPTH = 3;
export const MAX_ZONES = 1000;
export const MAX_ALIASES = 20;
export const MAX_ALIAS_LENGTH = 60;
export const MAX_NAME_LENGTH = 100;
export const MAX_DISCIPLINES = 50;
export const MAX_PACKAGES = 100;
export const MAX_MILESTONES = 200;

/** Zone, package and milestone ids: lower-case letters, digits and `-`. A zone id never changes once a card uses it. */
export const ZONE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Discipline ids, the same rule as the project file's `discipline` (`arc`, `str`, `mep-hvac` …). */
export const DISCIPLINE_ID_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export interface ZoneNode {
  id: string;
  name: string;
  /** The Revit level this zone is (or is on), for example `L12`. */
  level?: string;
  /** Other names people use: "tầng 12", "level 12", "12F". */
  aliases?: string[];
  /** A Revit scope box name. */
  scopeBox?: string;
  children?: ZoneNode[];
}

export interface ZonePackage {
  id: string;
  name: string;
  aliases?: string[];
}

export interface Milestone {
  id: string;
  name: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** Zone ids the milestone covers (a zone covers its children). */
  zones: string[];
}

/** The `zones` block of the project file. */
export interface ZonesBlock {
  tree: ZoneNode[];
  disciplines: string[];
  packages: ZonePackage[];
  milestones: Milestone[];
}

export const EMPTY_ZONES: ZonesBlock = { tree: [], disciplines: [], packages: [], milestones: [] };

/**
 * Keys that hold personal data or permissions. They are never read from the shared zones block:
 * subscriptions, quiet hours and accounts are kept per user on the PC (AB.3), and the project file
 * carries no permission. Compared without case, `-` or `_`.
 */
export const FORBIDDEN_ZONE_KEYS = [
  "subscriptions", "subscription", "subscribers", "subscribe", "members", "member", "users", "user", "people", "person",
  "owner", "owners", "assignee", "assignees", "email", "emails", "mail", "phone", "phones", "quiethours", "accounts",
  "account", "token", "tokens", "password", "secret", "secrets", "permissions", "permission", "tools", "mcp", "policy",
];

const forbidden = new Set(FORBIDDEN_ZONE_KEYS);
const isForbidden = (k: string) => forbidden.has(k.toLowerCase().replace(/[-_]/g, ""));

export type ZonesParse = { ok: true; zones: ZonesBlock; warnings: string[] } | { ok: false; errors: string[] };

interface Ctx {
  errors: string[];
  warnings: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Keeps known keys; warns about and drops the rest. */
function pick(obj: Record<string, unknown>, known: readonly string[], path: string, ctx: Ctx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const p = path ? `${path}.${k}` : k;
    if (isForbidden(k)) ctx.warnings.push(`${p}: personal or permission key, not read from the project file (kept per user, or decided by the IT policy)`);
    else if (!known.includes(k)) ctx.warnings.push(`${p}: unknown key, ignored`);
    else out[k] = v;
  }
  return out;
}

function str(v: unknown, path: string, ctx: Ctx, max: number, required: true): string | undefined;
function str(v: unknown, path: string, ctx: Ctx, max: number, required: false): string | undefined;
function str(v: unknown, path: string, ctx: Ctx, max: number, required: boolean): string | undefined {
  if (v === undefined || v === null) {
    if (required) ctx.errors.push(`${path}: required`);
    return undefined;
  }
  if (typeof v !== "string") {
    ctx.errors.push(`${path}: must be text`);
    return undefined;
  }
  const s = v.trim();
  if (!s) {
    if (required) ctx.errors.push(`${path}: must not be empty`);
    return undefined;
  }
  if (s.length > max) {
    ctx.errors.push(`${path}: at most ${max} characters`);
    return undefined;
  }
  return s;
}

function id(v: unknown, path: string, ctx: Ctx, re: RegExp = ZONE_ID_RE): string | undefined {
  const s = str(v, path, ctx, 64, true);
  if (s === undefined) return undefined;
  if (!re.test(s)) {
    ctx.errors.push(`${path}: "${s}" is not a valid id (lower-case letters, digits and -)`);
    return undefined;
  }
  return s;
}

function list(v: unknown, path: string, ctx: Ctx, max: number): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    ctx.errors.push(`${path}: must be a list`);
    return [];
  }
  if (v.length > max) {
    ctx.errors.push(`${path}: at most ${max} entries`);
    return [];
  }
  return v;
}

function aliases(v: unknown, path: string, ctx: Ctx): string[] | undefined {
  const out: string[] = [];
  const seen = new Set<string>();
  list(v, path, ctx, MAX_ALIASES).forEach((a, i) => {
    const s = str(a, `${path}[${i}]`, ctx, MAX_ALIAS_LENGTH, false);
    if (s === undefined) return;
    const key = fold(s);
    if (seen.has(key)) {
      ctx.warnings.push(`${path}[${i}]: "${s}" repeats an alias, dropped`);
      return;
    }
    seen.add(key);
    out.push(s);
  });
  return out.length ? out : undefined;
}

const ZONE_KEYS = ["id", "name", "level", "aliases", "scopeBox", "children"] as const;
const PACKAGE_KEYS = ["id", "name", "aliases"] as const;
const MILESTONE_KEYS = ["id", "name", "date", "zones"] as const;
const BLOCK_KEYS = ["tree", "disciplines", "packages", "milestones"] as const;

function zoneNode(raw: unknown, path: string, depth: number, ctx: Ctx, ids: Set<string>, count: { n: number }): ZoneNode | undefined {
  if (!isObject(raw)) {
    ctx.errors.push(`${path}: must be an object`);
    return undefined;
  }
  if (++count.n > MAX_ZONES) {
    if (count.n === MAX_ZONES + 1) ctx.errors.push(`zones.tree: at most ${MAX_ZONES} zones`);
    return undefined;
  }
  const o = pick(raw, ZONE_KEYS, path, ctx);
  const zid = id(o.id, `${path}.id`, ctx);
  const name = str(o.name, `${path}.name`, ctx, MAX_NAME_LENGTH, true);
  if (zid !== undefined) {
    if (ids.has(zid)) ctx.errors.push(`${path}.id: "${zid}" is used twice`);
    ids.add(zid);
  }
  const node: ZoneNode = { id: zid ?? "", name: name ?? "" };
  const level = str(o.level, `${path}.level`, ctx, 40, false);
  if (level !== undefined) node.level = level;
  const al = aliases(o.aliases, `${path}.aliases`, ctx);
  if (al) node.aliases = al;
  const sb = str(o.scopeBox, `${path}.scopeBox`, ctx, MAX_NAME_LENGTH, false);
  if (sb !== undefined) node.scopeBox = sb;
  const kids = list(o.children, `${path}.children`, ctx, MAX_ZONES);
  if (kids.length) {
    if (depth >= MAX_ZONE_DEPTH) ctx.errors.push(`${path}.children: the zone tree has at most ${MAX_ZONE_DEPTH} levels (building → level → area)`);
    else {
      const children = kids.map((k, i) => zoneNode(k, `${path}.children[${i}]`, depth + 1, ctx, ids, count)).filter((k): k is ZoneNode => !!k);
      if (children.length) node.children = children;
    }
  }
  return node;
}

/**
 * Reads the `zones` block (plain JSON, already parsed). Never throws. Structure problems (wrong
 * types, bad or repeated ids, a tree deeper than three levels, over a limit) are errors; unknown
 * keys, personal keys, repeated aliases and milestone zones that do not exist are warnings and are
 * dropped. A missing block (`undefined`) gives an empty one, so old project files still read.
 */
export function parseZones(raw: unknown): ZonesParse {
  const ctx: Ctx = { errors: [], warnings: [] };
  if (raw === undefined || raw === null) return { ok: true, zones: structuredCloneZones(EMPTY_ZONES), warnings: [] };
  if (!isObject(raw)) return { ok: false, errors: ["zones: must be an object"] };
  const o = pick(raw, BLOCK_KEYS, "zones", ctx);

  const ids = new Set<string>();
  const count = { n: 0 };
  const tree = list(o.tree, "zones.tree", ctx, MAX_ZONES)
    .map((n, i) => zoneNode(n, `zones.tree[${i}]`, 1, ctx, ids, count))
    .filter((n): n is ZoneNode => !!n);

  const disciplines: string[] = [];
  list(o.disciplines, "zones.disciplines", ctx, MAX_DISCIPLINES).forEach((d, i) => {
    const v = typeof d === "string" ? d.trim().toLowerCase() : d;
    const did = id(v, `zones.disciplines[${i}]`, ctx, DISCIPLINE_ID_RE);
    if (did === undefined) return;
    if (disciplines.includes(did)) ctx.warnings.push(`zones.disciplines[${i}]: "${did}" is listed twice, dropped`);
    else disciplines.push(did);
  });

  const pkgIds = new Set<string>();
  const packages: ZonePackage[] = [];
  list(o.packages, "zones.packages", ctx, MAX_PACKAGES).forEach((p, i) => {
    const path = `zones.packages[${i}]`;
    if (!isObject(p)) return void ctx.errors.push(`${path}: must be an object`);
    const po = pick(p, PACKAGE_KEYS, path, ctx);
    const pid = id(po.id, `${path}.id`, ctx);
    const name = str(po.name, `${path}.name`, ctx, MAX_NAME_LENGTH, true);
    if (pid === undefined || name === undefined) return;
    if (pkgIds.has(pid)) return void ctx.errors.push(`${path}.id: "${pid}" is used twice`);
    pkgIds.add(pid);
    const pkg: ZonePackage = { id: pid, name };
    const al = aliases(po.aliases, `${path}.aliases`, ctx);
    if (al) pkg.aliases = al;
    packages.push(pkg);
  });

  const msIds = new Set<string>();
  const milestones: Milestone[] = [];
  list(o.milestones, "zones.milestones", ctx, MAX_MILESTONES).forEach((m, i) => {
    const path = `zones.milestones[${i}]`;
    if (!isObject(m)) return void ctx.errors.push(`${path}: must be an object`);
    const mo = pick(m, MILESTONE_KEYS, path, ctx);
    const mid = id(mo.id, `${path}.id`, ctx);
    const name = str(mo.name, `${path}.name`, ctx, MAX_NAME_LENGTH, true);
    const date = mo.date;
    if (!isIsoDate(date)) ctx.errors.push(`${path}.date: must be a date written YYYY-MM-DD`);
    if (mid === undefined || name === undefined || !isIsoDate(date)) return;
    if (msIds.has(mid)) return void ctx.errors.push(`${path}.id: "${mid}" is used twice`);
    msIds.add(mid);
    const zones: string[] = [];
    list(mo.zones, `${path}.zones`, ctx, MAX_ZONES).forEach((z, j) => {
      if (typeof z !== "string" || !ids.has(z.trim())) ctx.warnings.push(`${path}.zones[${j}]: no zone "${String(z)}" in the tree, dropped`);
      else if (!zones.includes(z.trim())) zones.push(z.trim());
    });
    milestones.push({ id: mid, name, date, zones });
  });

  if (ctx.errors.length) return { ok: false, errors: ctx.errors };
  return { ok: true, zones: { tree, disciplines, packages, milestones }, warnings: ctx.warnings };
}

function structuredCloneZones(z: ZonesBlock): ZonesBlock {
  return JSON.parse(JSON.stringify(z)) as ZonesBlock;
}

function nodeToJson(n: ZoneNode): Record<string, unknown> {
  const o: Record<string, unknown> = { id: n.id, name: n.name };
  if (n.level) o.level = n.level;
  if (n.aliases?.length) o.aliases = [...n.aliases];
  if (n.scopeBox) o.scopeBox = n.scopeBox;
  if (n.children?.length) o.children = n.children.map(nodeToJson);
  return o;
}

/** The block as plain JSON for the project file: fixed key order, empty parts left out. `parseZones` reads it back unchanged. */
export function serializeZones(z: ZonesBlock): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (z.tree.length) o.tree = z.tree.map(nodeToJson);
  if (z.disciplines.length) o.disciplines = [...z.disciplines];
  if (z.packages.length) o.packages = z.packages.map((p) => (p.aliases?.length ? { id: p.id, name: p.name, aliases: [...p.aliases] } : { id: p.id, name: p.name }));
  if (z.milestones.length) o.milestones = z.milestones.map((m) => ({ id: m.id, name: m.name, date: m.date, zones: [...m.zones] }));
  return o;
}

// ---------------------------------------------------------------------------------------------
// Index and resolve

export type ZoneKind = "building" | "level" | "area";

/** One zone of the tree with what the tree around it says. */
export interface ZoneEntry {
  id: string;
  name: string;
  kind: ZoneKind;
  /** 1 for a top zone. */
  depth: number;
  parentId?: string;
  /** Ids from the top zone down to this one. */
  path: string[];
  /** The zone's own level, or the level of the zone it is in (`L12` for "L12 › Corridor"). */
  level?: string;
  aliases: string[];
  scopeBox?: string;
}

export interface ZoneIndex {
  zones: ZonesBlock;
  /** Depth-first, in tree order. */
  entries: ZoneEntry[];
  byId: Map<string, ZoneEntry>;
}

/**
 * Canonical level from a level name or a level hint: `L12`, `l-12`, `Level 12`, `12F`, `Tầng 12` → `L12`;
 * `B1`, `Hầm 1`, `Basement 1` → `B1`; `RF`, `Roof`, `Mái` → `RF`; `GF`, `Ground floor`, `Tầng trệt` → `L1`.
 * `T12` is a level only with `allowT` (in Vietnam `T1`, `T2` are often towers: "Tháp T1").
 * Anything else gives undefined.
 */
export function canonicalLevel(name: string, opts: { allowT?: boolean } = {}): string | undefined {
  const f = fold(name).replace(/[\s-]+/g, " ");
  const prefix = opts.allowT ? "l|lv|lvl|level|floor|fl|t|tang" : "l|lv|lvl|level|floor|fl|tang";
  let m = new RegExp(`^(?:${prefix})\\s?0*(\\d{1,3})$`).exec(f) ?? /^0*(\d{1,3})\s?(?:f|fl)$/.exec(f);
  if (m) return Number(m[1]) === 0 ? "L1" : `L${Number(m[1])}`;
  m = /^(?:b|basement|ham|tang ham)\s?0*(\d{1,2})$/.exec(f);
  if (m) return `B${Number(m[1])}`;
  if (/^(?:rf|roof|mai|tang mai)$/.test(f)) return "RF";
  if (/^(?:gf|g|ground|ground floor|tret|tang tret)$/.test(f)) return "L1";
  return undefined;
}

/** Builds the lookup the hint parser and the rank use. Kind: a zone with a level (or a level-like name) is a level, a zone inside a level is an area, others are buildings. */
export function indexZones(zones: ZonesBlock): ZoneIndex {
  const entries: ZoneEntry[] = [];
  const byId = new Map<string, ZoneEntry>();
  const walk = (n: ZoneNode, parent: ZoneEntry | undefined) => {
    const ownLevel = n.level ? (canonicalLevel(n.level) ?? n.level) : canonicalLevel(n.name);
    const kind: ZoneKind = ownLevel ? "level" : parent && (parent.kind === "level" || parent.kind === "area") ? "area" : "building";
    const e: ZoneEntry = {
      id: n.id,
      name: n.name,
      kind,
      depth: (parent?.depth ?? 0) + 1,
      path: [...(parent?.path ?? []), n.id],
      aliases: [...(n.aliases ?? [])],
    };
    if (parent) e.parentId = parent.id;
    const level = ownLevel ?? parent?.level;
    if (level) e.level = level;
    if (n.scopeBox) e.scopeBox = n.scopeBox;
    entries.push(e);
    byId.set(e.id, e);
    for (const c of n.children ?? []) walk(c, e);
  };
  for (const n of zones.tree) walk(n, undefined);
  return { zones, entries, byId };
}

export function resolveZone(index: ZoneIndex, id: string): ZoneEntry | undefined {
  return index.byId.get(id);
}

/** True when zone `id` is `ancestorId` or inside it. */
export function isWithinZone(index: ZoneIndex, id: string, ancestorId: string): boolean {
  return index.byId.get(id)?.path.includes(ancestorId) ?? false;
}

/** "Tower › L12 › Corridor". */
export function zoneLabel(index: ZoneIndex, id: string): string {
  const e = index.byId.get(id);
  if (!e) return id;
  return e.path.map((p) => index.byId.get(p)?.name ?? p).join(" › ");
}

// ---------------------------------------------------------------------------------------------
// Disciplines

/** Built-in discipline ids (AB.3). A project may list others in `zones.disciplines`. */
export const KNOWN_DISCIPLINES = ["arc", "str", "mep", "mep-hvac", "mep-pl", "mep-fp", "mep-el", "mep-elv", "fitout"] as const;

/** The discipline a sub-discipline belongs to: `mep-hvac` → `mep`; `arc` → `arc`. */
export function parentDiscipline(id: string): string {
  const i = id.indexOf("-");
  return i > 0 ? id.slice(0, i) : id;
}

/** True when `id` is `group` or a sub-discipline of it (`mep-hvac` is in `mep`). */
export function isInDiscipline(id: string, group: string): boolean {
  return id === group || id.startsWith(`${group}-`);
}

/** Upper-case label: `mep-hvac` → `MEP-HVAC`, `fitout` → `Fit-out`. */
export function disciplineLabel(id: string): string {
  return id === "fitout" ? "Fit-out" : id.toUpperCase();
}

/**
 * Fits a discipline to the ones a project lists: kept if listed; else its parent if listed
 * (`mep-el` → `mep`); else undefined. An empty list accepts everything.
 */
export function fitDiscipline(id: string, allowed: readonly string[]): string | undefined {
  if (!allowed.length || allowed.includes(id)) return id;
  const p = parentDiscipline(id);
  if (allowed.includes(p)) return p;
  return undefined;
}
