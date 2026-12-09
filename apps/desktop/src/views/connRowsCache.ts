import type { RowStatus } from "./connSummary";

/**
 * The last statuses of the Connections section list, so the rows show at once: in memory for the
 * life of the window, and in localStorage for the next start of the app. Only what the row shows
 * is kept (a status, the key of its text, a count): no account, key or path. A status from here is shown
 * as "last known" until the Core has answered again.
 */
export type ConnRows = Record<string, RowStatus>;

export const CONN_ROWS_KEY = "t3.conn.rows.v1";
const KEY = /^[A-Za-z]\w*\.\w+$/;
const STATUSES =new Set(["ok", "warn", "err", "run", "ring"]);

type Store = Pick<Storage, "getItem" | "setItem">;

function browserStore(): Store | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Only well-formed rows: a file from another version, or one changed by hand, is ignored. */
export function parseConnRows(text: string | null | undefined): ConnRows {
  const out: ConnRows = {};
  if (!text) return out;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const r = v as { status?: unknown; key?: unknown; count?: unknown; parts?: unknown };
    const part = (p: unknown): { key: string; count?: number } | undefined => {
      if (!p || typeof p !== "object") return undefined;
      const { key, count } = p as { key?: unknown; count?: unknown };
      if (typeof key !== "string" || !KEY.test(key)) return undefined;
      if (count !== undefined && (typeof count !== "number" || !Number.isFinite(count))) return undefined;
      return { key, ...(count === undefined ? {} : { count }) };
    };
    if (typeof r.status !== "string" || !STATUSES.has(r.status)) continue;
    const head = part(r);
    if (!head) continue;
    // A combined row keeps its parts; one malformed part drops the whole row (it shows "…" until the Core answers).
    const parts = Array.isArray(r.parts) ? r.parts.map(part) : undefined;
    if (parts && (parts.length < 2 || parts.some((p) => !p))) continue;
    out[id] = { status: r.status, ...head, ...(parts ? { parts } : {}) } as RowStatus;
  }
  return out;
}

let memory: ConnRows | undefined;

/** The last known rows: from memory, else from the last run of the app. */
export function lastConnRows(store: Store | undefined = browserStore()): ConnRows {
  if (memory) return memory;
  let text: string | null = null;
  try {
    text = store?.getItem(CONN_ROWS_KEY) ?? null;
  } catch {
    // No storage (private mode): the rows show "…" until the Core answers, as on a first start.
  }
  return (memory = parseConnRows(text));
}

/** Keeps the rows the Core has just answered for; rows it has not answered for yet stay as they were. */
export function keepConnRows(rows: ConnRows, store: Store | undefined = browserStore()): void {
  const next = { ...lastConnRows(store), ...rows };
  if (JSON.stringify(next) === JSON.stringify(memory)) return;
  memory = next;
  try {
    store?.setItem(CONN_ROWS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or off: the rows are still kept for this window.
  }
}

/** For tests: forget what is in memory. */
export function forgetConnRows(): void {
  memory = undefined;
}
