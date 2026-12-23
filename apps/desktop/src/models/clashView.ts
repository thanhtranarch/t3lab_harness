import { CLASH_STATUSES, type Clash, type ClashElement, type ClashStatus } from "@t3lab/protocol";

/** State of the Clashes view: filters, grouping and the user's selection. */
export interface ClashViewState {
  query: string;
  /** Statuses shown; empty = all. */
  statuses: ClashStatus[];
  /** One test only; "" = every test. */
  test: string;
  groupByTest: boolean;
  /** Groups the user folded. */
  collapsed: string[];
  selected: string[];
  /** The clash shown in the detail card. */
  focused?: string;
}

export type ClashViewAction =
  | { type: "query"; query: string }
  | { type: "toggleStatus"; status: ClashStatus }
  | { type: "test"; test: string }
  | { type: "groupByTest"; on: boolean }
  | { type: "toggleGroup"; test: string }
  | { type: "toggleSelect"; id: string }
  | { type: "selectAll"; ids: string[] }
  | { type: "clearSelection" }
  | { type: "focus"; id: string | undefined }
  | { type: "reset" };

export const initialClashView: ClashViewState = { query: "", statuses: [], test: "", groupByTest: true, collapsed: [], selected: [] };

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function clashViewReducer(s: ClashViewState, a: ClashViewAction): ClashViewState {
  switch (a.type) {
    case "query":
      return { ...s, query: a.query };
    case "toggleStatus": {
      const statuses = toggle(s.statuses, a.status);
      // All ticked is the same as none: show everything.
      return { ...s, statuses: statuses.length === CLASH_STATUSES.length ? [] : statuses };
    }
    case "test":
      return { ...s, test: a.test };
    case "groupByTest":
      return { ...s, groupByTest: a.on };
    case "toggleGroup":
      return { ...s, collapsed: toggle(s.collapsed, a.test) };
    case "toggleSelect":
      return { ...s, selected: toggle(s.selected, a.id) };
    case "selectAll": {
      const all = a.ids.every((id) => s.selected.includes(id));
      return { ...s, selected: all ? s.selected.filter((id) => !a.ids.includes(id)) : [...new Set([...s.selected, ...a.ids])] };
    }
    case "clearSelection":
      return { ...s, selected: [] };
    case "focus":
      return a.id === undefined ? { ...s, focused: undefined } : { ...s, focused: a.id };
    case "reset":
      return { ...initialClashView, groupByTest: s.groupByTest };
  }
}

const elText = (e: ClashElement) => [e.name, e.type, e.layer, e.file, e.guid, e.elementId?.toString()].filter(Boolean).join(" ");

/** Clashes that pass the filters, in report order. */
export function visibleClashes(s: ClashViewState, clashes: Clash[]): Clash[] {
  const words = s.query.toLowerCase().split(/\s+/).filter(Boolean);
  return clashes.filter((c) => {
    if (s.test && c.test !== s.test) return false;
    if (s.statuses.length && !s.statuses.includes(c.status)) return false;
    if (!words.length) return true;
    const hay = [c.name, c.test, c.grid, c.level, c.description, elText(c.a), elText(c.b)].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export interface ClashGroup {
  test: string;
  clashes: Clash[];
  counts: Partial<Record<ClashStatus, number>>;
  collapsed: boolean;
}

/** One group per test (or one group of everything), with counts per status. */
export function clashGroups(s: ClashViewState, clashes: Clash[]): ClashGroup[] {
  const shown = visibleClashes(s, clashes);
  const groups = new Map<string, Clash[]>();
  for (const c of shown) {
    const k = s.groupByTest ? c.test : "";
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  return [...groups].map(([test, list]) => ({
    test,
    clashes: list,
    counts: list.reduce<Partial<Record<ClashStatus, number>>>((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}),
    collapsed: s.collapsed.includes(test),
  }));
}

/** What the header checkbox shows for the clashes the filters let through. */
export function selectionState(selected: string[], ids: string[]): "all" | "some" | "none" {
  const on = new Set(selected);
  const n = ids.filter((id) => on.has(id)).length;
  return n === 0 ? "none" : n === ids.length ? "all" : "some";
}

/** Counts per status over every clash (the filter chips). */
export function statusCounts(clashes: Clash[]): Record<ClashStatus, number> {
  const out = Object.fromEntries(CLASH_STATUSES.map((st) => [st, 0])) as Record<ClashStatus, number>;
  for (const c of clashes) out[c.status]++;
  return out;
}

/** What "Show in model" can do for a clash: the IFC viewer by GlobalId, Revit by ElementId. */
export function showTargets(c: Clash): { guids: string[]; elementIds: number[] } {
  return {
    guids: [c.a.guid, c.b.guid].filter((g): g is string => !!g),
    elementIds: [c.a.elementId, c.b.elementId].filter((n): n is number => n !== undefined),
  };
}
