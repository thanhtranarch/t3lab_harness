/**
 * The Grid view's layout (roadmap/n-agent-teams-plan.md NP.2.9): how many panes, which chat is in
 * each, and which pane has the keys. Pure: a reducer plus the helpers the view needs (columns,
 * focus by position, the keys), and the browser's `localStorage` per project. A chat is in at
 * most one pane.
 */

export const GRID_SIZES = [2, 4, 6] as const;
export type GridSize = (typeof GRID_SIZES)[number];

export interface GridState {
  size: GridSize;
  /** One entry per pane, `null` for an empty one. */
  panes: (string | null)[];
  /** The pane with the keys. */
  focus: number;
}

export type GridAction =
  | { type: "size"; size: GridSize }
  /** "Add chat": the first empty pane, else the focused one; the chat moves when it is open elsewhere. */
  | { type: "put"; id: string }
  /** "Change": the chat takes pane `index`; when it was in another pane the two swap. */
  | { type: "replace"; index: number; id: string }
  | { type: "close"; index: number }
  | { type: "focus"; index: number }
  /** A list of chats (a team): the first fills pane 0, the grid is the smallest size that fits (at most 6). */
  | { type: "open"; ids: readonly string[] };

export const MAX_PANES = 6;

const emptyPanes = (n: number): (string | null)[] => Array.from({ length: n }, () => null);

export function emptyGrid(size: GridSize = 2): GridState {
  return { size, panes: emptyPanes(size), focus: 0 };
}

/** The smallest size that holds `n` chats. */
export function sizeFor(n: number): GridSize {
  return n <= 2 ? 2 : n <= 4 ? 4 : 6;
}

const clamp = (state: GridState, index: number) => Math.max(0, Math.min(state.size - 1, index));

/** The first pane that holds no chat, or -1. */
const firstEmpty = (panes: readonly (string | null)[]) => panes.findIndex((p) => p === null);

export function gridReducer(state: GridState, action: GridAction): GridState {
  switch (action.type) {
    case "size": {
      if (action.size === state.size) return state;
      const size = action.size;
      // Chats in panes that go away move into the empty panes that stay; the rest are closed.
      const kept = state.panes.slice(0, size);
      while (kept.length < size) kept.push(null);
      for (const id of state.panes.slice(size)) {
        if (id === null) continue;
        const free = firstEmpty(kept);
        if (free >= 0) kept[free] = id;
      }
      return { size, panes: kept, focus: Math.min(state.focus, size - 1) };
    }
    case "put": {
      if (state.panes.includes(action.id)) return { ...state, focus: state.panes.indexOf(action.id) };
      const free = firstEmpty(state.panes);
      const at = free >= 0 ? free : state.focus;
      const panes = state.panes.slice();
      panes[at] = action.id;
      return { ...state, panes, focus: at };
    }
    case "replace": {
      const at = clamp(state, action.index);
      const from = state.panes.indexOf(action.id);
      if (from === at) return { ...state, focus: at };
      const panes = state.panes.slice();
      // The chat leaves its old pane; the pane it takes gives its chat there (a swap), so none is lost.
      if (from >= 0) panes[from] = panes[at] ?? null;
      panes[at] = action.id;
      return { ...state, panes, focus: at };
    }
    case "close": {
      const at = clamp(state, action.index);
      if (state.panes[at] === null) return state;
      const panes = state.panes.slice();
      panes[at] = null;
      return { ...state, panes };
    }
    case "focus": {
      const at = clamp(state, action.index);
      return at === state.focus ? state : { ...state, focus: at };
    }
    case "open": {
      const ids = [...new Set(action.ids)].slice(0, MAX_PANES);
      if (!ids.length) return state;
      const size = sizeFor(ids.length);
      const panes = emptyPanes(size);
      ids.forEach((id, i) => (panes[i] = id));
      return { size, panes, focus: 0 };
    }
  }
}

/** The chat ids in the panes, in pane order. */
export const openIds = (state: GridState): string[] => state.panes.filter((p): p is string => p !== null);

// ---- layout -----------------------------------------------------------------------------------

/** Below this width one pane shows, with the switcher (the phone's rule). */
export const GRID_ONE_PANE_BELOW = 860;
/** Below this width the 6 grid is 2 × 3 and scrolls. */
export const GRID_THREE_COLS_FROM = 1100;

/** How many columns the grid has at this width: 2 = two columns, 4 = 2 × 2, 6 = 3 × 2 (2 × 3 when narrower). */
export function gridCols(size: GridSize, width: number): number {
  if (width < GRID_ONE_PANE_BELOW) return 1;
  if (size === 2) return 2;
  if (size === 4) return 2;
  return width < GRID_THREE_COLS_FROM ? 2 : 3;
}

export type Direction = "left" | "right" | "up" | "down";

/** The pane next to `from` in a direction, by position; the same pane at an edge. */
export function moveFocus(state: GridState, dir: Direction, cols: number): number {
  const from = state.focus;
  if (cols <= 1) {
    // One pane shows: any direction steps through the panes.
    const step = dir === "left" || dir === "up" ? -1 : 1;
    return Math.max(0, Math.min(state.size - 1, from + step));
  }
  const row = Math.floor(from / cols);
  const col = from % cols;
  const rows = Math.ceil(state.size / cols);
  const r = dir === "up" ? row - 1 : dir === "down" ? row + 1 : row;
  const c = dir === "left" ? col - 1 : dir === "right" ? col + 1 : col;
  if (r < 0 || r >= rows || c < 0 || c >= cols) return from;
  const to = r * cols + c;
  return to < state.size ? to : from;
}

// ---- keys -------------------------------------------------------------------------------------

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** What a key does in the grid: focus pane `index` (and put the caret in its composer, `composer`), or nothing. */
export type GridKey = { index: number; composer: boolean } | undefined;

const ARROWS: Record<string, Direction> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/** Ctrl + 1…6 focuses pane n and its composer; Ctrl + Alt + an arrow moves the focus by position. */
export function gridKey(e: KeyLike, state: GridState, cols: number): GridKey {
  if (!e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
  if (!e.altKey) {
    const n = /^[1-6]$/.test(e.key) ? Number(e.key) : /^Digit([1-6])$/.exec(e.code ?? "") ? Number((e.code ?? "").slice(5)) : 0;
    return n >= 1 && n <= state.size ? { index: n - 1, composer: true } : undefined;
  }
  const dir = ARROWS[e.key];
  return dir ? { index: moveFocus(state, dir, cols), composer: false } : undefined;
}

/** Typing goes only to the focused pane: a key typed into any other pane's field is held back. */
export const acceptsTyping = (state: GridState, pane: number): boolean => pane === state.focus;

// ---- storage ----------------------------------------------------------------------------------

export const gridKeyFor = (projectId: string) => `t3lab.grid.${projectId}`;

type Store = Pick<Storage, "getItem" | "setItem">;

const browserStore = (): Store | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** Reads a saved layout and repairs it: a wrong size, a chat twice or a focus out of range never reach the view. */
export function parseGrid(raw: string | null | undefined): GridState {
  try {
    const v = JSON.parse(raw ?? "null") as { size?: unknown; panes?: unknown; focus?: unknown } | null;
    const size: GridSize = v?.size === 4 || v?.size === 6 ? v.size : 2;
    const seen = new Set<string>();
    const list = Array.isArray(v?.panes) ? (v.panes as unknown[]) : [];
    const panes = emptyPanes(size).map((_, i) => {
      const id = list[i];
      if (typeof id !== "string" || !id || seen.has(id)) return null;
      seen.add(id);
      return id;
    });
    const focus = typeof v?.focus === "number" && Number.isInteger(v.focus) ? Math.max(0, Math.min(size - 1, v.focus)) : 0;
    return { size, panes, focus };
  } catch {
    return emptyGrid();
  }
}

export function loadGrid(projectId: string, store: Store | undefined = browserStore()): GridState {
  if (!projectId) return emptyGrid();
  try {
    return parseGrid(store?.getItem(gridKeyFor(projectId)));
  } catch {
    return emptyGrid();
  }
}

export function saveGrid(projectId: string, state: GridState, store: Store | undefined = browserStore()): void {
  if (!projectId) return;
  try {
    store?.setItem(gridKeyFor(projectId), JSON.stringify(state));
  } catch {
    // A full or blocked store: the layout is kept for this session only.
  }
}
