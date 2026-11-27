/**
 * Update checks in the UI (docs/release.md, docs/architecture.md 10.2).
 * The Shell (src-tauri/src/updates.rs) does the network call, the signature check and the install;
 * this module talks to it through an `UpdaterBridge`, so the browser build and tests can use a mock.
 *
 * Rules kept here and in the Shell: no check without a click, except with "Check once a day" on;
 * installing needs a click; the portable build never installs.
 */

export interface UpdateSettings {
  checkDaily: boolean;
  lastCheckedMs?: number | null;
  lastResult?: "up_to_date" | "available" | "error" | null;
  lastVersion?: string | null;
  lastError?: string | null;
}

export interface UpdateInfo {
  /** The app version ("" in the browser build, where the panel shows the Core version). */
  version: string;
  channel: string;
  enabled: boolean;
  disabledReason?: string | null;
  endpoint?: string | null;
  portable: boolean;
  settings: UpdateSettings;
  due: boolean;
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

export interface DownloadProgress {
  downloaded: number;
  total?: number | null;
}

export interface UpdaterBridge {
  info(): Promise<UpdateInfo>;
  setDaily(on: boolean): Promise<UpdateInfo>;
  check(): Promise<CheckResult>;
  /** Downloads and verifies; installs nothing. */
  download(onProgress: (p: DownloadProgress) => void): Promise<void>;
  /** Stops the Core, runs the installer and restarts the app. */
  install(): Promise<void>;
  openLink(url: string): Promise<void>;
}

/** The desktop app: commands of the Shell. */
export function tauriBridge(): UpdaterBridge {
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    info: () => invoke<UpdateInfo>("update_info"),
    setDaily: (on) => invoke<UpdateInfo>("update_set_daily", { on }),
    check: () => invoke<CheckResult>("update_check"),
    async download(onProgress) {
      const { listen } = await import("@tauri-apps/api/event");
      const off = await listen<DownloadProgress>("update-progress", (e) => onProgress(e.payload));
      try {
        await invoke("update_download");
      } finally {
        off();
      }
    },
    install: () => invoke("update_install"),
    openLink: (url) => invoke("update_open_link", { url }),
  };
}

/** The browser build has no Shell: updates are off and the panel says why. */
export function browserBridge(): UpdaterBridge {
  const off = (): UpdateInfo => ({ version: "", channel: "stable", enabled: false, disabledReason: "Updates work in the desktop app. This is the browser build.", endpoint: null, portable: false, settings: { checkDaily: false }, due: false });
  const no = () => Promise.reject(new Error("Updates work in the desktop app only."));
  return { info: async () => off(), setDaily: async () => off(), check: no, download: no, install: no, openLink: async (url) => void window.open(url, "_blank", "noopener") };
}

export type MockScenario = "disabled" | "uptodate" | "available" | "portable" | "error" | "slow";
export const MOCK_SCENARIOS: MockScenario[] = ["disabled", "uptodate", "available", "portable", "error", "slow"];

/** For tests and the dev browser build (`?updater=available`); never talks to the network. */
export function mockBridge(scenario: MockScenario, opts: { stepMs?: number; now?: () => number } = {}): UpdaterBridge & { calls: string[] } {
  const now = opts.now ?? Date.now;
  const step = opts.stepMs ?? (scenario === "slow" ? 600 : 80);
  const base = "https://downloads.example.test/harness";
  const calls: string[] = [];
  const settings: UpdateSettings = { checkDaily: false, lastCheckedMs: null, lastResult: null };
  const info = (): UpdateInfo => ({
    version: "0.1.0",
    channel: "stable",
    enabled: scenario !== "disabled",
    disabledReason: scenario === "disabled" ? "This build has no update address (T3LAB_UPDATE_URL was not set when it was built). Download new versions from your T3Lab download page." : null,
    endpoint: scenario === "disabled" ? null : `${base}/latest.json`,
    portable: scenario === "portable",
    settings: { ...settings },
    due: false,
  });
  const newer = scenario === "available" || scenario === "portable" || scenario === "slow";
  return {
    calls,
    async info() {
      calls.push("info");
      return info();
    },
    async setDaily(on) {
      calls.push(`setDaily:${on}`);
      settings.checkDaily = on;
      return info();
    },
    async check() {
      calls.push("check");
      await new Promise((r) => setTimeout(r, step));
      settings.lastCheckedMs = now();
      if (scenario === "error") {
        settings.lastResult = "error";
        settings.lastError = "Could not fetch a valid release JSON from the remote (404 Not Found)";
        throw new Error(settings.lastError);
      }
      settings.lastResult = newer ? "available" : "up_to_date";
      return {
        available: newer,
        currentVersion: "0.1.0",
        checkedMs: settings.lastCheckedMs,
        ...(newer
          ? {
              version: "0.2.0",
              date: "2026-12-01 10:00:00.0 +00:00:00",
              notes: "- Revit: several documents and batch runs\n- Phone approvals over a private tunnel\n- Faster knowledge search",
              pageUrl: `${base}/index.html`,
              installerUrl: `${base}/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe`,
              installerSha256: "4f1c0e9d2b7a63c85e1d0f4a9b3c2e7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d",
              portableUrl: `${base}/0.2.0/T3Lab-Harness-0.2.0-portable-win-x64.zip`,
              portableSha256: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
            }
          : {}),
      };
    },
    async download(onProgress) {
      calls.push("download");
      const total = 96_400_000;
      for (let i = 1; i <= 10; i++) {
        await new Promise((r) => setTimeout(r, step));
        onProgress({ downloaded: Math.round((total * i) / 10), total });
      }
    },
    async install() {
      calls.push("install");
    },
    async openLink(url) {
      calls.push(`open:${url}`);
    },
  };
}

/** The bridge for this window: the Shell in the desktop app, a mock in the dev browser build when asked. */
export function defaultBridge(): UpdaterBridge {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return tauriBridge();
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const s = new URLSearchParams(window.location.search).get("updater") as MockScenario | null;
    if (s && MOCK_SCENARIOS.includes(s)) return mockBridge(s);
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

/** Add-in versions (from the bridge hello) older than the app. */
export function olderAddins(appVersion: string, hosts: { app: string; version: string; addinVersion?: string }[]): { app: string; version: string; addinVersion: string }[] {
  return hosts.filter((h): h is { app: string; version: string; addinVersion: string } => !!h.addinVersion && compareVersions(h.addinVersion, appVersion) === -1);
}

// ── Controller ────────────────────────────────────────────────────────────────

export type UpdatePhase = "loading" | "idle" | "checking" | "uptodate" | "available" | "downloading" | "downloaded" | "installing" | "error";

export interface UpdatesState {
  phase: UpdatePhase;
  info?: UpdateInfo;
  result?: CheckResult;
  progress?: DownloadProgress;
  error?: string;
}

/**
 * The update flow as a small state machine, shared by Settings → Updates and the start-up
 * daily check. One instance per window (`updates` below).
 */
export class UpdatesController {
  state: UpdatesState = { phase: "loading" };
  private readonly listeners = new Set<(s: UpdatesState) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(readonly bridge: UpdaterBridge) {}

  subscribe(cb: (s: UpdatesState) => void): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => this.listeners.delete(cb);
  }

  private set(patch: Partial<UpdatesState>, replace = false) {
    this.state = replace ? (patch as UpdatesState) : { ...this.state, ...patch };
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

  /** Start-up: reads the settings and checks only if the daily switch is on and a day has passed. */
  async start(intervalMs = 60 * 60 * 1000): Promise<void> {
    await this.load();
    await this.checkIfDue();
    this.stop();
    this.timer = setInterval(() => void this.load().then(() => this.checkIfDue()), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async checkIfDue(): Promise<void> {
    const i = this.state.info;
    if (i?.enabled && i.settings.checkDaily && i.due && !this.busy()) await this.check();
  }

  busy(): boolean {
    return this.state.phase === "checking" || this.state.phase === "downloading" || this.state.phase === "installing";
  }

  async check(): Promise<void> {
    if (!this.state.info?.enabled || this.busy()) return;
    this.set({ phase: "checking", error: undefined });
    try {
      const result = await this.bridge.check();
      this.set({ phase: result.available ? "available" : "uptodate", result, progress: undefined });
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
    await this.load();
  }

  async setDaily(on: boolean): Promise<void> {
    try {
      this.set({ info: await this.bridge.setDaily(on) });
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
  }

  /** Downloads and verifies the update. The portable build never gets here (the panel shows a link). */
  async download(): Promise<boolean> {
    if (this.state.info?.portable || !this.state.result?.available || this.busy()) return false;
    this.set({ phase: "downloading", progress: { downloaded: 0 }, error: undefined });
    try {
      await this.bridge.download((p) => this.set({ progress: p }));
      this.set({ phase: "downloaded" });
      return true;
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
      return false;
    }
  }

  async install(): Promise<void> {
    if (this.state.info?.portable || this.state.phase !== "downloaded") return;
    this.set({ phase: "installing" });
    try {
      await this.bridge.install();
    } catch (err) {
      this.set({ phase: "error", error: message(err) });
    }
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
