import type { ActiveRun } from "@t3lab/protocol";
import { t } from "../i18n";
/**
 * Updates in the UI (docs/release.md, docs/architecture.md 10.2, roadmap V02 / QV3).
 * The Shell (src-tauri/src/updates.rs) does the network call, the signature check, the schedule
 * (30 s after start, then once a day, with "Update automatically" on) and the install; it sends
 * every change of the flow as the `update-state` event. This module follows that state through an
 * `UpdaterBridge`, so the browser build and tests can use a mock.
 *
 * Rules kept here and in the Shell: a newer version is downloaded and verified in the background
 * with "Update automatically" on; installing needs a click (Restart to update) and never cuts off
 * an agent run (the user waits or stops it first); the portable build never installs.
 */

export type UpdateChannel = "stable" | "beta";

export interface UpdateSettings {
  /** "Update automatically": check at start and once a day, download in the background. On by default. */
  autoUpdate: boolean;
  /** Stable (default) or beta (src-tauri/src/updates.rs). */
  channel?: UpdateChannel | null;
  lastCheckedMs?: number | null;
  lastResult?: "up_to_date" | "available" | "error" | null;
  lastVersion?: string | null;
  lastError?: string | null;
}

export interface UpdateInfo {
  /** The app version ("" in the browser build, where the panel shows the Core version). */
  version: string;
  channel: UpdateChannel;
  /** A pre-release is installed and the channel is stable: it stays until a newer stable version comes out (never a downgrade). */
  waitingForStable?: boolean;
  enabled: boolean;
  disabledReason?: string | null;
  endpoint?: string | null;
  portable: boolean;
  settings: UpdateSettings;
  due: boolean;
  /** The IT policy decides (docs/it-deployment.md): updates are off, or only `channel` is allowed. Shell only. */
  managed?: boolean;
  /** The IT policy allows only `channel`. */
  channelLocked?: boolean;
}

export interface CheckResult {
  available: boolean;
  currentVersion: string;
  version?: string | null;
  notes?: string | null;
  date?: string | null;
  pageUrl?: string | null;
  portableUrl?: string | null;
  portableSha256?: string | null;
  installerUrl?: string | null;
  installerSha256?: string | null;
  checkedMs: number;
}

/** What the Shell found in an offline pack (src-tauri/src/offline.rs). */
export interface OfflinePackInfo {
  version: string;
  channel: string;
  created?: string | null;
  files: number;
  bytes: number;
  /** Newer than the app: Install runs its installer. Otherwise only the knowledge files are copied. */
  newer: boolean;
  knowledgeFiles: number;
  addins: string[];
  dir: string;
}

export interface DownloadProgress {
  downloaded: number;
  total?: number | null;
}

/** Where the Shell's update flow is (src-tauri/src/update_status.rs). */
export type ShellPhase = "idle" | "checking" | "uptodate" | "available" | "downloading" | "ready" | "installing" | "error";

/** The `update-state` event and the `update_status` command. */
export interface UpdateStatus {
  phase: ShellPhase;
  /** The update the last check found (the one downloading, or ready). */
  result?: CheckResult | null;
  downloaded: number;
  total?: number | null;
  error?: string | null;
  /** The last check was started by the schedule, not by a click. */
  automatic?: boolean;
}

export interface UpdaterBridge {
  info(): Promise<UpdateInfo>;
  /** Where the flow is now. */
  status(): Promise<UpdateStatus>;
  /** Every change of the flow; resolves to a function that stops listening. */
  onStatus(cb: (s: UpdateStatus) => void): Promise<() => void>;
  /** "Update automatically". */
  setAuto(on: boolean): Promise<UpdateInfo>;
  /** Stable or beta. No network call. */
  setChannel(channel: UpdateChannel): Promise<UpdateInfo>;
  /** Checks an offline pack (folder or .zip): signed SHA256SUMS.txt, every file, the installer's signature and version. */
  offlineInspect(path: string): Promise<OfflinePackInfo>;
  /** Checks again, copies the knowledge files for the Core and, when newer, runs the installer (the app restarts). */
  offlineInstall(path: string): Promise<OfflinePackInfo>;
  /** One check. With "Update automatically" on, the Shell then downloads a newer version in the background. */
  check(): Promise<CheckResult>;
  /** Downloads and verifies; installs nothing. Progress comes as status. */
  download(): Promise<void>;
  /** Stops the Core, runs the installer and restarts the app. */
  install(): Promise<void>;
  openLink(url: string): Promise<void>;
}

const IDLE: UpdateStatus = { phase: "idle", downloaded: 0 };

/** The desktop app: commands and events of the Shell. */
export function tauriBridge(): UpdaterBridge {
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    info: () => invoke<UpdateInfo>("update_info"),
    status: () => invoke<UpdateStatus>("update_status"),
    async onStatus(cb) {
      const { listen } = await import("@tauri-apps/api/event");
      return listen<UpdateStatus>("update-state", (e) => cb(e.payload));
    },
    setAuto: (on) => invoke<UpdateInfo>("update_set_auto", { on }),
    setChannel: (channel) => invoke<UpdateInfo>("update_set_channel", { channel }),
    offlineInspect: (path) => invoke<OfflinePackInfo>("update_offline_inspect", { path }),
    offlineInstall: (path) => invoke<OfflinePackInfo>("update_offline_install", { path }),
    check: () => invoke<CheckResult>("update_check"),
    download: () => invoke("update_download"),
    install: () => invoke("update_install"),
    openLink: (url) => invoke("update_open_link", { url }),
  };
}

/** The browser build has no Shell: updates are off and the panel says why. */
export function browserBridge(): UpdaterBridge {
  const off = (): UpdateInfo => ({ version: "", channel: "stable", enabled: false, disabledReason: t("updates.browserBuild"), endpoint: null, portable: false, settings: { autoUpdate: false }, due: false });
  const no = () => Promise.reject(new Error(t("updates.desktopOnly")));
  return {
    info: async () => off(),
    status: async () => IDLE,
    onStatus: async () => () => {},
    setAuto: async () => off(),
    setChannel: async () => off(),
    offlineInspect: no,
    offlineInstall: no,
    check: no,
    download: no,
    install: no,
    openLink: async (url) => void window.open(url, "_blank", "noopener"),
  };
}

export type MockScenario = "disabled" | "uptodate" | "available" | "ready" | "portable" | "error" | "slow";
export const MOCK_SCENARIOS: MockScenario[] = ["disabled", "uptodate", "available", "ready", "portable", "error", "slow"];

const MOCK_BASE = "https://downloads.example.test/harness";
const MOCK_RESULT: Omit<CheckResult, "checkedMs"> = {
  available: true,
  currentVersion: "0.1.0",
  version: "0.2.0",
  date: "2026-12-01 10:00:00.0 +00:00:00",
  notes: "- Revit: several documents and batch runs\n- Phone approvals over a private tunnel\n- Faster knowledge search",
  pageUrl: `${MOCK_BASE}/index.html`,
  installerUrl: `${MOCK_BASE}/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe`,
  installerSha256: "4f1c0e9d2b7a63c85e1d0f4a9b3c2e7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d",
  portableUrl: `${MOCK_BASE}/0.2.0/T3Lab-Harness-0.2.0-portable-win-x64.zip`,
  portableSha256: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
};

/**
 * For tests and the dev browser build (`?updater=available`); never talks to the network. Acts like
 * the Shell: a check with "Update automatically" on starts the download in the background
 * (`settle()` waits for it). `ready` starts with a verified package waiting for Restart to update.
 */
export function mockBridge(
  scenario: MockScenario,
  opts: { stepMs?: number; now?: () => number; version?: string; autoUpdate?: boolean } = {},
): UpdaterBridge & { calls: string[]; settle(): Promise<void> } {
  const now = opts.now ?? Date.now;
  const step = opts.stepMs ?? (scenario === "slow" ? 600 : 80);
  const calls: string[] = [];
  const settings: UpdateSettings = { autoUpdate: opts.autoUpdate ?? true, lastCheckedMs: null, lastResult: null, channel: "stable" };
  const version = opts.version ?? "0.1.0";
  const portable = scenario === "portable";
  const info = (): UpdateInfo => ({
    version,
    channel: settings.channel ?? "stable",
    waitingForStable: settings.channel !== "beta" && version.includes("-"),
    enabled: scenario !== "disabled",
    disabledReason: scenario === "disabled" ? t("updates.noAddress") : null,
    endpoint: scenario === "disabled" ? null : `${MOCK_BASE}/latest.json`,
    portable,
    settings: { ...settings },
    due: false,
  });
  const newer = scenario === "available" || scenario === "portable" || scenario === "slow" || scenario === "ready";
  const listeners = new Set<(s: UpdateStatus) => void>();
  let status: UpdateStatus = scenario === "ready" ? { phase: "ready", result: { ...MOCK_RESULT, checkedMs: now() }, downloaded: 96_400_000, total: 96_400_000, automatic: true } : IDLE;
  let background: Promise<void> = Promise.resolve();
  const emit = (s: UpdateStatus) => {
    status = s;
    for (const cb of listeners) cb(s);
  };
  const busy = () => status.phase === "checking" || status.phase === "downloading" || status.phase === "installing";
  const bridge = {
    calls,
    settle: () => background,
    async info() {
      calls.push("info");
      return info();
    },
    async status() {
      calls.push("status");
      return status;
    },
    async onStatus(cb: (s: UpdateStatus) => void) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    async setAuto(on: boolean) {
      calls.push(`setAuto:${on}`);
      settings.autoUpdate = on;
      return info();
    },
    async setChannel(channel: UpdateChannel) {
      calls.push(`setChannel:${channel}`);
      if (busy()) throw new Error("The update is downloading.");
      settings.channel = channel;
      settings.lastResult = null;
      emit(IDLE);
      return info();
    },
    async offlineInspect(path: string) {
      calls.push(`offlineInspect:${path}`);
      await new Promise((r) => setTimeout(r, step));
      if (!/offline/i.test(path)) throw new Error("offline.json: No such file or directory. Pick the offline pack folder or its .zip file.");
      return { version: "0.2.0", channel: "stable", created: "2026-12-01T10:00:00Z", files: 312, bytes: 412_000_000, newer: true, knowledgeFiles: 301, addins: [], dir: path };
    },
    async offlineInstall(path: string) {
      calls.push(`offlineInstall:${path}`);
      return this.offlineInspect(path);
    },
    async check(): Promise<CheckResult> {
      calls.push("check");
      if (status.phase === "ready" && status.result) return status.result;
      if (busy()) throw new Error("A check for updates is already running.");
      emit({ ...status, phase: "checking", error: null, automatic: false });
      await new Promise((r) => setTimeout(r, step));
      settings.lastCheckedMs = now();
      if (scenario === "error") {
        settings.lastResult = "error";
        settings.lastError = "Could not fetch a valid release JSON from the remote (404 Not Found)";
        emit({ phase: "error", result: null, downloaded: 0, error: settings.lastError });
        throw new Error(settings.lastError);
      }
      settings.lastResult = newer ? "available" : "up_to_date";
      settings.lastVersion = newer ? MOCK_RESULT.version : null;
      const result: CheckResult = newer ? { ...MOCK_RESULT, checkedMs: settings.lastCheckedMs } : { available: false, currentVersion: "0.1.0", checkedMs: settings.lastCheckedMs };
      emit(newer ? { phase: "available", result, downloaded: 0 } : { phase: "uptodate", result: null, downloaded: 0 });
      if (newer && settings.autoUpdate && !portable) background = bridge.download().catch(() => {});
      return result;
    },
    async download() {
      calls.push("download");
      if (portable) throw new Error("This is the portable build.");
      if (status.phase !== "available" && !(status.phase === "error" && status.result)) throw new Error("Check for updates first.");
      const total = 96_400_000;
      emit({ ...status, phase: "downloading", downloaded: 0, total: null, error: null });
      for (let i = 1; i <= 10; i++) {
        await new Promise((r) => setTimeout(r, step));
        emit({ ...status, downloaded: Math.round((total * i) / 10), total });
      }
      emit({ ...status, phase: "ready" });
    },
    async install() {
      calls.push("install");
      if (status.phase !== "ready") throw new Error("Download the update first.");
      emit({ ...status, phase: "installing" });
    },
    async openLink(url: string) {
      calls.push(`open:${url}`);
    },
  };
  return bridge;
}

/** The bridge for this window: the Shell in the desktop app, a mock in the dev browser build when asked. */
export function defaultBridge(): UpdaterBridge {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return tauriBridge();
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const s = new URLSearchParams(window.location.search).get("updater") as MockScenario | null;
    const version = new URLSearchParams(window.location.search).get("version");
    if (s && MOCK_SCENARIOS.includes(s)) return mockBridge(s, version ? { version } : {});
  }
  return browserBridge();
}

// ── Versions ──────────────────────────────────────────────────────────────────

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/;

/** -1, 0 or 1; undefined when either is not a version. Pre-releases sort first. */
export function compareVersions(a: string, b: string): number | undefined {
  const pa = SEMVER.exec(a.trim());
  const pb = SEMVER.exec(b.trim());
  if (!pa || !pb) return undefined;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return Math.sign(d);
  }
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  return pa[4] < pb[4] ? -1 : 1;
}


// ── Controller ────────────────────────────────────────────────────────────────

export type UpdatePhase = "loading" | ShellPhase;

export interface OfflineState {
  phase: "idle" | "checking" | "ready" | "installing" | "done" | "error";
  path?: string;
  pack?: OfflinePackInfo;
  error?: string;
}

export interface UpdatesState {
  phase: UpdatePhase;
  offline?: OfflineState;
  info?: UpdateInfo;
  result?: CheckResult;
  progress?: DownloadProgress;
  error?: string;
  /** Agent runs in progress that keep Restart to update waiting: the user waits or stops them. */
  blockingRuns?: ActiveRun[];
}

/** A package is downloaded and verified, and this build installs it (not the portable build). */
export function restartReady(s: UpdatesState): boolean {
  return s.phase === "ready" && !s.info?.portable;
}

/**
 * The update flow of this window, shared by Settings → Updates and the rail's Restart to update.
 * It follows the Shell's state (`update-state`); one instance per window (`updates` below).
 */
export class UpdatesController {
  state: UpdatesState = { phase: "loading" };
  private readonly listeners = new Set<(s: UpdatesState) => void>();
  private unlisten: (() => void) | undefined;
  private starting: Promise<void> | undefined;

  constructor(readonly bridge: UpdaterBridge) {}

  subscribe(cb: (s: UpdatesState) => void): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => this.listeners.delete(cb);
  }

  private set(patch: Partial<UpdatesState>) {
    this.state = { ...this.state, ...patch };
    for (const cb of this.listeners) cb(this.state);
  }

  async load(): Promise<void> {
    try {
      const info = await this.bridge.info();
      this.set({ info, ...(this.state.phase === "loading" ? { phase: "idle" as const } : {}) });
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
  }

  /** The Shell's state as the UI's. A finished check also reloads the settings (last checked). */
  applyStatus(st: UpdateStatus): void {
    const before = this.state.phase;
    const progress = st.phase === "downloading" || st.phase === "ready" || (st.phase === "error" && st.downloaded > 0) ? { downloaded: st.downloaded, total: st.total ?? null } : undefined;
    this.set({ phase: st.phase, result: st.result ?? undefined, progress, error: st.error ?? undefined });
    if (before === "checking" && st.phase !== "checking") void this.load();
  }

  /**
   * Start of the window: reads the settings and the Shell's state, then follows it. The Shell
   * itself checks 30 s after start and once a day ("Update automatically"); nothing here calls the network.
   */
  start(): Promise<void> {
    this.starting ??= (async () => {
      await this.load();
      try {
        this.unlisten = await this.bridge.onStatus((st) => this.applyStatus(st));
        const st = await this.bridge.status();
        // An event may have come in meanwhile; the state read after subscribing is as new or newer.
        if (st.phase !== "idle" || this.state.phase === "idle") this.applyStatus(st);
      } catch (err) {
        this.set({ phase: "error", error: message(err) });
      }
    })();
    return this.starting;
  }

  stop(): void {
    this.unlisten?.();
    this.unlisten = undefined;
    this.starting = undefined;
  }

  busy(): boolean {
    return this.state.phase === "checking" || this.state.phase === "downloading" || this.state.phase === "installing";
  }

  /** Check for updates (the button). With "Update automatically" on, the Shell then downloads in the background. */
  async check(): Promise<void> {
    if (!this.state.info?.enabled || this.busy()) return;
    this.set({ phase: "checking", error: undefined });
    try {
      await this.bridge.check();
      this.applyStatus(await this.bridge.status());
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
    await this.load();
  }

  /** Stable or beta. What the last check found is dropped: it was for the other channel. */
  async setChannel(channel: UpdateChannel): Promise<void> {
    if (this.busy()) return;
    try {
      const info = await this.bridge.setChannel(channel);
      this.set({ info, phase: "idle", result: undefined, progress: undefined, error: undefined });
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
  }

  /** Checks an offline pack; installs nothing. */
  async inspectOffline(path: string): Promise<void> {
    const p = path.trim();
    if (!p || this.state.offline?.phase === "checking" || this.state.offline?.phase === "installing") return;
    this.set({ offline: { phase: "checking", path: p } });
    try {
      this.set({ offline: { phase: "ready", path: p, pack: await this.bridge.offlineInspect(p) } });
    } catch (err) {
      this.set({ offline: { phase: "error", path: p, error: message(err) } });
    }
  }

  /** Installs from the checked pack (the Shell checks it again first). */
  async installOffline(): Promise<void> {
    const o = this.state.offline;
    if (o?.phase !== "ready" || !o.path || this.state.info?.portable) return;
    this.set({ offline: { ...o, phase: "installing" } });
    try {
      const pack = await this.bridge.offlineInstall(o.path);
      this.set({ offline: { phase: "done", path: o.path, pack } });
    } catch (err) {
      this.set({ offline: { ...o, phase: "error", error: message(err) } });
    }
  }

  /** "Update automatically". */
  async setAuto(on: boolean): Promise<void> {
    try {
      this.set({ info: await this.bridge.setAuto(on) });
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
  }

  /** Downloads and verifies the update (automatic updates off). The portable build never gets here (the panel shows a link). */
  async download(): Promise<boolean> {
    if (this.state.info?.portable || !this.state.result?.available || this.busy()) return false;
    this.set({ phase: "downloading", progress: { downloaded: 0 }, error: undefined });
    try {
      await this.bridge.download();
      this.applyStatus(await this.bridge.status());
      return this.state.phase === "ready";
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
      return false;
    }
  }

  /** Installs the ready package and relaunches. Callers go through `restart`, which checks for runs first. */
  async install(): Promise<void> {
    if (!restartReady(this.state)) return;
    this.set({ phase: "installing", blockingRuns: [] });
    try {
      await this.bridge.install();
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
  }

  /**
   * Restart to update (rail and Settings → Updates). Never cuts a run off: with agent runs in
   * progress it installs nothing and keeps them in `blockingRuns`, so the user can wait or stop them.
   */
  async restart(activeRuns: () => Promise<ActiveRun[]>): Promise<"installing" | "blocked" | "not-ready"> {
    if (!restartReady(this.state)) return "not-ready";
    const runs = await activeRuns();
    if (runs.length) {
      this.set({ blockingRuns: runs });
      return "blocked";
    }
    await this.install();
    return "installing";
  }

  /** The runs that still block the install (after some were stopped), or none to stop asking. */
  setBlockingRuns(runs: ActiveRun[]): void {
    this.set({ blockingRuns: runs });
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

let shared: UpdatesController | undefined;
/** The controller of this window. */
export function updates(): UpdatesController {
  shared ??= new UpdatesController(defaultBridge());
  return shared;
}
