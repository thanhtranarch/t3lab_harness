/**
 * What is open in Revit right now, as one short line the model gets with each message (the owner's
 * decision of 2026-12-11, question 22): file, active view and how many elements are selected, read
 * with the add-in's get_revit_context (and get_selection when the context has no count).
 *
 * Every running Revit window is read, whatever its version (one part per window, at most
 * MAX_WINDOWS). The line is kept for a short time, so a quick follow-up does not ask Revit again,
 * and a busy or closed Revit gives no line instead of holding up the message.
 */
import type { HostAddinInstance } from "@t3lab/protocol";
import { resultText, type HostLane, type WireCallResult } from "./client.js";

/** What the live context needs of a host: its windows and a tool call (a HostClient or a HostAdapter transport). */
export interface HostLiveClient {
  scan(): Promise<HostAddinInstance[]>;
  callTool(name: string, args: Record<string, unknown>, o: { port?: number; timeoutMs?: number; agent?: string; lane?: HostLane }): Promise<WireCallResult>;
}

/** How long a line is reused (ms). */
export const LIVE_CONTEXT_TTL_MS = 15_000;
/** How long one read may take before the message goes without it (ms). */
export const LIVE_CONTEXT_TIMEOUT_MS = 3_000;
/** Revit windows named in the line; more are counted. */
export const MAX_WINDOWS = 3;

type Row = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Row | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);

function parse(text: string): Row | undefined {
  try {
    return obj(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** The open file of a get_revit_context answer (the field names differ between add-in versions). */
export function contextFile(c: Row): string {
  const docs = [c.documents, c.open_documents, c.models].find(Array.isArray) as unknown[] | undefined;
  const rows = (docs ?? []).map(obj).filter((d): d is Row => !!d);
  const active = rows.find((d) => d.active === true || d.is_active === true) ?? rows[0];
  const doc = obj(c.document) ?? obj(c.active_document);
  return str(c.document) || str(c.active_document) || str(doc?.title) || str(doc?.name) || str(active?.title) || str(active?.name) || str(active?.path_name);
}

/** The active view of a get_revit_context answer: its name and type. */
export function contextView(c: Row): string {
  const v = obj(c.active_view) ?? obj(c.view) ?? obj(c.activeView);
  if (v) {
    const name = str(v.name) || str(v.title);
    const type = str(v.type) || str(v.view_type);
    return name ? (type && type !== name ? `${name} (${type})` : name) : "";
  }
  return str(c.active_view) || str(c.view);
}

/** The number of selected elements, when the answer has one. */
export function selectionCount(c: Row): number | undefined {
  const s = c.selection;
  if (Array.isArray(s)) return s.length;
  const so = obj(s);
  return num(c.selection_count) ?? num(c.selected_count) ?? num(c.selected) ?? num(so?.count) ?? (Array.isArray(so?.elements) ? (so!.elements as unknown[]).length : undefined) ?? (Array.isArray(so?.ids) ? (so!.ids as unknown[]).length : undefined);
}

export interface WindowState {
  instance: HostAddinInstance;
  file?: string;
  view?: string;
  selected?: number;
}

/** The line for the model, or "" when nothing is known. */
export function liveLine(windows: WindowState[]): string {
  const parts = windows.slice(0, MAX_WINDOWS).map((w) => {
    const bits = [w.file ? `file ${w.file}` : "", w.view ? `view ${w.view}` : "", w.selected !== undefined ? `${w.selected} element${w.selected === 1 ? "" : "s"} selected` : ""].filter(Boolean);
    if (!bits.length) return "";
    const which = windows.length > 1 ? `Revit ${w.instance.hostVersion ? str(w.instance.hostVersion).split(" ")[0] : ""} on port ${w.instance.port}`.replace(/\s+/g, " ") : "";
    return which ? `${which}: ${bits.join(", ")}` : bits.join(", ");
  }).filter(Boolean);
  if (!parts.length) return "";
  const more = windows.length > MAX_WINDOWS ? `; ${windows.length - MAX_WINDOWS} more Revit windows are open` : "";
  return `Revit right now (read when this message was sent; it may have changed): ${parts.join("; ")}${more}. Read the model with the revit tools before relying on this.`;
}

/** Reads and keeps the live Revit line. `tools`: the add-in's tool names (the last list the server has). */
export class HostLiveContext {
  private kept?: { at: number; line: string };
  private reading?: Promise<string>;

  constructor(
    private readonly client: HostLiveClient,
    private readonly tools: () => string[],
    private readonly o: { ttlMs?: number; timeoutMs?: number; now?: () => number } = {},
  ) {}

  /** The last line read, while it is fresh; undefined otherwise (the Context Inspector's estimate). */
  cached(): string | undefined {
    const k = this.kept;
    return k && this.now() - k.at < (this.o.ttlMs ?? LIVE_CONTEXT_TTL_MS) && k.line ? k.line : undefined;
  }

  /** The line now: the kept one while fresh, else read again (one read at a time). "" when Revit is not open or does not answer. */
  async line(): Promise<string> {
    const k = this.kept;
    if (k && this.now() - k.at < (this.o.ttlMs ?? LIVE_CONTEXT_TTL_MS)) return k.line;
    this.reading ??= this.read().then(
      (line) => {
        this.kept = { at: this.now(), line };
        return line;
      },
      () => "",
    ).finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private async read(): Promise<string> {
    const names = new Set(this.tools());
    if (!names.has("get_revit_context")) return "";
    const timeoutMs = this.o.timeoutMs ?? LIVE_CONTEXT_TIMEOUT_MS;
    const deadline = <T>(p: Promise<T>) => Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs).unref?.())]);
    const running = ((await deadline(this.client.scan())) ?? []).filter((i) => i.supported && !i.authMissing);
    const windows = await Promise.all(
      running.slice(0, MAX_WINDOWS).map(async (instance): Promise<WindowState> => {
        const call = async (name: string) => {
          const r = await deadline(this.client.callTool(name, {}, { port: instance.port, timeoutMs, lane: "person", agent: "T3Lab Harness context" }).catch(() => undefined));
          return r && !r.isError ? parse(resultText(r)) : undefined;
        };
        const c = await call("get_revit_context");
        const file = (c && contextFile(c)) || str(instance.activeDocument);
        const view = c ? contextView(c) : "";
        let selected = c ? selectionCount(c) : undefined;
        if (selected === undefined && c && names.has("get_selection")) {
          const s = await call("get_selection");
          if (s) selected = selectionCount(s) ?? num(s.count) ?? (Array.isArray(s.elements) ? s.elements.length : undefined);
        }
        return { instance, ...(file ? { file } : {}), ...(view ? { view } : {}), ...(selected !== undefined ? { selected } : {}) };
      }),
    );
    return liveLine([...windows, ...running.slice(MAX_WINDOWS).map((instance) => ({ instance }))]);
  }
}
