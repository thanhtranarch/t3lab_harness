/**
 * One-click install of the external Revit and AutoCAD add-ins (docs/architecture.md 6.7).
 * Only on the user's click (`hostAddins.*`, user-only RPCs), never by itself:
 *
 * 1. which release: the newest GitHub release of the add-in's repository
 *    (api.github.com/repos/<repo>/releases/latest, kept an hour), downloaded by its exact tag over
 *    HTTPS with a size cap. GitHub must publish the asset's SHA-256 `digest`. The release in
 *    addins.lock.json is only the fallback: when GitHub cannot be reached, when IT policy turns
 *    update checks off, when GitHub publishes no digest, or when IT put its zip in
 *    data/hosts/downloads/<tag>/<asset> (offline PCs). `release: "pinned"` asks for the fallback,
 *    `release: "latest"` for the newest only;
 * 2. the zip's SHA-256 must equal GitHub's digest (newest) or the lock's (fallback); which one was
 *    installed, its tag and SHA-256 are in the result and in data/hosts/installs.jsonl;
 * 3. the zip is checked (hosts/zip.ts: expected files, no path traversal, size caps), its manifest
 *    must name the release's version, and a manifest that declares a wire `protocol` outside
 *    minProtocol–maxProtocol is refused (compatibility is the protocol, not a version range); then it
 *    is extracted into a new temporary folder;
 * 4. Revit: its own installer runs non-interactively (`install.ps1 -NoClients`, or with the user's
 *    other AI apps connected when they ticked it). AutoCAD: the release has no installer, so the
 *    bundle and the bridge are copied to the per-user folders its README names.
 *
 * Check runs the Revit installer's -Check (AutoCAD: the files) and asks running add-ins for
 * `health`; Uninstall runs its -Uninstall (AutoCAD: removes the bundle and the bridge files).
 * Revit and AutoCAD are never closed; the user restarts them.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  HOST_ADDIN_IDS, HOST_ADDIN_LOCK, HOST_ADDINS, compareVersions, hostAddinProtocolSupported, hostAddinSupported, hostAddinUrl,
  type HostAddinId, type HostAddinInstalledRelease, type HostAddinInstance, type HostAddinJob, type HostAddinLock, type HostAddinResult, type HostAddinLatest, type HostAddinStatus,
} from "@t3lab/protocol";
import { checkZip, extractZip, readZipFile, ZipCheckError } from "./zip.js";

export class HostInstallError extends Error {
  constructor(readonly code: "forbidden" | "unavailable" | "busy" | "bad_request", message: string) {
    super(message);
  }
}

/** Runs a program and returns its exit code and output (tests pass a fake). */
export type Runner = (cmd: string, args: string[], o: { cwd?: string; timeoutMs: number }) => Promise<{ code: number; output: string }>;

export interface HostInstallerOptions {
  /** data/hosts: downloads, temporary folders and the install log. */
  dir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  fetch?: typeof fetch;
  run?: Runner;
  /** The running instances of each host (the tool servers' scan). */
  scan: (id: HostAddinId) => Promise<HostAddinInstance[]>;
  /** IT policy (`mcpCatalog` allow list) allows installing this host's add-in. */
  allowed: (id: HostAddinId) => boolean;
  /** Tests use another fallback release. */
  lock?: Partial<Record<HostAddinId, HostAddinLock>>;
  /** Hard cap of a download, whatever the lock says. */
  maxDownloadBytes?: number;
  /** IT policy allows asking GitHub for the newest release (`updates` is not "off"); off = the fallback in addins.lock.json. */
  releaseCheckAllowed?: () => boolean;
}

/** The parts of GitHub's release answer that are used. */
interface GitHubRelease {
  tag_name?: string;
  assets?: { name: string; size: number; digest?: string | null }[];
}

/** How long a latest-release answer is kept. */
export const LATEST_TTL_MS = 60 * 60_000;

/** Files a release must contain (checked before anything is extracted). */
const REQUIRED: Record<HostAddinId, string[]> = {
  revit: ["T3LabRevitMCP/install.ps1", "T3LabRevitMCP/manifest.json", "T3LabRevitMCP/bridge/bridge.py"],
  autocad: ["manifest.json", "T3LabCAD.bundle/PackageContents.xml", "T3LabCAD/bridge.py"],
};
const MANIFEST: Record<HostAddinId, string> = { revit: "T3LabRevitMCP/manifest.json", autocad: "manifest.json" };

/** Default runner: no shell, no window, stdin closed (so nothing can wait for an answer). */
export const runProcess: Runner = (cmd, args, o) =>
  new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { ...(o.cwd ? { cwd: o.cwd } : {}), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
    const add = (b: Buffer) => {
      out = (out + b.toString("utf8")).slice(-64 * 1024);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => child.kill(), o.timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${out}\n${e.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output: out });
    });
  });

const tail = (s: string, lines = 40) => s.replace(/\r/g, "").split("\n").filter((l) => l.trim()).slice(-lines).join("\n");

export class HostAddinInstaller {
  private readonly jobs = new Map<HostAddinId, HostAddinJob>();
  private readonly running = new Set<HostAddinId>();

  constructor(private readonly o: HostInstallerOptions) {}

  private get env(): NodeJS.ProcessEnv {
    return this.o.env ?? process.env;
  }

  private get platform(): NodeJS.Platform {
    return this.o.platform ?? process.platform;
  }

  lockOf(id: HostAddinId): HostAddinLock {
    return this.o.lock?.[id] ?? HOST_ADDIN_LOCK[id];
  }

  private appData(): string | undefined {
    return this.env.APPDATA || undefined;
  }

  /** %APPDATA%\T3LabRevit or %APPDATA%\T3LabCAD: the add-in's own data folder. */
  dataFolder(id: HostAddinId): string | undefined {
    const a = this.appData();
    return a ? join(a, HOST_ADDINS[id].dataDir) : undefined;
  }

  private bundleFolder(): string | undefined {
    const a = this.appData();
    return a ? join(a, "Autodesk", "ApplicationPlugins", "T3LabCAD.bundle") : undefined;
  }

  /** The installed version for this Windows user, read from the add-in's folder. */
  installed(id: HostAddinId): { version: string; folder: string } | null {
    const d = this.dataFolder(id);
    if (!d) return null;
    if (id === "revit") {
      const f = join(d, "version.txt");
      return existsSync(f) ? { version: readFileSync(f, "utf8").trim(), folder: d } : null;
    }
    const b = this.bundleFolder()!;
    if (!existsSync(join(b, "PackageContents.xml"))) return null;
    for (const f of [join(d, "manifest.json"), join(d, "version.txt")]) {
      try {
        const t = readFileSync(f, "utf8");
        const v = f.endsWith(".json") ? String((JSON.parse(t) as { version?: string }).version ?? "") : t.trim();
        if (v) return { version: v, folder: b };
      } catch {
        // next
      }
    }
    // Installed by its own from-source script: the version is in PackageContents.xml.
    const m = /AppVersion="([^"]+)"/.exec(readFileSync(join(b, "PackageContents.xml"), "utf8"));
    return { version: m?.[1] ?? "unknown", folder: b };
  }

  /** All add-ins. `probe: false` skips the health calls to running windows, so the answer is at once. */
  async status(opts: { probe?: boolean } = {}): Promise<HostAddinStatus[]> {
    return Promise.all(HOST_ADDIN_IDS.map((id) => this.statusOf(id, opts)));
  }

  async statusOf(id: HostAddinId, opts: { probe?: boolean } = {}): Promise<HostAddinStatus> {
    const spec = HOST_ADDINS[id];
    const l = this.lockOf(id);
    const installed = this.installed(id);
    const probe = opts.probe !== false;
    const running = probe ? await this.o.scan(id).catch(() => [] as HostAddinInstance[]) : [];
    const win = this.platform === "win32";
    const allowed = this.o.allowed(id);
    const notes: string[] = [];
    const bad = running.filter((r) => !r.supported);
    if (bad.length) notes.push(`The running ${spec.app} add-in (${bad.map((b) => `${b.version || "unknown"}, protocol ${b.protocol ?? 0}`).join("; ")}) is not supported by this T3Lab Harness (${l.minVersion} or later, protocol ${l.minProtocol}–${l.maxProtocol}). Update the add-in, then restart ${spec.app}; if the add-in speaks a newer protocol, update T3Lab Harness.`);
    else if (running.some((r) => (r.protocol ?? 0) < l.maxProtocol)) notes.push(`The running ${spec.app} add-in uses an older wire protocol (no auth token): update the add-in, then restart ${spec.app}.`);
    if (running.some((r) => r.authMissing)) notes.push(`${spec.app} refuses this app's requests: its auth token file could not be read or is out of date. Restart ${spec.app} so the add-in writes a new one.`);
    else if (installed && installed.version !== "unknown" && !hostAddinSupported(l, installed.version)) notes.push(`The installed add-in ${installed.version} is older than ${l.minVersion}: update the add-in.`);
    const job = this.jobs.get(id);
    // What Install takes: the newest release when the last check found one it can verify, else the fallback.
    const newest = this.freshLatest(id)?.lock;
    const target = newest?.version ?? l.version;
    return {
      id,
      app: spec.app,
      pinned: { tag: l.tag, version: l.version, url: hostAddinUrl(l), sha256: l.sha256, repo: l.repo },
      ...(newest ? { newest: { tag: newest.tag, version: newest.version } } : {}),
      installed,
      running,
      ...(probe ? {} : { probed: false }),
      updateAvailable: !!installed && installed.version !== "unknown" && compareVersions(target, installed.version) > 0,
      ...(notes.length ? { versionNote: notes.join(" ") } : {}),
      allowed,
      canInstall: win && allowed && !!this.appData(),
      ...(!win ? { windowsOnly: true } : {}),
      ...(!win ? { detail: `The ${spec.app} add-in installs on Windows only.` } : !allowed ? { detail: "Turned off by your organization's policy." } : !this.appData() ? { detail: "APPDATA is not set." } : {}),
      ...(job ? { job } : {}),
    };
  }

  private setJob(id: HostAddinId, action: HostAddinJob["action"], stage: HostAddinJob["stage"], message: string): void {
    const prev = this.jobs.get(id);
    this.jobs.set(id, { action, stage, message, startedAt: prev && prev.action === action && prev.stage !== "done" && prev.stage !== "error" ? prev.startedAt : new Date().toISOString() });
  }

  private async exclusive(id: HostAddinId, fn: () => Promise<HostAddinResult>): Promise<HostAddinResult> {
    if (this.running.has(id)) throw new HostInstallError("busy", `The ${HOST_ADDINS[id].app} add-in is already being installed, checked or removed.`);
    this.running.add(id);
    try {
      return await fn();
    } finally {
      this.running.delete(id);
    }
  }

  /** The copy IT put in data/hosts/downloads/<tag>/<asset>, when its size and SHA-256 fit the release. */
  private localCopy(l: HostAddinLock): { zip: Buffer; sha256: string; source: string } | undefined {
    const local = join(this.o.dir, "downloads", l.tag, l.asset);
    if (!/^[0-9a-f]{64}$/.test(l.sha256) || !existsSync(local) || statSync(local).size > this.capOf(l)) return undefined;
    const zip = readFileSync(local);
    const sha256 = createHash("sha256").update(zip).digest("hex");
    return sha256 === l.sha256 ? { zip, sha256, source: local } : undefined;
  }

  private capOf(l: HostAddinLock): number {
    return Math.min(this.o.maxDownloadBytes ?? 128 * 1024 * 1024, Math.ceil(l.size * 1.05) + 1024);
  }

  /**
   * Downloads (or takes the local copy of) a release zip and checks size and SHA-256: GitHub's
   * published digest for the newest release, the lock's for the fallback.
   */
  async fetchRelease(id: HostAddinId, release?: HostAddinLock, kind: HostAddinInstalledRelease["source"] = "fallback"): Promise<{ zip: Buffer; sha256: string; source: string }> {
    const l = release ?? this.lockOf(id);
    const fb = this.lockOf(id);
    if (!/^[0-9a-f]{64}$/.test(l.sha256)) throw new HostInstallError("unavailable", kind === "newest" ? `GitHub publishes no SHA-256 for the ${HOST_ADDINS[id].app} add-in ${l.tag}: nothing is installed without one.` : `addins.lock.json has no SHA-256 for the ${HOST_ADDINS[id].app} add-in (${l.tag}): nothing is installed without one.`);
    const cap = this.capOf(l);
    const copy = this.localCopy(l);
    if (copy) return copy;
    const url = hostAddinUrl(l);
    const f = this.o.fetch ?? fetch;
    let res: Response;
    try {
      res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(10 * 60_000) });
    } catch (err) {
      throw new HostInstallError("unavailable", `Could not download ${url}: ${err instanceof Error ? err.message : String(err)}. On a PC without internet, copy ${fb.asset} (release ${fb.tag}) to ${join(this.o.dir, "downloads", fb.tag, fb.asset)} and press Install again.`);
    }
    if (!res.url.startsWith("https://")) throw new HostInstallError("unavailable", `The download was redirected to a non-HTTPS address (${res.url}); refused.`);
    if (!res.ok || !res.body) throw new HostInstallError("unavailable", `GitHub answered ${res.status} for ${url}.`);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > cap) throw new HostInstallError("unavailable", `The download is ${declared} bytes; the release ${l.tag} is ${l.size}. Refused.`);
    const hash = createHash("sha256");
    const parts: Buffer[] = [];
    let n = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > cap) {
        await reader.cancel().catch(() => {});
        throw new HostInstallError("unavailable", `The download is larger than the release ${l.tag} (${l.size} bytes). Refused.`);
      }
      hash.update(value);
      parts.push(Buffer.from(value));
    }
    const sha256 = hash.digest("hex");
    if (sha256 !== l.sha256)
      throw new HostInstallError(
        "unavailable",
        kind === "newest"
          ? `The downloaded ${l.asset} (${l.repo} ${l.tag}) has SHA-256 ${sha256}, not the ${l.sha256} GitHub publishes for it. Nothing was installed.`
          : `The downloaded ${l.asset} (${l.repo} ${l.tag}) has SHA-256 ${sha256}, not the ${l.sha256} in addins.lock.json (the offline fallback). The release was probably published again under the same tag. Nothing was installed. Update T3Lab Harness to get the new fallback, or ask your administrator.`,
      );
    return { zip: Buffer.concat(parts), sha256, source: url };
  }

  /** The newest release of each add-in, without `newer` (that depends on what is installed when asked). */
  private readonly latestCache = new Map<HostAddinId, { at: number; value: HostAddinLatest; lock?: HostAddinLock }>();

  private freshLatest(id: HostAddinId): { at: number; value: HostAddinLatest; lock?: HostAddinLock } | undefined {
    if (this.o.releaseCheckAllowed && !this.o.releaseCheckAllowed()) return undefined;
    const hit = this.latestCache.get(id);
    return hit && Date.now() - hit.at < LATEST_TTL_MS ? hit : undefined;
  }

  /**
   * Each add-in's newest GitHub release (api.github.com/repos/<repo>/releases/latest), kept for an
   * hour: what Install takes. It can be installed only when GitHub publishes the asset's SHA-256
   * digest; otherwise Install takes the fallback in addins.lock.json.
   */
  async latest(opts: { force?: boolean } = {}): Promise<HostAddinLatest[]> {
    return Promise.all(HOST_ADDIN_IDS.map((id) => this.latestOf(id, opts)));
  }

  /** `newer`: newer than the add-in installed now. */
  private withNewer(id: HostAddinId, v: HostAddinLatest): HostAddinLatest {
    if (v.state !== "checked" || !v.version) return v;
    const inst = this.installed(id);
    return { ...v, newer: !!inst && inst.version !== "unknown" && compareVersions(v.version, inst.version) > 0 };
  }

  /** The add-ins share a repository: asked at the same moment, they share one request. */
  private readonly asking = new Map<string, Promise<GitHubRelease>>();

  private askRelease(repo: string): Promise<GitHubRelease> {
    const running = this.asking.get(repo);
    if (running) return running;
    const ask = (async () => {
      const res = await (this.o.fetch ?? fetch)(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "T3Lab-Harness", "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      return (await res.json()) as GitHubRelease;
    })().finally(() => this.asking.delete(repo));
    this.asking.set(repo, ask);
    return ask;
  }

  private async latestOf(id: HostAddinId, opts: { force?: boolean }): Promise<HostAddinLatest> {
    if (this.o.releaseCheckAllowed && !this.o.releaseCheckAllowed()) return { id, state: "off", detail: "Update checks are turned off by your organization's policy." };
    const hit = this.latestCache.get(id);
    if (hit && !opts.force && Date.now() - hit.at < LATEST_TTL_MS) return this.withNewer(id, hit.value);
    const l = this.lockOf(id);
    try {
      const r = await this.askRelease(l.repo);
      const tag = String(r.tag_name ?? "");
      const version = tag.replace(/^v/i, "");
      // By its exact name: one release holds the zips of every app.
      const asset = (r.assets ?? []).find((a) => a.name === l.asset);
      const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? "")?.[1]?.toLowerCase();
      const value: HostAddinLatest = { id, state: "checked", tag, version, digest: !!digest, checkedAt: new Date().toISOString() };
      // Installable only with a tag that is a version, a plain asset name, a size and the digest; else the fallback.
      const usable = !!asset && !!digest && /^v?\d+(\.\d+)*([-+][0-9A-Za-z.-]+)?$/.test(tag) && /^[\w.-]+$/.test(asset.name) && Number.isFinite(asset.size) && asset.size > 0;
      const lock = usable ? { ...l, tag, version, asset: asset.name, sha256: digest, size: asset.size } : undefined;
      this.latestCache.set(id, { at: Date.now(), value, ...(lock ? { lock } : {}) });
      return this.withNewer(id, value);
    } catch (err) {
      return { id, state: "error", detail: `Could not ask GitHub for the newest ${HOST_ADDINS[id].app} add-in: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  /**
   * The release an install takes: the newest one (verified against GitHub's digest), or the fallback
   * in addins.lock.json and why. `release: "latest"` refuses instead of falling back.
   */
  private async choose(id: HostAddinId, release?: "pinned" | "latest"): Promise<{ lock: HostAddinLock; source: HostAddinInstalledRelease["source"]; reason?: string }> {
    const fb = this.lockOf(id);
    if (release === "pinned") return { lock: fb, source: "fallback", reason: "The fallback release in addins.lock.json was asked for." };
    if (release !== "latest" && this.localCopy(fb)) return { lock: fb, source: "fallback", reason: `${fb.asset} ${fb.tag} was put in ${join(this.o.dir, "downloads", fb.tag)} (offline install).` };
    const v = await this.latestOf(id, {});
    const hit = this.latestCache.get(id);
    if (v.state === "checked" && hit?.lock) return { lock: hit.lock, source: "newest" };
    const reason = v.state === "off" || v.state === "error" ? (v.detail ?? "GitHub could not be reached.") : `GitHub publishes no SHA-256 for the ${fb.asset} asset of ${v.tag || "the newest release"}, so it cannot be checked.`;
    if (release === "latest") throw new HostInstallError("unavailable", `${reason} Nothing was installed.`);
    return { lock: fb, source: "fallback", reason };
  }

  /**
   * Install or update. `connectClients`: also connect the user's other AI apps (Claude Desktop, Codex, ...).
   * No `release`: the newest release (GitHub's digest checked), else the fallback in addins.lock.json.
   * `release: "latest"`: the newest only. `release: "pinned"`: the fallback only.
   */
  install(id: HostAddinId, opts: { connectClients?: boolean; release?: "pinned" | "latest" } = {}): Promise<HostAddinResult> {
    return this.exclusive(id, async () => {
      const spec = HOST_ADDINS[id];
      const st = await this.statusOf(id);
      if (!st.allowed) throw new HostInstallError("forbidden", "Turned off by your organization's policy.");
      if (!st.canInstall) throw new HostInstallError("unavailable", st.detail ?? `The ${spec.app} add-in cannot be installed here.`);
      let tmp: string | undefined;
      try {
        this.setJob(id, "install", "download", `Looking for the newest ${spec.app} add-in…`);
        const pick = await this.choose(id, opts.release);
        const l = pick.lock;
        this.setJob(id, "install", "download", `Downloading ${l.asset} ${l.tag}…`);
        const { zip, sha256, source } = await this.fetchRelease(id, l, pick.source);
        this.setJob(id, "install", "verify", "Checking the zip…");
        const entries = checkZip(zip, REQUIRED[id]);
        const manifest = JSON.parse(readZipFile(zip, entries, MANIFEST[id])!.toString("utf8")) as { version?: string; protocol?: unknown };
        if (manifest.version !== l.version) throw new ZipCheckError(`The release says version ${manifest.version}, ${pick.source === "newest" ? "its tag" : "the lock"} ${l.version}.`);
        if (manifest.protocol !== undefined && (typeof manifest.protocol !== "number" || !Number.isInteger(manifest.protocol) || !hostAddinProtocolSupported(l, manifest.protocol)))
          throw new HostInstallError("unavailable", `The ${spec.app} add-in ${l.tag} speaks wire protocol ${String(manifest.protocol)}; this T3Lab Harness speaks ${l.minProtocol}–${l.maxProtocol}. Update T3Lab Harness first. Nothing was installed.`);
        this.setJob(id, "install", "extract", "Extracting…");
        mkdirSync(join(this.o.dir, "tmp"), { recursive: true });
        tmp = mkdtempSync(join(this.o.dir, "tmp", `${id}-`));
        extractZip(zip, entries, tmp);
        this.setJob(id, "install", "run", `Installing the ${spec.app} add-in ${l.version}…`);
        const out = id === "revit" ? await this.runRevitInstaller(tmp, opts.connectClients) : await this.installAutocad(tmp, l.version, opts.connectClients);
        const release: HostAddinInstalledRelease = { source: pick.source, tag: l.tag, version: l.version, sha256, ...(pick.reason ? { reason: pick.reason } : {}) };
        this.log({ id, action: "install", release: pick.source, tag: l.tag, version: l.version, sha256, source, ...(pick.reason ? { reason: pick.reason } : {}), ok: out.ok });
        const what = pick.source === "newest" ? `the newest release ${l.version}` : `the fallback release ${l.version}`;
        this.setJob(id, "install", out.ok ? "done" : "error", out.ok ? `Installed ${what}. Restart ${spec.app} to load it.` : `The installer failed. ${out.output.split("\n").pop() ?? ""}`);
        const output = pick.source === "fallback" && pick.reason ? `${out.output}\nInstalled the fallback release ${l.tag} (addins.lock.json): ${pick.reason}` : out.output;
        return { ok: out.ok, output, sha256, release, restartHost: out.ok, status: await this.statusOf(id) };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setJob(id, "install", "error", msg);
        if (err instanceof HostInstallError) throw err;
        return { ok: false, output: msg, status: await this.statusOf(id) };
      } finally {
        if (tmp) rmSync(tmp, { recursive: true, force: true });
      }
    });
  }

  private powershell(script: string, args: string[], cwd?: string) {
    const run = this.o.run ?? runProcess;
    return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args], { ...(cwd ? { cwd } : {}), timeoutMs: 15 * 60_000 });
  }

  private async runRevitInstaller(dir: string, connectClients?: boolean): Promise<{ ok: boolean; output: string }> {
    const pkg = join(dir, "T3LabRevitMCP");
    // Installs from this unzipped release (it never downloads the add-in again). Not -Yes: Claude Desktop is never closed.
    const r = await this.powershell(join(pkg, "install.ps1"), connectClients ? [] : ["-NoClients"], pkg);
    return { ok: r.code === 0, output: tail(r.output) };
  }

  /** The AutoCAD release has no installer: the same copies its README describes (no admin). */
  private async installAutocad(dir: string, version: string, connectClients?: boolean): Promise<{ ok: boolean; output: string }> {
    const bundle = this.bundleFolder()!;
    const data = this.dataFolder("autocad")!;
    const lines: string[] = [];
    const locked: string[] = [];
    const copyTree = (from: string, to: string) => {
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(from)) {
        const s = join(from, name);
        const d = join(to, name);
        if (statSync(s).isDirectory()) copyTree(s, d);
        else
          try {
            cpSync(s, d, { force: true });
          } catch {
            locked.push(d);
          }
      }
    };
    copyTree(join(dir, "T3LabCAD.bundle"), bundle);
    lines.push(`Bundle → ${bundle}`);
    copyTree(join(dir, "T3LabCAD"), data);
    writeFileSync(join(data, "manifest.json"), readFileSync(join(dir, "manifest.json")));
    writeFileSync(join(data, "version.txt"), version);
    lines.push(`Bridge → ${join(data, "bridge.py")}`);
    if (locked.length) lines.push(`In use by AutoCAD, not replaced: ${locked.join(", ")}. Close AutoCAD and press Update again.`);
    if (connectClients) lines.push(await this.registerAutocadClients(data, []));
    return { ok: !locked.length, output: lines.join("\n") };
  }

  /** Python for the AutoCAD bridge's register_mcp.py: the Revit add-in's private one, the one of the T3Lab MCP installer, else py / python. */
  private python(): string[] | undefined {
    const rv = this.dataFolder("revit");
    if (rv && existsSync(join(rv, "python", "python.exe"))) return [join(rv, "python", "python.exe")];
    const shared = this.env.LOCALAPPDATA && join(this.env.LOCALAPPDATA, "T3LabMCP", "python", "python.exe");
    if (shared && existsSync(shared)) return [shared];
    return this.platform === "win32" ? ["py", "-3"] : ["python3"];
  }

  private async registerAutocadClients(data: string, extra: string[]): Promise<string> {
    const py = this.python();
    if (!py) return "No Python found: the other AI apps were not connected.";
    const run = this.o.run ?? runProcess;
    const r = await run(py[0]!, [...py.slice(1), "-I", join(data, "register_mcp.py"), "--bridge", join(data, "bridge.py"), "--python", py[0]!, ...extra], { timeoutMs: 120_000 });
    return r.code === 0 ? tail(r.output, 10) : `Connecting the other AI apps failed (Python missing or an app is open): ${tail(r.output, 5)}`;
  }

  check(id: HostAddinId): Promise<HostAddinResult> {
    return this.exclusive(id, async () => {
      this.setJob(id, "check", "run", "Checking…");
      const lines: string[] = [];
      let ok = true;
      const inst = this.installed(id);
      if (id === "revit" && this.platform === "win32" && inst && existsSync(join(inst.folder, "install.ps1"))) {
        const r = await this.powershell(join(inst.folder, "install.ps1"), ["-Check"]);
        lines.push(tail(r.output));
        ok = r.code === 0;
      } else {
        lines.push(inst ? `Installed: ${inst.version} (${inst.folder})` : `The ${HOST_ADDINS[id].app} add-in is not installed for this Windows user.`);
        ok = !!inst;
      }
      const running = await this.o.scan(id).catch(() => [] as HostAddinInstance[]);
      lines.push(running.length ? running.map((r) => `${HOST_ADDINS[id].app} answering on port ${r.port}: add-in ${r.version}${r.supported ? "" : " (not supported: update it)"}${r.activeDocument ? `, ${r.activeDocument}` : ""}`).join("\n") : `${HOST_ADDINS[id].app} is not running (or the add-in is not loaded).`);
      this.setJob(id, "check", "done", ok ? "Checked." : "Checked: see the output.");
      return { ok, output: lines.join("\n"), status: await this.statusOf(id) };
    });
  }

  uninstall(id: HostAddinId): Promise<HostAddinResult> {
    return this.exclusive(id, async () => {
      const inst = this.installed(id);
      if (!inst) return { ok: true, output: "Nothing to remove.", status: await this.statusOf(id) };
      this.setJob(id, "uninstall", "run", "Removing…");
      let ok = true;
      let output: string;
      if (id === "revit") {
        const script = join(inst.folder, "install.ps1");
        if (!existsSync(script)) {
          ok = false;
          output = `${script} is missing; remove the add-in by hand.`;
        } else {
          const r = await this.powershell(script, ["-Uninstall"]);
          ok = r.code === 0;
          output = tail(r.output);
        }
      } else {
        const data = this.dataFolder("autocad")!;
        const lines: string[] = [];
        if (existsSync(join(data, "register_mcp.py"))) lines.push(await this.registerAutocadClients(data, ["--remove"]));
        try {
          rmSync(this.bundleFolder()!, { recursive: true, force: true });
          lines.push(`Removed ${this.bundleFolder()}`);
        } catch (err) {
          ok = false;
          lines.push(`Could not remove the bundle (AutoCAD has it open?): ${err instanceof Error ? err.message : String(err)}. Close AutoCAD and try again.`);
        }
        for (const f of ["bridge.py", "register_mcp.py", "tools_snapshot.json", "manifest.json", "version.txt"]) rmSync(join(data, f), { force: true });
        lines.push(`Removed the bridge from ${data} (the add-in's logs and settings there are kept).`);
        output = lines.join("\n");
      }
      this.log({ id, action: "uninstall", ok });
      this.setJob(id, "uninstall", ok ? "done" : "error", ok ? "Removed." : "Removing failed: see the output.");
      return { ok, output, status: await this.statusOf(id) };
    });
  }

  private log(entry: Record<string, unknown>): void {
    try {
      mkdirSync(this.o.dir, { recursive: true });
      appendFileSync(join(this.o.dir, "installs.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
    } catch {
      // a log only
    }
  }
}
