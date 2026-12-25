/**
 * The free local model, as the person sets it up (roadmap/q-local-model.md):
 *
 * - LM03: the first-run choice (local, cloud, both), the pack list with its downloads, Settings → Local model;
 * - LM05: warm-up on chat open, keep-loaded times, Ollama pull and a copy with a larger context (`num_ctx`);
 * - LM17: packs imported from a folder (a network share or the Team sync folder) or a zip, and the IT policy
 *   (local model allowed, packs allowed, Internet or share only).
 *
 * No model id or model download URL is in this code: packs come from a manifest (the newest release's
 * `model-packs.json`, or one imported with the packs), Ollama tags from the person or the advice file.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { freemem, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import {
  DEFAULT_LOCAL_MODEL_SETTINGS,
  LocalModelSettingsPatchSchema,
  isLocalWhere,
  modelPackSize,
  ollamaContextName,
  packKind,
  packStage,
  FEATURE_OFF_MESSAGE,
  policyAllowsLocalModel,
  policyAllowsModelPack,
  policyAllowsPackDownload,
  validateModelPackManifest,
  type AdviceHardware,
  type ItPolicy,
  type LocalModelSettings,
  type LocalModelState,
  type LocalPackView,
  type LocalProbe,
  type ModelPack,
  type ModelPackKind,
  type ModelPackManifest,
  type OllamaPullStatus,
  type ProviderAccount,
  type WarmResult,
} from "@t3lab/protocol";
import { adviseModel, loadModelAdvice } from "./modelAdvice.js";
import { PackManager } from "./packs.js";
import type { BuiltinRuntime } from "./builtin.js";

export const MANIFEST_FILE = "model-packs.json";
const GB = 1024 ** 3;

export class LocalModelError extends Error {
  constructor(readonly code: "bad_request" | "not_found" | "policy" | "conflict", message: string) {
    super(message);
  }
}

export interface LocalModelServiceOptions {
  /** <data>/local-model; null keeps everything in memory (tests, an in-memory Core). */
  dir: string | null;
  packs: PackManager;
  builtin?: BuiltinRuntime;
  account: (id: string) => ProviderAccount | undefined;
  policy: () => ItPolicy;
  /** The newest release's pack list. Fetched only on the person's click. */
  manifestUrl?: string;
  /** The Team sync folder, when set: packs can be imported from it (LM17). */
  teamFolder?: () => string | undefined;
  /** Unzips an archive into a folder (LM17). Default: the system's tar, which reads zip files on Windows 10+ and macOS. */
  unzip?: (zip: string, into: string) => Promise<void>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** The Local model feature switch is off (not by the policy): the built-in model and downloads stop. */
  switchedOff?: () => boolean;
}

export class LocalModelService {
  private settings: LocalModelSettings = { ...DEFAULT_LOCAL_MODEL_SETTINGS };
  private manifest: ModelPackManifest | undefined;
  private manifestMeta: LocalModelState["manifest"] = { source: "none" };
  private probe: LocalProbe | undefined;
  private readonly pulls = new Map<string, OllamaPullStatus & { abort: AbortController }>();
  /** Packs waiting for the one that downloads now (one pack at a time, Q.4.2), in order. */
  private readonly waiting: { id: string; allowMetered: boolean }[] = [];
  private draining = false;

  constructor(private readonly o: LocalModelServiceOptions) {}

  private get fetch(): typeof fetch {
    return this.o.fetchImpl ?? globalThis.fetch;
  }

  /** Reads the saved settings and pack list; broken files are ignored. */
  load(): void {
    if (!this.o.dir) return;
    try {
      const r = LocalModelSettingsPatchSchema.safeParse(JSON.parse(readFileSync(join(this.o.dir, "settings.json"), "utf8")));
      if (r.success) this.settings = { ...this.settings, ...stripUndefined(r.data) };
    } catch {
      // defaults
    }
    try {
      const raw = JSON.parse(readFileSync(join(this.o.dir, MANIFEST_FILE), "utf8")) as { source?: "release" | "file"; at?: string; manifest?: unknown };
      const r = validateModelPackManifest(raw.manifest);
      if (r.ok) {
        this.manifest = r.manifest;
        this.manifestMeta = { source: raw.source ?? "file", ...(raw.at ? { at: raw.at } : {}) };
      }
    } catch {
      // no list yet
    }
  }

  private save(file: string, data: unknown): void {
    if (!this.o.dir) return;
    mkdirSync(this.o.dir, { recursive: true });
    const p = join(this.o.dir, file);
    writeFileSync(`${p}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
    renameSync(`${p}.tmp`, p);
  }

  /** The current settings (the cascade reads the slow-first-token time, LM08). */
  get(): LocalModelSettings {
    return { ...this.settings };
  }

  setSettings(patch: Partial<LocalModelSettings>): LocalModelState {
    this.settings = { ...this.settings, ...stripUndefined(patch) };
    this.save("settings.json", this.settings);
    return this.state();
  }

  /** Uses a pack list (from the release or an import) and keeps it. */
  setManifest(manifest: ModelPackManifest, source: "release" | "file"): void {
    this.manifest = manifest;
    this.manifestMeta = { source, at: (this.o.now?.() ?? new Date()).toISOString() };
    this.save(MANIFEST_FILE, { source, at: this.manifestMeta.at, manifest });
  }

  packList(): ModelPack[] {
    return this.manifest?.packs ?? [];
  }

  pack(id: string): ModelPack {
    const p = this.packList().find((x) => x.id === id);
    if (!p) throw new LocalModelError("not_found", `No model pack "${id}" in the pack list.`);
    return p;
  }

  /** Installed packs of one kind that the IT policy allows, in pack-list order, with their folders (LM20). */
  installedPacks(kind: ModelPackKind): { id: string; title: string; folder: string }[] {
    const p = this.o.policy();
    if (!policyAllowsLocalModel(p) || this.off()) return [];
    return this.packList()
      .filter((pack) => packKind(pack) === kind && policyAllowsModelPack(p, pack.id) && this.o.packs.status(pack).state === "installed")
      .map((pack) => ({ id: pack.id, title: pack.title, folder: this.o.packs.folderOf(pack) }));
  }

  private hardware(): AdviceHardware {
    return this.probe ?? { totalRamBytes: totalmem(), freeRamBytes: freemem(), gpus: [] };
  }

  /** The Shell's probe (memory, graphics, disk, metered network); the UI sends it with each state call. */
  setProbe(probe: LocalProbe | undefined): void {
    if (probe) this.probe = probe;
  }

  /** True while the last probe says the network is metered (downloads pause, Q.4.2). */
  metered(): boolean {
    return this.probe?.meteredNetwork === true;
  }

  state(): LocalModelState {
    const p = this.o.policy();
    const hw = this.hardware();
    const totalGb = hw.totalRamBytes / GB;
    const packs: LocalPackView[] = this.packList().map((pack) => {
      const st = this.o.packs.status(pack);
      return {
        id: pack.id,
        title: pack.title,
        kind: packKind(pack),
        stage: packStage(pack),
        license: pack.license,
        minRamGb: pack.minRamGb,
        size: modelPackSize(pack),
        fits: totalGb + 0.5 >= pack.minRamGb,
        allowed: policyAllowsModelPack(p, pack.id),
        state: st.state === "not-installed" || st.state === "partial" ? (this.waiting.some((w) => w.id === pack.id) ? "queued" : st.state) : st.state,
        done: st.done,
        ...(st.error ? { error: st.error } : {}),
      };
    });
    const shareFolder = this.o.teamFolder?.();
    return {
      settings: { ...this.settings },
      advice: adviseModel(hw, loadModelAdvice(this.o.dir ? dirname(this.o.dir) : undefined).file),
      manifest: { ...this.manifestMeta },
      packs,
      builtin: { state: this.o.builtin?.state() ?? "not-installed", ...(this.o.builtin?.error() ? { error: this.o.builtin.error()! } : {}) },
      pulls: [...this.pulls.values()].reverse().map(({ abort: _a, ...s }) => s),
      policy: { allowed: policyAllowsLocalModel(p), source: p.modelPackSource === "share" ? "share" : "internet" },
      ...(shareFolder ? { shareFolder } : {}),
    };
  }

  private off(): boolean {
    return this.o.switchedOff?.() === true;
  }

  /** The feature switch changed: off pauses downloads and pulls and ends the built-in model's process. Files stay. */
  async applySwitch(): Promise<void> {
    if (!this.off()) return;
    this.waiting.length = 0;
    const active = this.o.packs.activeId();
    const pack = active ? this.packList().find((x) => x.id === active) : undefined;
    if (pack) this.o.packs.pause(pack);
    this.close();
    await this.o.builtin?.stop();
  }

  private requireLocal(): void {
    if (this.off()) throw new LocalModelError("policy", FEATURE_OFF_MESSAGE);
    if (!policyAllowsLocalModel(this.o.policy())) throw new LocalModelError("policy", "Turned off by your organization's policy.");
  }

  /** Fetches the newest release's pack list (the person's click). */
  async refreshManifest(): Promise<LocalModelState> {
    this.requireLocal();
    if (!policyAllowsPackDownload(this.o.policy())) throw new LocalModelError("policy", "Your organization's policy allows model packs only from a team folder or a network share. Use Import.");
    if (!this.o.manifestUrl) throw new LocalModelError("not_found", "No pack list address is set in this build.");
    try {
      const res = await this.fetch(this.o.manifestUrl, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(res.status === 404 ? "the newest release has no model pack list yet" : `HTTP ${res.status}`);
      const r = validateModelPackManifest(await res.json());
      if (!r.ok) throw new Error(`the pack list is not valid: ${r.errors.slice(0, 3).join("; ")}`);
      this.setManifest(r.manifest, "release");
    } catch (err) {
      this.manifestMeta = { ...this.manifestMeta, error: `Could not get the pack list: ${err instanceof Error ? err.message : String(err)}` };
    }
    return this.state();
  }

  async installPack(id: string, allowMetered = false): Promise<LocalModelState> {
    this.requireLocal();
    const pack = this.pack(id);
    const p = this.o.policy();
    if (!policyAllowsModelPack(p, id)) throw new LocalModelError("policy", `Your organization's policy does not allow the pack "${id}".`);
    if (!policyAllowsPackDownload(p)) throw new LocalModelError("policy", "Your organization's policy allows model packs only from a team folder or a network share. Use Import.");
    const busy = this.o.packs.activeId();
    if (busy && busy !== id) {
      // One pack at a time: this one waits for the one that runs (first run: Standard after Starter).
      if (!this.waiting.some((w) => w.id === id)) this.waiting.push({ id, allowMetered });
      this.drain();
      return this.state();
    }
    try {
      await this.o.packs.install(pack, { allowMetered });
    } catch (err) {
      throw new LocalModelError("conflict", err instanceof Error ? err.message : String(err));
    }
    this.drain();
    return this.state();
  }

  /** Starts the waiting packs one after the other. A pack that fails or pauses does not stop the next one. */
  private drain(): void {
    if (this.draining) return;
    this.draining = true;
    void (async () => {
      try {
        for (;;) {
          await this.o.packs.settled();
          const next = this.waiting.shift();
          if (!next) break;
          const pack = this.packList().find((x) => x.id === next.id);
          const p = this.o.policy();
          if (!pack || !policyAllowsModelPack(p, pack.id) || !policyAllowsPackDownload(p)) continue;
          await this.o.packs.install(pack, { allowMetered: next.allowMetered }).catch(() => undefined);
        }
      } finally {
        this.draining = false;
      }
    })();
  }

  /** Packs waiting for their turn (the UI shows them as queued). */
  queued(): string[] {
    return this.waiting.map((w) => w.id);
  }

  /** Resolves when every started and waiting pack download ended (tests). */
  async packsSettled(): Promise<void> {
    for (let i = 0; i < 1000 && (this.draining || this.o.packs.activeId()); i++) {
      await this.o.packs.settled();
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  pausePack(id: string): LocalModelState {
    const i = this.waiting.findIndex((w) => w.id === id);
    if (i >= 0) this.waiting.splice(i, 1);
    this.o.packs.pause(this.pack(id));
    return this.state();
  }

  removePack(id: string): LocalModelState {
    try {
      this.o.packs.remove(this.pack(id));
    } catch (err) {
      throw new LocalModelError("conflict", err instanceof Error ? err.message : String(err));
    }
    return this.state();
  }

  /**
   * LM17: imports packs from a folder (a share, the Team sync folder, an unzipped offline pack) or a zip with
   * model-packs.json and one folder per pack. Every file is checked against the manifest's SHA-256 before it
   * is used; a pack with a missing or wrong file is skipped and nothing of it is kept. No network.
   */
  async importPacks(path: string, packIds?: string[]): Promise<{ imported: string[]; skipped: { id: string; reason: string }[]; state: LocalModelState }> {
    this.requireLocal();
    let root = resolve(path);
    let temp: string | undefined;
    if (!existsSync(root)) throw new LocalModelError("not_found", `Not found: ${path}`);
    try {
      if (statSync(root).isFile()) {
        if (!/\.zip$/i.test(root)) throw new LocalModelError("bad_request", "Choose a folder or a .zip file.");
        temp = await mkdtemp(join(tmpdir(), "t3-packs-"));
        await (this.o.unzip ?? systemUnzip)(root, temp);
        root = temp;
      }
      const listFile = [join(root, MANIFEST_FILE), join(root, "local-model", MANIFEST_FILE)].find((f) => existsSync(f));
      if (!listFile) throw new LocalModelError("not_found", `No ${MANIFEST_FILE} in ${path}.`);
      const r = validateModelPackManifest(JSON.parse(readFileSync(listFile, "utf8")));
      if (!r.ok) throw new LocalModelError("bad_request", `The pack list is not valid: ${r.errors.slice(0, 3).join("; ")}`);
      const base = dirname(listFile);
      const p = this.o.policy();
      const imported: string[] = [];
      const skipped: { id: string; reason: string }[] = [];
      for (const pack of r.manifest.packs) {
        if (packIds && !packIds.includes(pack.id)) continue;
        if (!policyAllowsModelPack(p, pack.id)) {
          skipped.push({ id: pack.id, reason: "not allowed by your organization's policy" });
          continue;
        }
        const why = await this.copyPack(base, pack);
        if (why) skipped.push({ id: pack.id, reason: why });
        else imported.push(pack.id);
      }
      // Keep the list so the imported packs show; the packs already known from another list stay.
      const known = new Map(this.packList().map((x) => [x.id, x]));
      for (const pack of r.manifest.packs) known.set(pack.id, pack);
      this.setManifest({ version: 1, packs: [...known.values()] }, this.manifestMeta.source === "release" ? "release" : "file");
      return { imported, skipped, state: this.state() };
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true });
    }
  }

  /** Copies one pack's files from `<base>/<pack id>/` after checking each SHA-256; undefined when done, else why not. */
  private async copyPack(base: string, pack: ModelPack): Promise<string | undefined> {
    if (this.o.packs.status(pack).state === "installed") return undefined;
    if (this.o.packs.activeId() === pack.id) return "it is downloading now";
    const src = join(base, pack.id);
    for (const f of pack.files) {
      const from = join(src, ...f.path.split("/"));
      if (!inside(src, from) || !existsSync(from)) return `${f.path} is missing`;
      if (statSync(from).size !== f.size) return `${f.path} has the wrong size`;
      if ((await sha256File(from)) !== f.sha256) return `${f.path} does not match its SHA-256`;
    }
    const dest = this.o.packs.folderOf(pack);
    for (const f of pack.files) {
      const to = join(dest, ...f.path.split("/"));
      mkdirSync(dirname(to), { recursive: true });
      await copyFile(join(src, ...f.path.split("/")), `${to}.import`);
      renameSync(`${to}.import`, to);
    }
    this.o.packs.finish(pack);
    return undefined;
  }

  private root(accountId: string): { account: ProviderAccount; root: string } {
    const a = this.o.account(accountId);
    if (!a) throw new LocalModelError("not_found", `Unknown account: ${accountId}`);
    if (!a.baseUrl) throw new LocalModelError("bad_request", `${a.label} has no server address.`);
    return { account: a, root: a.baseUrl.replace(/\/+$/, "").replace(/\/v\d+$/, "") };
  }

  private async postJson(url: string, body: unknown, timeoutMs: number): Promise<{ status: number; body: unknown }> {
    const res = await this.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      // keep the text
    }
    return { status: res.status, body: parsed };
  }

  /**
   * LM05: loads a model now so the first message has no load wait, and keeps it loaded. Ollama: `POST /api/generate`
   * with no prompt and `keep_alive` (docs.ollama.com/api, "Load a model"). Built-in: `POST /v1/load`.
   */
  async warm(accountId: string, model: string, chatOpen = false, minutes?: number): Promise<WarmResult> {
    // `minutes`: a model slot's own keep time (LM19).
    const keepMinutes = minutes ?? (chatOpen ? this.settings.keepLoadedChatMinutes : this.settings.keepLoadedMinutes);
    // "Load the model when a chat opens" is off: the chat's call does nothing (the Settings button still loads).
    if (chatOpen && !this.settings.warmOnOpen) return { accountId, model, loaded: false, alreadyLoaded: false, ms: 0, keepMinutes };
    if (accountId === "builtin" && this.off()) return { accountId, model, loaded: false, alreadyLoaded: false, ms: 0, keepMinutes };
    if (accountId === "builtin" && this.o.builtin) {
      const t0 = Date.now();
      const r = (await this.o.builtin.post("/v1/load", { model, keep_alive: keepMinutes * 60 })) as { loaded?: boolean; alreadyLoaded?: boolean; ms?: number };
      return { accountId, model, loaded: !!r.loaded, alreadyLoaded: !!r.alreadyLoaded, ms: r.alreadyLoaded ? 0 : (r.ms ?? Date.now() - t0), keepMinutes };
    }
    const { account, root } = this.root(accountId);
    if (account.kind !== "ollama" || !isLocalWhere(account.where)) throw new LocalModelError("bad_request", "Warm-up works for Ollama and the built-in model.");
    const before = await this.ollamaLoaded(root);
    const t0 = Date.now();
    const r = await this.postJson(`${root}/api/generate`, { model, keep_alive: `${keepMinutes}m` }, 10 * 60_000);
    if (r.status !== 200) throw new LocalModelError("bad_request", errorText(r.body) ?? `Ollama could not load ${model} (${r.status}).`);
    const was = before.has(ollamaName(model));
    return { accountId, model, loaded: true, alreadyLoaded: was, ms: was ? 0 : Date.now() - t0, keepMinutes };
  }

  /** After a local request ends: keep the model loaded for the set time (each Ollama /v1 call resets it to the server's default). */
  async keepLoaded(accountId: string, model: string, chat: boolean): Promise<void> {
    const a = this.o.account(accountId);
    if (!a || !(a.kind === "ollama" || accountId === "builtin") || !isLocalWhere(a.where)) return;
    if (accountId === "builtin" && this.off()) return;
    const minutes = chat ? this.settings.keepLoadedChatMinutes : this.settings.keepLoadedMinutes;
    try {
      if (accountId === "builtin") {
        if (this.o.builtin?.running()) await this.o.builtin.post("/v1/load", { model, keep_alive: minutes * 60 });
        return;
      }
      const { root } = this.root(accountId);
      await this.postJson(`${root}/api/generate`, { model, keep_alive: `${minutes}m` }, 10_000);
    } catch {
      // best effort: the server keeps its own default
    }
  }

  private async ollamaLoaded(root: string): Promise<Set<string>> {
    try {
      const res = await this.fetch(`${root}/api/ps`, { signal: AbortSignal.timeout(3000) });
      const body = (await res.json()) as { models?: { name?: string }[] };
      return new Set((body.models ?? []).flatMap((m) => (typeof m.name === "string" ? [ollamaName(m.name)] : [])));
    } catch {
      return new Set();
    }
  }

  /** LM05: `POST /api/pull` with progress (NDJSON lines: status, total, completed). Runs in the background. */
  ollamaPull(accountId: string, model: string): LocalModelState {
    this.requireLocal();
    if (!policyAllowsPackDownload(this.o.policy())) throw new LocalModelError("policy", "Your organization's policy does not allow model downloads from the Internet.");
    const { account, root } = this.root(accountId);
    if (account.kind !== "ollama") throw new LocalModelError("bad_request", "Pull works only for Ollama.");
    const key = `${accountId}|${model}`;
    if (this.pulls.get(key)?.state === "pulling") return this.state();
    const abort = new AbortController();
    const st: OllamaPullStatus & { abort: AbortController } = { accountId, model, state: "pulling", status: "starting", abort };
    this.pulls.delete(key);
    this.pulls.set(key, st);
    void (async () => {
      try {
        const res = await this.fetch(`${root}/api/pull`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true }), signal: abort.signal });
        if (!res.ok || !res.body) throw new Error(errorText(await res.json().catch(() => undefined)) ?? `HTTP ${res.status}`);
        let buf = "";
        const dec = new TextDecoder();
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const m = JSON.parse(line) as { status?: string; total?: number; completed?: number; error?: string };
            if (m.error) throw new Error(m.error);
            if (m.status) st.status = m.status;
            if (typeof m.total === "number") st.total = m.total;
            if (typeof m.completed === "number") st.completed = m.completed;
            if (m.status === "success") st.state = "done";
          }
        }
        if (st.state === "pulling") st.state = "done";
      } catch (err) {
        if (abort.signal.aborted) st.state = "stopped";
        else {
          st.state = "failed";
          st.error = err instanceof Error ? err.message : String(err);
        }
      }
    })();
    return this.state();
  }

  stopPull(accountId: string, model: string): LocalModelState {
    this.pulls.get(`${accountId}|${model}`)?.abort.abort();
    return this.state();
  }

  /** Resolves when the pulls started so far ended (tests). */
  async pullsSettled(): Promise<void> {
    for (let i = 0; i < 200 && [...this.pulls.values()].some((p) => p.state === "pulling"); i++) await new Promise((r) => setTimeout(r, 10));
  }

  /**
   * LM05: Ollama loads a model with 4,096 tokens unless its Modelfile says otherwise, and the OpenAI-style /v1
   * path cannot change it. This makes a copy with `num_ctx` (`POST /api/create` with `from` and `parameters`)
   * and returns its name; an existing copy with that context is reused.
   */
  async ollamaContext(accountId: string, model: string, contextTokens: number): Promise<{ model: string; contextTokens: number; created: boolean }> {
    const { account, root } = this.root(accountId);
    if (account.kind !== "ollama") throw new LocalModelError("bad_request", "Only Ollama needs a copy with a larger context.");
    const name = ollamaContextName(model, contextTokens);
    const shown = await this.postJson(`${root}/api/show`, { model: name }, 10_000).catch(() => undefined);
    const params = shown?.status === 200 ? (shown.body as { parameters?: string }).parameters : undefined;
    if (typeof params === "string" && new RegExp(`^\\s*num_ctx\\s+${contextTokens}\\s*$`, "m").test(params)) return { model: name, contextTokens, created: false };
    const r = await this.postJson(`${root}/api/create`, { model: name, from: model, parameters: { num_ctx: contextTokens }, stream: false }, 5 * 60_000);
    if (r.status !== 200) throw new LocalModelError("bad_request", errorText(r.body) ?? `Ollama could not make ${name} (${r.status}).`);
    return { model: name, contextTokens, created: true };
  }

  close(): void {
    for (const p of this.pulls.values()) p.abort.abort();
  }
}

const ollamaName = (n: string) => (n.includes(":") ? n : `${n}:latest`);

function errorText(body: unknown): string | undefined {
  if (body && typeof body === "object" && "error" in body) {
    const e = (body as { error: unknown }).error;
    return typeof e === "string" ? e : typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : undefined;
  }
  return undefined;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function inside(root: string, p: string): boolean {
  const r = resolve(root);
  const x = resolve(p);
  return x === r || x.startsWith(r.endsWith(sep) ? r : r + sep);
}

function sha256File(p: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(p).on("data", (c) => h.update(c)).on("error", fail).on("end", () => ok(h.digest("hex")));
  });
}

/** `tar -xf` reads zip archives with bsdtar (Windows 10 and later, macOS); on Linux, unzip. */
async function systemUnzip(zip: string, into: string): Promise<void> {
  const { execFile } = await import("node:child_process");
  const run = (cmd: string, args: string[]) => new Promise<void>((ok, fail) => execFile(cmd, args, { windowsHide: true }, (e) => (e ? fail(e) : ok())));
  try {
    await run("tar", ["-xf", zip, "-C", into]);
  } catch {
    await run("unzip", ["-q", "-o", zip, "-d", into]);
  }
}
