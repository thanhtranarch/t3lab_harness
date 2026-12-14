/**
 * RAM guard next to Revit (LM06). Decides whether a local model may be loaded now, from the last
 * memory report of the Shell (O16) and the size of the model. While Revit runs it never lets a load
 * push free RAM below the margin: it unloads the models already loaded, moves the request to a
 * smaller installed model (the advised one first, LM04), or refuses with a clear message.
 * No model id is in this code: sizes come from the server, the advised tag from the advice file.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_MODEL_ADVICE,
  DEFAULT_RAM_GUARD,
  RamGuardSettingsPatchSchema,
  type ModelAdviceFile,
  type RamGuardPayload,
  type RamGuardSettings,
  type RamGuardState,
  type RamSnapshot,
} from "@t3lab/protocol";
import { adviseModel } from "./modelAdvice.js";

const MB = 1024 ** 2;
const RECENT_MAX = 20;
/** Free RAM within this share above the margin after a load gives a warning. */
const WARN_BAND = 1.25;

export interface LocalModelSize {
  id: string;
  sizeBytes: number;
}

/** What the guard needs from a local model server. Ollama's is `ollamaOps`. */
export interface LocalModelOps {
  installed(accountId: string): Promise<LocalModelSize[]>;
  loaded(accountId: string): Promise<LocalModelSize[]>;
  unload(accountId: string, model: string): Promise<void>;
}

export type GuardVerdict =
  | { allow: true; model: string; notes: RamGuardPayload[] }
  | { allow: false; notes: RamGuardPayload[]; message: string };

/** Ollama treats "name" and "name:latest" as the same model. */
const sameModel = (a: string, b: string) => (a.includes(":") ? a : `${a}:latest`) === (b.includes(":") ? b : `${b}:latest`);

export class RamGuard {
  private settings: RamGuardSettings = { ...DEFAULT_RAM_GUARD };
  private snap: (RamSnapshot & { at: string }) | null = null;
  private readonly recent: (RamGuardPayload & { at: string })[] = [];
  private listeners = new Set<(p: RamGuardPayload) => void>();

  constructor(
    private readonly ops: LocalModelOps,
    /** The local accounts the guard looks after (accounts on this PC). */
    private readonly localAccounts: () => string[],
    private readonly file: string | null = null,
    private readonly advice: () => ModelAdviceFile = () => DEFAULT_MODEL_ADVICE,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Reads the saved settings; a broken file is ignored. */
  load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const r = RamGuardSettingsPatchSchema.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
      if (r.success) this.settings = this.merge(r.data);
    } catch {
      // keep the defaults
    }
  }

  private merge(p: Partial<RamGuardSettings>): RamGuardSettings {
    const next = { ...this.settings };
    for (const [k, v] of Object.entries(p)) if (v !== undefined) (next as Record<string, unknown>)[k] = v;
    return next;
  }

  set(patch: Partial<RamGuardSettings>): RamGuardState {
    this.settings = this.merge(patch);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(this.settings, null, 2)}\n`);
      renameSync(tmp, this.file);
    }
    return this.state();
  }

  state(): RamGuardState {
    return { settings: { ...this.settings }, snapshot: this.snap ? { ...this.snap } : null, recent: [...this.recent] };
  }

  /** Notes that happen outside a run (pressure unloads). A run's own notes go to its events. */
  onNote(fn: (p: RamGuardPayload) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private note(p: RamGuardPayload): RamGuardPayload {
    this.recent.push({ ...p, at: this.now().toISOString() });
    if (this.recent.length > RECENT_MAX) this.recent.shift();
    return p;
  }

  /** A memory report from the Shell. With `event`, the watcher fired: unload what is loaded when the settings say so. */
  async report(snapshot: RamSnapshot, event?: "lowFreeRam" | "revitGrowth"): Promise<RamGuardState> {
    this.snap = { ...snapshot, at: this.now().toISOString() };
    if (event && this.settings.enabled && this.settings.unloadOnPressure && snapshot.revitWorkingSetBytes !== null) {
      for (const accountId of this.localAccounts()) {
        const unloaded = await this.unloadAll(accountId);
        if (unloaded.length) {
          const p = this.note({ kind: "unloaded", accountId, model: unloaded[0]!, unloaded, needMb: 0, freeMb: snapshot.freeRamBytes / MB, marginMb: this.settings.marginMb, revitMb: snapshot.revitWorkingSetBytes / MB });
          for (const fn of this.listeners) fn(p);
        }
      }
    }
    return this.state();
  }

  private async unloadAll(accountId: string, except?: string): Promise<string[]> {
    const done: string[] = [];
    let loaded: LocalModelSize[] = [];
    try {
      loaded = await this.ops.loaded(accountId);
    } catch {
      return done;
    }
    for (const m of loaded) {
      if (except && sameModel(m.id, except)) continue;
      try {
        await this.ops.unload(accountId, m.id);
        done.push(m.id);
      } catch {
        // the server did not answer: the model stays loaded
      }
    }
    return done;
  }

  /**
   * May `model` on this account be loaded now? Only while Revit runs and the guard is on; a model that is already loaded
   * costs nothing. Returns the model to use (the same, or a smaller one) and the notes to put in the run.
   */
  async guardLoad(accountId: string, model: string): Promise<GuardVerdict> {
    const s = this.settings;
    const snap = this.snap;
    if (!s.enabled || !snap || snap.revitWorkingSetBytes === null) return { allow: true, model, notes: [] };
    let installed: LocalModelSize[];
    let loaded: LocalModelSize[];
    try {
      [installed, loaded] = await Promise.all([this.ops.installed(accountId), this.ops.loaded(accountId)]);
    } catch {
      return { allow: true, model, notes: [] }; // server not answering: nothing to protect, the request fails on its own
    }
    if (loaded.some((m) => sameModel(m.id, model))) return { allow: true, model, notes: [] };
    const file = this.advice();
    const overhead = file.overheadGb * 1024;
    const sizeMb = (id: string) => {
      const m = installed.find((x) => sameModel(x.id, id));
      return m ? m.sizeBytes / MB + overhead : undefined;
    };
    const need = sizeMb(model);
    if (need === undefined) return { allow: true, model, notes: [] }; // size unknown: let the server decide
    const freeMb = snap.freeRamBytes / MB;
    const revitMb = snap.revitWorkingSetBytes / MB;
    const base = { accountId, model, needMb: need, freeMb, marginMb: s.marginMb, revitMb };
    if (freeMb - need >= s.marginMb) {
      const warn = freeMb - need < s.marginMb * WARN_BAND ? [this.note({ kind: "warning", ...base })] : [];
      return { allow: true, model, notes: warn };
    }
    const notes: RamGuardPayload[] = [];
    // 1. Free the room by unloading what is loaded.
    const loadedMb = loaded.reduce((n, m) => n + m.sizeBytes / MB, 0);
    let room = freeMb;
    if (s.unloadOnPressure && loadedMb > 0 && freeMb + loadedMb - need >= s.marginMb) {
      const unloaded = await this.unloadAll(accountId);
      if (unloaded.length) {
        notes.push(this.note({ kind: "unloaded", ...base, unloaded }));
        return { allow: true, model, notes };
      }
    }
    if (s.unloadOnPressure) room = freeMb + loadedMb;
    // 2. A smaller installed model that fits: the advised one first.
    if (s.action === "switch") {
      const fits = (id: string) => {
        const n = sizeMb(id);
        return n !== undefined && n < need && room - n >= s.marginMb;
      };
      const advised = adviseModel({ totalRamBytes: snap.totalRamBytes, freeRamBytes: Math.max(0, (room - s.marginMb) * MB), gpus: [] }, file).advised;
      const pick = (advised && !sameModel(advised.tag, model) && installed.find((m) => sameModel(m.id, advised.tag) && fits(m.id))?.id)
        || installed.filter((m) => !sameModel(m.id, model) && fits(m.id)).sort((a, b) => b.sizeBytes - a.sizeBytes)[0]?.id;
      if (pick) {
        if (s.unloadOnPressure && loadedMb > 0) {
          const unloaded = await this.unloadAll(accountId, pick);
          if (unloaded.length) notes.push(this.note({ kind: "unloaded", ...base, unloaded }));
        }
        notes.push(this.note({ kind: "switched", ...base, to: pick }));
        return { allow: true, model: pick, notes };
      }
    }
    // 3. Stop cleanly.
    const refused = this.note({ kind: "refused", ...base });
    return {
      allow: false,
      notes: [...notes, refused],
      message: `Not loaded, to keep Revit running: ${model} needs about ${Math.round(need)} MB, ${Math.round(freeMb)} MB are free and ${s.marginMb} MB must stay free. Close something, pick a smaller model, or use a cloud model.`,
    };
  }
}

/** Ollama's model list, loaded list and unload (keep_alive 0). */
export function ollamaOps(baseUrl: (accountId: string) => string | undefined, fetchImpl: typeof fetch = fetch): LocalModelOps {
  const url = (id: string, path: string) => {
    const b = baseUrl(id);
    if (!b) throw new Error("no address");
    return new URL(path, b.endsWith("/") ? b : `${b}/`).toString();
  };
  const list = async (id: string, path: string): Promise<LocalModelSize[]> => {
    const res = await fetchImpl(url(id, path), { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { models?: { name?: unknown; size?: unknown }[] };
    return (body.models ?? []).flatMap((m) => (typeof m.name === "string" && typeof m.size === "number" ? [{ id: m.name, sizeBytes: m.size }] : []));
  };
  return {
    installed: (id) => list(id, "api/tags"),
    loaded: (id) => list(id, "api/ps"),
    unload: async (id, model) => {
      const res = await fetchImpl(url(id, "api/generate"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    },
  };
}
