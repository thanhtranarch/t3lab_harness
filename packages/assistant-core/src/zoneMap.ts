/**
 * The zone map (roadmap/ab-bim-assistant.md AB.10, card BA11): a matrix of counts, levels ×
 * disciplines, each cell the open cards plus the open issues there, with a number in every cell and
 * a "due this week" mark. A heat grid of numbers, not a grid of chats (QN15 is not affected).
 *
 * Pure: the caller gives the cards, the issues (as plain items) and today's date.
 */
import type { Card } from "./cards.js";
import { isOpen } from "./cards.js";
import { daysBetween } from "./text.js";
import { canonicalLevel, disciplineLabel, isInDiscipline, parentDiscipline, type ZoneIndex } from "./zones.js";

/** An open issue as the map counts it. */
export interface MapIssue {
  id: string;
  /** A zone id, when the issue was placed in one. */
  zoneId?: string;
  /** The issue's level (`location.level`), used when there is no zone. */
  level?: string;
  discipline?: string;
  /** `YYYY-MM-DD`. */
  due?: string;
}

export interface ZoneMapRow {
  /** The level zone id, or `unsorted` for items with no level. */
  zoneId: string;
  /** "Tower L12". */
  label: string;
  /** The building zone above the level, when there is one. */
  group?: string;
}

export interface ZoneMapCell {
  zoneId: string;
  discipline: string;
  cards: number;
  issues: number;
  total: number;
  /** An item here is due within `dueDays` (default 7) or overdue. */
  dueSoon: boolean;
  /** 0 none, 1 low (1–2), 2 high (3+). The UI shades by it and always shows the number too. */
  level: 0 | 1 | 2;
}

export interface ZoneMap {
  rows: ZoneMapRow[];
  /** Discipline columns, in the project's order, then `other` when some items have none. */
  columns: string[];
  /** `cells[row][column]`. */
  cells: ZoneMapCell[][];
  total: number;
}

export const UNSORTED_ROW = "unsorted";
export const OTHER_COLUMN = "other";

const shade = (n: number): 0 | 1 | 2 => (n === 0 ? 0 : n <= 2 ? 1 : 2);

/** The level zone a zone is on (itself when it is a level; its level ancestor for an area). */
function levelZone(index: ZoneIndex, zoneId: string): string | undefined {
  const e = index.byId.get(zoneId);
  if (!e) return undefined;
  for (const id of [...e.path].reverse()) if (index.byId.get(id)?.kind === "level") return id;
  return undefined;
}

/** Builds the matrix. Rows: every level zone of the tree, the top first (tree order reversed), then "unsorted" when needed. */
export function buildZoneMap(index: ZoneIndex, cards: readonly Card[], issues: readonly MapIssue[], o: { today: string; dueDays?: number }): ZoneMap {
  const dueDays = o.dueDays ?? 7;
  const levelRows: ZoneMapRow[] = [];
  const buildings = index.entries.filter((e) => e.depth === 1);
  // Top of the building first, as on a section: the last building of the tree (often the tower) first.
  for (const b of [...buildings].reverse()) {
    const levels = index.entries.filter((e) => e.kind === "level" && e.path.includes(b.id));
    for (const l of [...levels].reverse()) levelRows.push({ zoneId: l.id, label: l.id === b.id ? l.name : `${b.name} ${l.name}`, ...(l.id !== b.id ? { group: b.name } : {}) });
  }
  const byLevelName = new Map<string, string>();
  for (const e of index.entries) if (e.kind === "level" && e.level && !byLevelName.has(e.level)) byLevelName.set(e.level, e.id);

  const listed = index.zones.disciplines;
  const column = (d: string | undefined): string => {
    if (!d) return OTHER_COLUMN;
    if (!listed.length) return parentDiscipline(d);
    if (listed.includes(d)) return d;
    const up = listed.find((l) => isInDiscipline(d, l));
    return up ?? OTHER_COLUMN;
  };
  type Item = { row: string; col: string; card: boolean; due?: string };
  const items: Item[] = [];
  for (const c of cards) {
    if (!isOpen(c) || c.kind !== "task") continue;
    const row = (c.zone && levelZone(index, c.zone.value)) ?? UNSORTED_ROW;
    items.push({ row, col: column(c.discipline?.value), card: true, ...(c.due ? { due: c.due.date } : {}) });
  }
  for (const i of issues) {
    const lv = i.level ? canonicalLevel(i.level) ?? i.level : undefined;
    const row = (i.zoneId && levelZone(index, i.zoneId)) ?? (lv ? byLevelName.get(lv) : undefined) ?? UNSORTED_ROW;
    items.push({ row, col: column(i.discipline?.toLowerCase()), card: false, ...(i.due ? { due: i.due } : {}) });
  }

  const columns = listed.length ? [...listed] : [...new Set(items.map((i) => i.col).filter((c) => c !== OTHER_COLUMN))].sort();
  if (items.some((i) => i.col === OTHER_COLUMN)) columns.push(OTHER_COLUMN);
  const rows = [...levelRows];
  if (items.some((i) => i.row === UNSORTED_ROW)) rows.push({ zoneId: UNSORTED_ROW, label: "Unsorted" });

  const cells = rows.map((r) =>
    columns.map((col): ZoneMapCell => {
      const here = items.filter((i) => i.row === r.zoneId && i.col === col);
      const cardsN = here.filter((i) => i.card).length;
      const total = here.length;
      return {
        zoneId: r.zoneId,
        discipline: col,
        cards: cardsN,
        issues: total - cardsN,
        total,
        dueSoon: here.some((i) => i.due !== undefined && daysBetween(o.today, i.due) <= dueDays),
        level: shade(total),
      };
    }),
  );
  return { rows, columns, cells, total: items.length };
}

/** Column heading: `MEP-HVAC`, `Fit-out`, or "Other". */
export function zoneMapColumnLabel(col: string): string {
  return col === OTHER_COLUMN ? "Other" : disciplineLabel(col);
}
