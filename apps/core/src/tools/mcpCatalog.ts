import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { KeyObject } from "node:crypto";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { POLICY_OFF_MESSAGE, type McpCatalogFileInfo, type McpCatalogItem, type McpCatalogSources } from "@t3lab/protocol";
import { z } from "zod";
import { CatalogFileSchema, T3LAB_CATALOG, builtinKillSwitches, builtinPackages, builtinRemotes, isPackageEntry, isRemoteEntry, lockedPackages, type BridgeEntry, type CatalogEntry, type PackageEntry, type RemoteEntry } from "./catalogEntries.js";
import { CATALOG_PUBLIC_KEYS, keyId, publicKeyFrom, sha256, verifyCatalog } from "./catalogSign.js";
import type { ToolHost } from "./host.js";
import { McpStdioServer, type McpServerConfig } from "./mcp.js";
import { McpOAuth } from "./mcpOAuth.js";
import { memorySink, type SecretSink } from "../aps/secretSink.js";
import { withNetworkEnv } from "../net/proxy.js";

const FileSchema = z.object({ connected: z.array(z.object({ id: z.string(), bridgePath: z.string().optional(), projectId: z.string().optional(), oauth: z.boolean().optional() })).default([]) });

export class CatalogError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

/**
 * The platform the catalogue checks against. For development only, T3_MCP_CATALOG_PLATFORM
 * (e.g. win32) overrides it, and only while the Core runs from its .ts sources.
 */
export function catalogPlatform(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, fromSource = import.meta.url.endsWith(".ts")): NodeJS.Platform {
  const o = env.T3_MCP_CATALOG_PLATFORM;
  return fromSource && o ? (o as NodeJS.Platform) : platform;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** `<folder>/<newest x.y.z>/<file>`, or undefined. Pre-releases and other folders are skipped. */
export function newestVersioned(folder: string, file: string[]): string | undefined {
  let names: string[];
  try {
    names = readdirSync(folder).filter((n) => /^\d+(\.\d+)+$/.test(n));
  } catch {
    return undefined;
  }
  return names.sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((n) => join(folder, n, ...file)).find(isFile);
}

/** First match of a program on PATH. Looks at files only, never runs anything. Store aliases come last. */
export function findOnPath(program: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | undefined {
  const exe = platform === "win32" ? `${program}.exe` : program;
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const alias = (d: string) => /[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i.test(d);
  for (const dir of [...dirs.filter((d) => !alias(d)), ...dirs.filter(alias)]) {
    if (isFile(join(dir, exe))) return join(dir, exe);
  }
  return undefined;
}

/**
 * npm's CLI script next to a Node binary: `node_modules/npm/bin/npm-cli.js` beside node.exe
 * (the Windows zip and our bundled runtime) or `../lib/node_modules/npm` (Unix tarballs).
 */
export function findNpmCli(node: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.T3_NPM_CLI) return env.T3_NPM_CLI;
  const d = dirname(node);
  return [join(d, "node_modules", "npm", "bin", "npm-cli.js"), join(d, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find(isFile);
}

/** A command as the user reads it: quoted where it has spaces. */
export function showCommand(cmd: string, args: string[]): string {
  const q = (s: string) => (/[\s"]/.test(s) || s === "" ? `"${s.replace(/"/g, '\\"')}"` : s);
  return [cmd, ...args].map(q).join(" ");
}

interface Resolved {
  bridge?: string;
  bridgeFound: boolean;
  python?: { command: string; args: string[] };
}

/** One step of an install: a program, its arguments, and where it runs. */
export interface InstallStep {
  command: string;
  args: string[];
  cwd?: string;
}

/** Runs one install step; tests replace it. */
export type StepRunner = (step: InstallStep, env: NodeJS.ProcessEnv) => Promise<{ code: number; output: string }>;

const runStep: StepRunner = (step, env) =>
  new Promise((resolve) => {
    execFile(step.command, step.args, { env, ...(step.cwd ? { cwd: step.cwd } : {}), timeout: 15 * 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === "number" ? Number((err as { code: number }).code) : 1) : 0;
      resolve({ code, output: `${String(stdout)}\n${String(stderr)}${err && !stderr ? `\n${err.message}` : ""}`.trim() });
    });
  });

export interface McpCatalogOptions {
  tools: ToolHost;
  /** The IT policy's mcpCatalog check: entries it does not allow are not started or connected. */
  allowed?: (id: string) => boolean;
  /** mcp-catalog.json in the data folder; null keeps choices in memory (tests). */
  file: string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Bridge entries (T3Lab's own servers). */
  entries?: BridgeEntry[];
  /** Built-in package entries; default catalog/builtin.json. */
  packages?: PackageEntry[];
  /** Built-in remote entries; default catalog/builtin.json. */
  remotes?: RemoteEntry[];
  /** Where the sign-ins of remote entries are kept (the Shell's keychain); default memory only. */
  secrets?: SecretSink;
  /** Opens the system browser for a sign-in (tests replace it). */
  openUrl?: (url: string) => boolean;
  /** Folder of signed catalogue files (`*.json` with `*.json.sig`); null for none. */
  catalogDir?: string | null;
  /** Office keys file (`{ "keys": ["<base64>"] }`), next to the catalogue folder. */
  keysFile?: string | null;
  /** Extra trusted public keys (tests). */
  keys?: KeyObject[];
  /** Where packages are installed: <runtimes>/mcp/<id>/<version>/. null: no installs (tests without them). */
  runtimesDir?: string | null;
  /** The bundled uv. */
  uv?: string;
  /** Node that runs npm and npx servers (the Core's own Node). */
  node?: string;
  /** npm's CLI script; found next to `node` when not given. */
  npmCli?: string;
  /** The folder of a project, for project-scoped servers. */
  projectFolder?: (projectId: string) => string | null | undefined;
  run?: StepRunner;
  /** Server ids in mcp.json: an entry with the same id is already connected by hand. */
  mcpJsonIds?: () => string[];
}

interface Saved {
  bridgePath?: string;
  projectId?: string;
  /** A remote entry: the Shell reads this to hand back the sign-in from the keychain. */
  oauth?: boolean;
}

/**
 * The MCP catalogue (6.2–6.4) without an app restart.
 *
 * - Detection is passive: it looks for files (bridge, Python, an installed package) and runs
 *   nothing until the user presses Install or Connect.
 * - Install is a user click (`mcpCatalog.install`, UI token only). It runs the commands the UI
 *   showed, with the bundled uv or the bundled Node's npm, into the data folder, from the
 *   entry's lock file in which every package is pinned with a hash.
 * - A connected package server runs with the project folder as its working folder (project
 *   scope), the entry's environment, and registers through the normal MCP stdio path.
 * - A remote entry needs no install: Connect opens the browser for its sign-in, Disconnect
 *   forgets the sign-in.
 */
export class McpCatalog {
  private readonly connected = new Map<string, Saved>();
  private readonly busy = new Set<string>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly bridges: BridgeEntry[];
  private packages: PackageEntry[] = [];
  private remotes: RemoteEntry[] = [];
  /** One sign-in per remote entry, kept while its address stays the same. */
  private readonly auths = new Map<string, McpOAuth>();
  private files: McpCatalogFileInfo[] = [];
  private readonly signedIds = new Set<string>();
  /** Subscription paths turned off by a trusted catalogue file (4.3 B rule 4). */
  private killed = new Set<string>();
  /** Called after the catalogue files were read again (the kill switches may have changed). */
  onReload?: () => void;
  loadError: string | undefined;

  constructor(private readonly o: McpCatalogOptions) {
    this.env = o.env ?? process.env;
    this.platform = o.platform ?? catalogPlatform(this.env);
    this.bridges = o.entries ?? T3LAB_CATALOG;
    this.loadCatalogs();
  }

  get file(): string | null {
    return this.o.file;
  }

  /** Trusted keys: compiled in, the office keys file, and test keys. A bad key is skipped. */
  private trustedKeys(): KeyObject[] {
    const texts = [...CATALOG_PUBLIC_KEYS];
    if (this.o.keysFile && existsSync(this.o.keysFile)) {
      try {
        const j = JSON.parse(readFileSync(this.o.keysFile, "utf8")) as { keys?: unknown };
        if (Array.isArray(j.keys)) texts.push(...j.keys.filter((k): k is string => typeof k === "string"));
      } catch {
        // an unreadable keys file trusts nothing
      }
    }
    const keys: KeyObject[] = [];
    for (const t of texts) {
      try {
        keys.push(publicKeyFrom(t));
      } catch {
        // skipped
      }
    }
    return [...keys, ...(this.o.keys ?? [])];
  }

  /** Reads the built-in entries and every signed file. Called at start and by `reload`. */
  loadCatalogs(): void {
    const files: McpCatalogFileInfo[] = [];
    let packages: PackageEntry[];
    let remotes = [...(this.o.remotes ?? (this.o.packages ? [] : builtinRemotes()))];
    if (this.o.packages) {
      packages = [...this.o.packages];
      files.push({ name: "built-in", source: "built-in", state: "loaded", entries: packages.length + remotes.length + this.bridges.length });
    } else {
      const b = builtinPackages();
      packages = b.entries;
      files.push({ name: "built-in", source: "built-in", state: b.error ? "refused" : "loaded", entries: b.entries.length + remotes.length + this.bridges.length, ...(b.error ? { detail: b.error } : {}) });
    }
    this.signedIds.clear();
    const killed = new Set<string>(this.o.packages ? [] : builtinKillSwitches());
    const dir = this.o.catalogDir;
    if (dir && existsSync(dir)) {
      const keys = this.trustedKeys();
      for (const name of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
        const refuse = (detail: string) => files.push({ name, source: "signed", state: "refused", entries: 0, detail });
        const data = readFileSync(join(dir, name));
        const sigFile = join(dir, `${name}.sig`);
        if (!existsSync(sigFile)) {
          refuse("No signature file (.sig). Catalogue files must be signed.");
          continue;
        }
        if (!keys.length) {
          refuse("This build has no catalogue key yet, so signed catalogue files cannot be checked.");
          continue;
        }
        const key = verifyCatalog(data, readFileSync(sigFile, "utf8"), keys);
        if (!key) {
          refuse("The signature does not match a trusted key. The file was changed or signed with another key.");
          continue;
        }
        let parsed: z.infer<typeof CatalogFileSchema>;
        try {
          const r = CatalogFileSchema.safeParse(JSON.parse(data.toString("utf8")));
          if (!r.success) {
            refuse(`Not a valid catalogue: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
            continue;
          }
          parsed = r.data;
        } catch (err) {
          refuse(`Not JSON: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        const added = [...parsed.entries, ...(parsed.remote ?? [])];
        const clash = added.find((e) => this.bridges.some((b) => b.id === e.id));
        if (clash) {
          refuse(`Entry ${clash.id} has the id of a T3Lab server.`);
          continue;
        }
        // A signed entry replaces a built-in one with the same id (an update is a new entry the user installs).
        for (const e of added) {
          packages = packages.filter((p) => p.id !== e.id);
          remotes = remotes.filter((r) => r.id !== e.id);
          if (e.runtime.kind === "url") remotes.push(e as RemoteEntry);
          else packages.push(e as PackageEntry);
          this.signedIds.add(e.id);
        }
        for (const k of parsed.killSwitches ?? []) killed.add(k.toLowerCase());
        files.push({ name, source: "signed", state: "loaded", entries: added.length, keyId: keyId(key) });
      }
    }
    this.packages = packages;
    this.remotes = remotes;
    this.files = files;
    this.killed = killed;
    this.onReload?.();
  }

  /** True when a trusted catalogue file turns this subscription path off (the remote kill switch). */
  killSwitched(id: string): boolean {
    return this.killed.has(id.toLowerCase());
  }

  sources(): McpCatalogSources {
    return { files: this.files, ...(this.o.catalogDir ? { dir: this.o.catalogDir } : {}), keys: this.trustedKeys().map(keyId) };
  }

  load(): void {
    if (!this.o.file) return;
    let raw: string;
    try {
      raw = readFileSync(this.o.file, "utf8");
    } catch {
      return;
    }
    try {
      for (const c of FileSchema.parse(JSON.parse(raw)).connected) this.connected.set(c.id, { ...(c.bridgePath ? { bridgePath: c.bridgePath } : {}), ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.oauth ? { oauth: true } : {}) });
    } catch (err) {
      this.loadError = `${this.o.file}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Adds the saved servers to the tool host before ToolHost.startAll. */
  addSaved(): void {
    for (const cfg of this.savedConfigs()) if (!this.o.tools.has(cfg.id)) this.o.tools.add(new McpStdioServer(cfg));
  }

  /**
   * After an IT policy change: stops the saved connections the policy no longer allows (they stay
   * saved) and starts the ones it allows again. Returns the ids stopped and started.
   */
  async applyPolicy(): Promise<{ stopped: string[]; started: string[] }> {
    const stopped: string[] = [];
    const started: string[] = [];
    for (const id of this.connected.keys()) {
      if (this.o.allowed && !this.o.allowed(id) && this.o.tools.has(id) && !this.inMcpJson(id)) {
        await this.o.tools.remove(id);
        stopped.push(id);
      }
    }
    for (const cfg of this.savedConfigs()) {
      if (this.o.tools.has(cfg.id) || this.busy.has(cfg.id)) continue;
      const server = new McpStdioServer(cfg);
      this.o.tools.add(server);
      await server.start();
      started.push(cfg.id);
    }
    return { stopped, started };
  }

  list(): McpCatalogItem[] {
    return this.all().map((e) => {
      const item = this.item(e);
      return this.o.allowed && !this.o.allowed(e.id) ? { ...item, managed: true, detail: POLICY_OFF_MESSAGE } : item;
    });
  }

  /** Servers to hand to external agents in session/new (mcp.json servers are passed separately). */
  agentServers(): McpServerConfig[] {
    // ACP session/new gets stdio servers; URL servers stay with the native agent.
    return this.savedConfigs().filter((c) => !c.url);
  }

  private savedConfigs(): McpServerConfig[] {
    const out: McpServerConfig[] = [];
    for (const [id, saved] of this.connected) {
      const e = this.entry(id);
      if (!e || !this.supported(e) || this.inMcpJson(id) || (this.o.allowed && !this.o.allowed(id))) continue;
      const cfg = isRemoteEntry(e) ? this.remoteConfig(e) : isPackageEntry(e) ? this.packageConfig(e, saved.projectId).cfg : this.config(e, this.resolve(e, saved.bridgePath));
      if (cfg) out.push(cfg);
    }
    return out;
  }

  /**
   * Installs a package entry into the data folder: the user's click (UI token only). Runs the
   * commands `installCommands` showed, then checks that the pinned version is what got installed.
   */
  async install(id: string): Promise<McpCatalogItem> {
    const e = this.entry(id);
    if (!e) throw new CatalogError("not_found", `Not in the catalogue: ${id}`);
    if (isRemoteEntry(e)) throw new CatalogError("bad_request", `${e.name} needs no install. Press Connect.`);
    if (!isPackageEntry(e)) throw new CatalogError("bad_request", `${e.name} is installed by its own installer. Run the command shown, then press Connect.`);
    if (!this.supported(e)) throw new CatalogError("bad_request", `${e.name} does not run on this system`);
    if (this.busy.has(id)) throw new CatalogError("bad_request", `${e.name} is already installing or connecting`);
    const plan = this.plan(e);
    if ("error" in plan) throw new CatalogError("bad_request", plan.error);
    const r = e.runtime;
    // The lock must still match the hash that was checked when the catalogue was read.
    const lockText = r.kind === "uvx" ? r.requirements.text : r.lock.text;
    if (sha256(lockText) !== (r.kind === "uvx" ? r.requirements.sha256 : r.lock.sha256)) throw new CatalogError("bad_request", "The lock file does not match its hash. Nothing was installed.");
    this.busy.add(id);
    try {
      rmSync(plan.dir, { recursive: true, force: true });
      mkdirSync(plan.dir, { recursive: true });
      if (r.kind === "uvx") writeFileSync(join(plan.dir, "requirements.txt"), lockText);
      else {
        writeFileSync(join(plan.dir, "package.json"), `${JSON.stringify({ name: "t3lab-mcp-server", private: true, dependencies: { [r.package]: r.version } }, null, 2)}\n`);
        writeFileSync(join(plan.dir, "package-lock.json"), lockText);
      }
      const env = withNetworkEnv({ ...this.env, ...plan.env });
      const log: string[] = [];
      for (const step of plan.steps) {
        const out = await (this.o.run ?? runStep)(step, env);
        log.push(`> ${showCommand(step.command, step.args)}\n${out.output}`);
        if (out.code !== 0) {
          writeFileSync(join(plan.dir, "install.log"), log.join("\n\n"));
          return { ...this.item(e), state: "not-installed", detail: `Install failed (exit code ${out.code}): ${lastLines(out.output)}. The log is in ${join(plan.dir, "install.log")}.` };
        }
      }
      writeFileSync(join(plan.dir, "install.log"), log.join("\n\n"));
      const check = this.verifyInstalled(e, plan.dir);
      if (check) {
        rmSync(plan.marker, { force: true });
        return { ...this.item(e), state: "not-installed", detail: check };
      }
      writeFileSync(plan.marker, JSON.stringify({ id: e.id, package: r.package, version: r.version, lockSha256: sha256(lockText), installedAt: new Date().toISOString() }, null, 1));
      return this.item(e);
    } finally {
      this.busy.delete(id);
    }
  }

  /** Removes an installed package (not while it is connected). */
  async uninstall(id: string): Promise<McpCatalogItem> {
    const e = this.entry(id);
    if (!e) throw new CatalogError("not_found", `Not in the catalogue: ${id}`);
    if (isRemoteEntry(e)) throw new CatalogError("bad_request", `${e.name} has nothing installed.`);
    if (!isPackageEntry(e)) throw new CatalogError("bad_request", `${e.name} is removed with its own installer.`);
    if (this.connected.has(id)) throw new CatalogError("bad_request", `Disconnect ${e.name} first.`);
    if (!this.o.runtimesDir) throw new CatalogError("bad_request", "Installs are not available here");
    rmSync(join(this.o.runtimesDir, "mcp", e.id), { recursive: true, force: true });
    return this.item(e);
  }

  async connect(id: string, options: { bridgePath?: string; projectId?: string } | string = {}): Promise<McpCatalogItem> {
    const opts = typeof options === "string" ? { bridgePath: options } : options;
    const e = this.entry(id);
    if (!e) throw new CatalogError("not_found", `Not in the catalogue: ${id}`);
    if (!this.supported(e)) throw new CatalogError("bad_request", e.runtime.kind !== "bridge" ? `${e.name} does not run on this system` : `${e.name} runs on Windows only`);
    if (this.inMcpJson(id)) throw new CatalogError("bad_request", `mcp.json already has a server named ${id}`);
    if (this.busy.has(id)) throw new CatalogError("bad_request", `${e.name} is already connecting`);
    let cfg: McpServerConfig | undefined;
    let saved: Saved;
    if (isRemoteEntry(e)) {
      cfg = this.remoteConfig(e);
      saved = { oauth: true };
    } else if (isPackageEntry(e)) {
      const projectId = opts.projectId ?? this.connected.get(id)?.projectId;
      if (e.scope === "project" && !projectId) throw new CatalogError("bad_request", `${e.name} runs in a project folder. Choose a project.`);
      const r = this.packageConfig(e, projectId);
      if (!r.cfg) throw new CatalogError("bad_request", r.missing);
      cfg = r.cfg;
      saved = e.scope === "project" && projectId ? { projectId } : {};
    } else {
      const bridgePath = opts.bridgePath;
      if (bridgePath !== undefined && (!isAbsolute(bridgePath) || !isFile(bridgePath))) throw new CatalogError("bad_request", `No bridge file at ${bridgePath}`);
      const custom = bridgePath ?? this.connected.get(id)?.bridgePath;
      const r = this.resolve(e, custom);
      cfg = this.config(e, r);
      if (!cfg) throw new CatalogError("bad_request", this.missing(e, r));
      saved = custom ? { bridgePath: custom } : {};
    }
    this.busy.add(id);
    try {
      await this.o.tools.remove(id);
      const server = new McpStdioServer(cfg);
      await server.start();
      if (server.needsSignIn()) {
        // Saved first: the Shell hands the sign-in back at the next start only for listed ids.
        this.connected.set(id, saved);
        this.save();
        try {
          await server.signIn();
        } catch (err) {
          await server.stop();
          if (this.connected.delete(id)) this.save();
          throw new CatalogError("bad_request", err instanceof Error ? err.message : String(err));
        }
      }
      const info = server.info();
      if (info.status !== "ready") {
        await server.stop();
        if (isRemoteEntry(e) && this.connected.delete(id)) this.save();
        return { ...this.item(e), state: "error", detail: `Did not start: ${info.detail ?? info.status}` };
      }
      this.o.tools.add(server);
      this.connected.set(id, saved);
      this.save();
      return this.item(e);
    } finally {
      this.busy.delete(id);
    }
  }

  async disconnect(id: string): Promise<McpCatalogItem> {
    const e = this.entry(id);
    if (!e) throw new CatalogError("not_found", `Not in the catalogue: ${id}`);
    if (this.inMcpJson(id)) throw new CatalogError("bad_request", `${id} comes from mcp.json; remove it there`);
    if (this.connected.delete(id)) this.save();
    await this.o.tools.remove(id);
    if (isRemoteEntry(e)) {
      this.oauthOf(e).forget();
      this.auths.delete(id);
    }
    return this.item(e);
  }

  /** The commands Install runs, exactly as shown in the UI. */
  installCommands(id: string): string[] {
    const e = this.entry(id);
    if (!e || !isPackageEntry(e)) return [];
    const p = this.plan(e);
    return "error" in p ? [] : p.steps.map((s) => showCommand(s.command, s.args));
  }

  private all(): CatalogEntry[] {
    return [...this.bridges, ...this.packages, ...this.remotes];
  }

  private oauthOf(e: RemoteEntry): McpOAuth {
    const had = this.auths.get(e.id);
    if (had && had.serverUrl === e.runtime.url) return had;
    had?.cancel();
    const made = new McpOAuth({
      id: e.id, label: e.name, serverUrl: e.runtime.url, secrets: this.o.secrets ?? memorySink(),
      ...(this.o.openUrl ? { openUrl: this.o.openUrl } : {}),
    });
    this.auths.set(e.id, made);
    return made;
  }

  private remoteConfig(e: RemoteEntry): McpServerConfig {
    return { id: e.id, label: e.name, command: "", url: e.runtime.url, oauth: this.oauthOf(e), openWorldAsks: true };
  }

  private entry(id: string): CatalogEntry | undefined {
    return this.all().find((e) => e.id === id);
  }

  private supported(e: CatalogEntry): boolean {
    return (e.platforms as string[]).includes(this.platform);
  }

  private inMcpJson(id: string): boolean {
    return this.o.mcpJsonIds?.().includes(id) ?? false;
  }

  /** Where an entry goes and what installs it. */
  private plan(e: PackageEntry): { dir: string; marker: string; steps: InstallStep[]; env: NodeJS.ProcessEnv } | { error: string } {
    if (!this.o.runtimesDir) return { error: "Installs are not available here." };
    const r = e.runtime;
    const dir = join(this.o.runtimesDir, "mcp", e.id, r.version);
    const marker = join(dir, ".t3lab-installed.json");
    if (r.kind === "uvx") {
      if (!this.o.uv || !isFile(this.o.uv)) return { error: "uv was not found. It ships with the installer; in development install uv or set T3_UV." };
      const venv = join(dir, "venv");
      return {
        dir,
        marker,
        env: { UV_CACHE_DIR: join(this.o.runtimesDir, "uv-cache"), UV_PYTHON_INSTALL_DIR: join(this.o.runtimesDir, "python"), UV_NO_CONFIG: "1" },
        steps: [
          { command: this.o.uv, args: ["venv", venv, "--python", r.python, "--managed-python"] },
          { command: this.o.uv, args: ["pip", "install", "--require-hashes", "-r", join(dir, "requirements.txt"), "--python", venv] },
        ],
      };
    }
    const node = this.o.node ?? process.execPath;
    const npm = this.o.npmCli ?? findNpmCli(node, this.env);
    if (!npm) return { error: "npm was not found next to the bundled Node. Reinstall the app, or in development set T3_NPM_CLI." };
    return {
      dir,
      marker,
      env: { npm_config_cache: join(this.o.runtimesDir, "npm-cache"), npm_config_update_notifier: "false", npm_config_fund: "false" },
      steps: [{ command: node, args: [npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev", "--prefix", dir] }],
    };
  }

  /** What the install left, checked against the entry. A message when it is wrong. */
  private verifyInstalled(e: PackageEntry, dir: string): string | undefined {
    const r = e.runtime;
    if (r.kind === "uvx") {
      const exe = this.uvxExe(e, dir);
      return isFile(exe) ? undefined : `The install did not create ${exe}.`;
    }
    const pj = join(dir, "node_modules", ...r.package.split("/"), "package.json");
    try {
      const v = (JSON.parse(readFileSync(pj, "utf8")) as { version?: string }).version;
      if (v !== r.version) return `npm installed ${r.package} ${String(v)}, not the pinned ${r.version}.`;
    } catch {
      return `The install did not create ${pj}.`;
    }
    const bin = join(dir, "node_modules", ...r.package.split("/"), ...r.bin.split("/"));
    return isFile(bin) ? undefined : `The install did not create ${bin}.`;
  }

  private uvxExe(e: PackageEntry, dir: string): string {
    const cmd = e.runtime.kind === "uvx" ? e.runtime.command : "";
    return this.platform === "win32" ? join(dir, "venv", "Scripts", `${cmd}.exe`) : join(dir, "venv", "bin", cmd);
  }

  private installedDir(e: PackageEntry): string | undefined {
    if (!this.o.runtimesDir) return undefined;
    const r = e.runtime;
    const dir = join(this.o.runtimesDir, "mcp", e.id, r.version);
    try {
      const m = JSON.parse(readFileSync(join(dir, ".t3lab-installed.json"), "utf8")) as { version?: string; lockSha256?: string };
      const lockSha = r.kind === "uvx" ? r.requirements.sha256 : r.lock.sha256;
      if (m.version !== r.version || m.lockSha256 !== lockSha) return undefined;
    } catch {
      return undefined;
    }
    return this.verifyInstalled(e, dir) ? undefined : dir;
  }

  /** The stdio config of an installed package entry, in the project folder for project scope. */
  private packageConfig(e: PackageEntry, projectId: string | undefined): { cfg?: McpServerConfig; missing: string; cwd?: string } {
    const dir = this.installedDir(e);
    if (!dir) return { missing: `${e.name} is not installed. Press Install first.` };
    let cwd: string | undefined;
    if (e.scope === "project") {
      if (!projectId) return { missing: `${e.name} runs in a project folder. Choose a project.` };
      const folder = this.o.projectFolder?.(projectId);
      if (!folder) return { missing: "The project has no folder. Set one in the project settings." };
      cwd = folder;
    }
    const args = e.args.map((a) => (cwd ? a.split("{project}").join(cwd) : a));
    const r = e.runtime;
    const base = { id: e.id, label: e.name, env: { ...e.env }, ...(cwd ? { cwd } : {}), ...(e.network === "internet" ? { openWorldAsks: true } : {}) };
    if (r.kind === "uvx") return { cfg: { ...base, command: this.uvxExe(e, dir), args }, missing: "", ...(cwd ? { cwd } : {}) };
    const bin = join(dir, "node_modules", ...r.package.split("/"), ...r.bin.split("/"));
    return { cfg: { ...base, command: this.o.node ?? process.execPath, args: [bin, ...args] }, missing: "", ...(cwd ? { cwd } : {}) };
  }

  private resolve(e: BridgeEntry, bridgePath?: string): Resolved {
    const appData = this.env.APPDATA;
    const bridge = bridgePath ?? (appData ? join(appData, ...e.bridge) : undefined);
    let python: Resolved["python"];
    for (const p of e.python) {
      if ("appData" in p || "localAppData" in p) {
        const [base, parts] = "appData" in p ? [appData, p.appData] : [this.env.LOCALAPPDATA, p.localAppData];
        const file = base ? join(base, ...parts) : undefined;
        if (file && isFile(file)) python = { command: file, args: [] };
      } else if ("newestOf" in p) {
        const file = appData ? newestVersioned(join(appData, ...p.newestOf), p.file) : undefined;
        if (file) python = { command: file, args: [] };
      } else {
        const found = findOnPath(p.program, this.env, this.platform);
        if (found) python = { command: found, args: p.args ?? [] };
      }
      if (python) break;
    }
    return { ...(bridge ? { bridge } : {}), bridgeFound: !!bridge && isFile(bridge), ...(python ? { python } : {}) };
  }

  private config(e: BridgeEntry, r: Resolved): McpServerConfig | undefined {
    if (!r.bridgeFound || !r.python) return undefined;
    return { id: e.id, label: e.name, command: r.python.command, args: [...r.python.args, ...e.args.map((a) => (a === "{bridge}" ? r.bridge! : a))] };
  }

  private missing(e: BridgeEntry, r: Resolved): string {
    if (!r.bridgeFound && e.planned) return `Not released yet: ${e.repoUrl.replace("https://github.com/", "")} has no release, so there is nothing to install. A development build of its bridge can be chosen by hand.`;
    if (!r.bridgeFound) return r.bridge ? `Bridge not found at ${r.bridge}. Run the ${e.name} installer first.` : "APPDATA is not set, so the bridge cannot be found";
    return "Bridge found, but no Python 3.8 or newer was found. Run the installer again.";
  }

  private running(e: CatalogEntry, notAdded: string): Pick<McpCatalogItem, "state" | "detail"> {
    const info = this.o.tools.serverInfo().find((s) => s.id === e.id);
    return !info ? { state: "error", detail: notAdded }
      : info.status === "ready" ? { state: "connected" }
      : info.status === "starting" ? { state: "connected", detail: "Starting" }
      : { state: "error", detail: info.detail ?? "Stopped" };
  }

  private item(e: CatalogEntry): McpCatalogItem {
    const tools = this.o.tools.list().filter((t) => t.server === e.id);
    const common = {
      id: e.id, name: e.name, publisher: e.publisher, description: e.description, needs: e.needs, repoUrl: e.repoUrl,
      runtime: e.runtime.kind, trust: e.trust, network: e.network, source: this.signedIds.has(e.id) ? ("signed" as const) : ("built-in" as const),
      ...(e.license ? { license: e.license } : {}),
      toolCount: tools.length, readTools: tools.filter((t) => t.risk === "read").length,
    };
    if (isPackageEntry(e)) return this.packageItem(e, common);
    if (isRemoteEntry(e)) return this.remoteItem(e, common);
    const base: McpCatalogItem = {
      ...common, installCommand: e.install.command, ...(e.install.note ? { installNote: e.install.note } : {}),
      ...(e.planned ? { planned: true } : {}), ...(e.hostPart ? { hostPart: e.hostPart } : {}), state: "ready",
    };
    if (!this.supported(e)) return { ...base, state: "unsupported", detail: "Windows only" };
    if (this.inMcpJson(e.id)) return { ...base, ...this.running(e, "In mcp.json, but not running"), fromMcpJson: true };
    const saved = this.connected.get(e.id);
    const r = this.resolve(e, saved?.bridgePath);
    const found = { ...(r.bridge ? { bridgePath: r.bridge } : {}), ...(r.python ? { python: [r.python.command, ...r.python.args].join(" ") } : {}), ...(saved?.bridgePath ? { customBridge: true } : {}) };
    if (saved) return { ...base, ...found, ...this.running(e, "Saved as connected, but the bridge or Python was not found. Install again or disconnect.") };
    if (!r.bridgeFound || !r.python) return { ...base, ...found, state: "not-installed", detail: this.missing(e, r) };
    return { ...base, ...found };
  }

  private packageItem(e: PackageEntry, common: Omit<McpCatalogItem, "installCommand" | "state">): McpCatalogItem {
    const r = e.runtime;
    const plan = this.plan(e);
    const commands = "error" in plan ? [] : plan.steps.map((s) => showCommand(s.command, s.args));
    const base: McpCatalogItem = {
      ...common,
      installCommand: commands.join("\n"),
      installCommands: commands,
      package: {
        name: r.package, version: r.version,
        ...(r.kind === "npx" ? { integrity: r.integrity } : { wheelSha256: r.wheel.sha256 }),
        lockSha256: r.kind === "uvx" ? r.requirements.sha256 : r.lock.sha256,
        lockedPackages: lockedPackages(e),
      },
      verified: e.verified,
      projectScoped: e.scope === "project",
      installed: false,
      state: "ready",
    };
    if (!this.supported(e)) return { ...base, state: "unsupported", detail: "Not for this system" };
    const installed = !!this.installedDir(e);
    const saved = this.connected.get(e.id);
    const where = saved?.projectId ? { projectId: saved.projectId, ...(this.o.projectFolder?.(saved.projectId) ? { cwd: this.o.projectFolder(saved.projectId)! } : {}) } : {};
    const withInstall = { ...base, installed, ...where };
    if (this.inMcpJson(e.id)) return { ...withInstall, ...this.running(e, "In mcp.json, but not running"), fromMcpJson: true };
    if (saved) return { ...withInstall, ...this.running(e, installed ? "Saved as connected, but not running. Connect again." : "Saved as connected, but not installed. Install again or disconnect.") };
    if ("error" in plan) return { ...withInstall, state: "not-installed", detail: plan.error };
    if (!installed) return { ...withInstall, state: "not-installed", detail: `Not installed. Install downloads ${r.package} ${r.version} and ${lockedPackages(e) - 1} pinned dependencies${e.network === "internet" ? "; the server itself also uses the internet" : ""}.` };
    return withInstall;
  }

  private remoteItem(e: RemoteEntry, common: Omit<McpCatalogItem, "installCommand" | "state">): McpCatalogItem {
    const base: McpCatalogItem = { ...common, installCommand: "", url: e.runtime.url, verified: e.verified, state: "ready" };
    if (!this.supported(e)) return { ...base, state: "unsupported", detail: "Not for this system" };
    if (this.inMcpJson(e.id)) return { ...base, ...this.running(e, "In mcp.json, but not running"), fromMcpJson: true };
    // While its first sign-in waits in the browser, it is saved but not yet in the tool host.
    if (!this.connected.has(e.id) || (this.busy.has(e.id) && !this.o.tools.has(e.id))) return base;
    return { ...base, ...this.running(e, "Saved as connected, but not running. Connect again.") };
  }

  private save(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    const connected = [...this.connected].map(([id, c]) => ({ id, ...c }));
    writeFileSync(tmp, `${JSON.stringify({ connected }, null, 2)}\n`);
    renameSync(tmp, this.o.file);
  }
}

function lastLines(s: string): string {
  const lines = s.trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(-3).join(" ").slice(0, 400) || "no output";
}
