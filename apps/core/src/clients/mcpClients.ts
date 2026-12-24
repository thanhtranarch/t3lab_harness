/**
 * One-click "Connect" for other apps: writes the `t3lab` MCP server into the app's own MCP config
 * (Claude Desktop and Code, Codex, Antigravity, Gemini CLI, Cursor, VS Code, Cline, Windsurf,
 * Copilot CLI, OpenCode, Kiro, Amazon Q, LM Studio), so the user copies nothing. The entry
 * runs the CLI that ships with this app (`node t3lab.mjs mcp`) and names the app, so tasks it
 * gives the Harness agents show up in chats named after it.
 *
 * Only our own `t3lab` entry is added, changed or removed; everything else in the file is kept as
 * it was. A file that is not valid JSON is never overwritten, and the file as it was is kept next to it
 * (`<file>.t3lab.bak`). The config locations are the same as in the T3Lab MCP add-ins' register_mcp.py
 * (roadmap/ag-one-mcp-repo.md). The person at the desktop does this
 * (USER_ONLY_METHODS); each app keeps its own sign-in and plan.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { MCP_CLIENTS, type McpClientId, type McpClientInfo } from "@t3lab/protocol";

export const SERVER_NAME = "t3lab";

export interface McpEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface McpClientsOptions {
  home: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** The command that starts `t3lab mcp`; undefined when this build has no CLI. */
  entry: (client: string) => McpEntry | undefined;
  /** Is the app itself on this PC? Default: appInstalled (its program, not just a config folder). Tests replace it. */
  installed?: (id: McpClientId) => boolean;
}

/**
 * Where each app's program is, so "Connect" is offered only for apps that are really installed. A
 * config folder alone does not count: other apps create them (Antigravity makes ~/.gemini, which
 * Gemini CLI also uses) and they stay after an uninstall.
 * - commands: on PATH (Windows: with a PATHEXT extension);
 * - win: files under %LOCALAPPDATA% ("L:"), %ProgramFiles% ("P:") or the home folder ("H:");
 * - msix: Microsoft Store / MSIX package names (a folder <name>_<publisher id> in %LOCALAPPDATA%\Packages);
 * - mac: app bundles in /Applications or ~/Applications;
 * - files: other files that only the app's installer makes (any OS, "H:" = home).
 */
interface Install {
  commands?: string[];
  win?: string[];
  msix?: string[];
  mac?: string[];
  files?: string[];
  /** A VS Code extension (id prefix in ~/.vscode/extensions). */
  vscodeExtension?: string;
}

export const INSTALLS: Record<McpClientId, Install> = {
  "claude-desktop": { commands: ["claude-desktop"], win: ["L:AnthropicClaude\\claude.exe", "L:Programs\\Claude\\Claude.exe"], msix: ["Claude"], mac: ["Claude.app"] },
  "claude-code": { commands: ["claude"], files: ["H:.claude/local/claude", "H:.local/bin/claude.exe"] },
  codex: { commands: ["codex"], msix: ["OpenAI.Codex"], mac: ["Codex.app"] },
  antigravity: { commands: ["antigravity"], win: ["L:Programs\\Antigravity\\Antigravity.exe"], mac: ["Antigravity.app"] },
  "gemini-cli": { commands: ["gemini"] },
  cursor: { commands: ["cursor"], win: ["L:Programs\\cursor\\Cursor.exe", "P:Cursor\\Cursor.exe"], mac: ["Cursor.app"] },
  vscode: { commands: ["code", "code-insiders"], win: ["L:Programs\\Microsoft VS Code\\Code.exe", "P:Microsoft VS Code\\Code.exe", "L:Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe", "P:Microsoft VS Code Insiders\\Code - Insiders.exe"], mac: ["Visual Studio Code.app", "Visual Studio Code - Insiders.app"] },
  cline: { vscodeExtension: "saoudrizwan.claude-dev-" },
  windsurf: { commands: ["windsurf"], win: ["L:Programs\\Windsurf\\Windsurf.exe"], mac: ["Windsurf.app"] },
  "copilot-cli": { commands: ["copilot"] },
  opencode: { commands: ["opencode"] },
  kiro: { commands: ["kiro"], win: ["L:Programs\\Kiro\\Kiro.exe"], mac: ["Kiro.app"] },
  "amazon-q": { commands: ["q", "qchat"], mac: ["Amazon Q.app"] },
  "lm-studio": { commands: ["lms"], win: ["L:Programs\\LM Studio\\LM Studio.exe", "L:Programs\\lm-studio\\LM Studio.exe"], mac: ["LM Studio.app"], files: ["H:.lmstudio/bin/lms", "H:.lmstudio/bin/lms.exe"] },
};

const listDir = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * The file names in every PATH folder, one directory read per folder. Checking 14 apps with one
 * stat per folder and PATHEXT extension took seconds on a PC with a long PATH.
 */
export function pathIndex(env: NodeJS.ProcessEnv): Set<string> {
  const names = new Set<string>();
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) if (dir && !STAND_IN_DIRS.test(dir)) for (const f of listDir(dir)) names.add(f.toLowerCase());
  return names;
}

/** PATH folders whose programs only stand in for an app: VS Code's bin\copilot-shim has a `copilot` that says the Copilot CLI is not installed. */
const STAND_IN_DIRS = /[\\/]copilot-shim[\\/]?$/i;

/** A command on PATH, by name (Windows: with a PATHEXT extension; an extensionless shim does not count). */
function onPath(command: string, names: Set<string>, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  const exts = platform !== "win32" ? [""] : (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  return exts.some((e) => names.has(`${command}${e}`.toLowerCase()));
}

/** True when the app's program is on this PC (INSTALLS). `index`: a PATH index shared by several checks. */
export function appInstalled(id: McpClientId, o: Pick<McpClientsOptions, "home" | "env" | "platform">, index?: Set<string>): boolean {
  const { home, env, platform } = o;
  const i = INSTALLS[id];
  if (i.commands?.length) {
    const names = index ?? pathIndex(env);
    if (i.commands.some((c) => onPath(c, names, env, platform))) return true;
  }
  const at = (p: string) => {
    const [root, rest] = [p.slice(0, 2), p.slice(2)];
    const base = root === "L:" ? env.LOCALAPPDATA ?? join(home, "AppData", "Local") : root === "P:" ? env.ProgramFiles ?? "C:\\Program Files" : home;
    // Split on both separators: path.join on a non-Windows host keeps "\" inside a file name.
    return join(base, ...rest.split(/[\\/]/));
  };
  if (i.files?.some((f) => existsSync(at(f)))) return true;
  if (platform === "win32") {
    if (i.win?.some((f) => existsSync(at(f)))) return true;
    if (i.msix?.length) {
      const pkgs = listDir(join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Packages"));
      if (i.msix.some((m) => pkgs.some((p) => p.startsWith(`${m}_`)))) return true;
    }
  }
  if (platform === "darwin" && i.mac?.some((a) => existsSync(join("/Applications", a)) || existsSync(join(home, "Applications", a)))) return true;
  if (i.vscodeExtension && appInstalled("vscode", o, index)) {
    return listDir(join(home, ".vscode", "extensions")).some((d) => d.startsWith(i.vscodeExtension!));
  }
  return false;
}

type Format = "json" | "toml";

interface Target {
  /** The app's folder: when it is there, the app is (or was) on this PC. */
  appDir: string;
  /** The config file (the first of `files`). */
  file: string;
  /** Every config file the app may read: more than one when two editions keep their own copy. */
  files: string[];
  format: Format;
  /** JSON: the object that holds the servers ("mcpServers" for most apps). */
  key: string;
  /** JSON: the server entry in the app's own shape. */
  shape: (e: McpEntry) => unknown;
}

const plain = (e: McpEntry) => e;

export function targetFor(id: McpClientId, o: Pick<McpClientsOptions, "home" | "env" | "platform">): Target {
  const { home, env, platform } = o;
  /** An app's settings folder: %APPDATA% on Windows, Application Support on macOS, ~/.config on Linux. */
  const appData = (name: string) => platform === "win32" ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), name)
    : platform === "darwin" ? join(home, "Library", "Application Support", name)
    : join(env.XDG_CONFIG_HOME ?? join(home, ".config"), name);
  const json = (appDir: string, file: string, key = "mcpServers", shape: Target["shape"] = plain): Target => ({ appDir, file, files: [file], format: "json", key, shape });
  /** One entry per edition whose folder is there (`root`); the first one when none is there yet. */
  const editions = (all: { root: string; file: string }[], key?: string, shape?: Target["shape"]): Target => {
    const there = all.filter((e) => existsSync(e.root));
    const use = there.length ? there : all.slice(0, 1);
    return { ...json(use[0]!.root, use[0]!.file, key, shape), files: use.map((e) => e.file) };
  };
  switch (id) {
    case "claude-desktop": {
      const dirs = [appData("Claude")];
      if (platform === "win32") {
        // The Microsoft Store (MSIX) build reads its own private copy of %APPDATA%, not the shared one.
        const packages = join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Packages");
        for (const p of listDir(packages)) if (/^(claude_|anthropic)/i.test(p)) dirs.push(join(packages, p, "LocalCache", "Roaming", "Claude"));
      }
      return editions(dirs.map((root) => ({ root, file: join(root, "claude_desktop_config.json") })));
    }
    case "claude-code":
      // User scope: every project of this user sees it.
      return json(join(home, ".claude"), join(home, ".claude.json"));
    case "codex": {
      const dir = env.CODEX_HOME || join(home, ".codex");
      return { appDir: dir, file: join(dir, "config.toml"), files: [join(dir, "config.toml")], format: "toml", key: "mcp_servers", shape: plain };
    }
    case "antigravity": {
      // Its own folder first, then those of other builds: an existing config wins, then an existing folder.
      const dirs = [join(home, ".gemini", "antigravity"), join(home, ".gemini", "antigravity-ide"), join(home, ".antigravity")];
      const dir = dirs.find((d) => existsSync(join(d, "mcp_config.json"))) ?? dirs.find((d) => existsSync(d)) ?? dirs[0]!;
      return json(dir, join(dir, "mcp_config.json"));
    }
    case "gemini-cli":
      return json(join(home, ".gemini", "settings.json"), join(home, ".gemini", "settings.json"));
    case "cursor":
      return json(join(home, ".cursor"), join(home, ".cursor", "mcp.json"));
    case "vscode":
      return editions(["Code", "Code - Insiders"].map((n) => join(appData(n), "User")).map((root) => ({ root, file: join(root, "mcp.json") })), "servers", (e) => ({ type: "stdio", ...e }));
    case "cline": {
      const dir = join(appData("Code"), "User", "globalStorage", "saoudrizwan.claude-dev");
      return json(dir, join(dir, "settings", "cline_mcp_settings.json"));
    }
    case "windsurf": {
      const dir = join(home, ".codeium", "windsurf");
      return json(dir, join(dir, "mcp_config.json"));
    }
    case "copilot-cli": {
      const dir = env.COPILOT_HOME || join(home, ".copilot");
      return json(dir, join(dir, "mcp-config.json"), "mcpServers", (e) => ({ type: "local", ...e, tools: ["*"] }));
    }
    case "opencode": {
      const dir = join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "opencode");
      return json(dir, join(dir, "opencode.json"), "mcp", (e) => ({ type: "local", command: [e.command, ...e.args], environment: e.env, enabled: true }));
    }
    case "kiro":
      return json(join(home, ".kiro"), join(home, ".kiro", "settings", "mcp.json"));
    case "amazon-q": {
      const dir = join(home, ".aws", "amazonq");
      return json(dir, join(dir, "mcp.json"));
    }
    case "lm-studio": {
      const dir = lmStudioHome(home);
      return json(dir, join(dir, "mcp.json"));
    }
  }
}

/**
 * LM Studio's home folder: ~/.lmstudio, unless the user moved it; LM Studio then writes the
 * folder's path into ~/.lmstudio-home-pointer (one line).
 */
export function lmStudioHome(home: string): string {
  try {
    const p = readFileSync(join(home, ".lmstudio-home-pointer"), "utf8").trim();
    if (p && isAbsolute(p)) return p;
  } catch {
    // No pointer: the default folder.
  }
  return join(home, ".lmstudio");
}

export class McpClientError extends Error {}

export class McpClients {
  constructor(private readonly o: McpClientsOptions) {}

  list(): McpClientInfo[] {
    return MCP_CLIENTS.map((c) => this.info(c.id));
  }

  info(id: McpClientId): McpClientInfo {
    const c = MCP_CLIENTS.find((x) => x.id === id)!;
    const t = targetFor(id, this.o);
    /** In every file the app may read (connected), or in at least one (something to remove). */
    let entry = false;
    let some = false;
    let error: string | undefined;
    try {
      const has = t.files.map((f) => hasEntry(t, f, readText(f)));
      entry = has.every(Boolean);
      some = has.some(Boolean);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    const found = this.isInstalled(id);
    // Connected only when the app is here too; an entry left by an app that was removed is a leftover.
    return { id, name: c.name, found, connected: found && entry, ...(some && !found ? { leftover: true } : {}), configPath: t.file, ...(error ? { error } : {}) };
  }

  /** Which apps are installed, kept for a minute: Connections asks again on every visit. */
  private readonly installedCache = new Map<McpClientId, { at: number; value: boolean }>();
  private isInstalled(id: McpClientId, fresh = false): boolean {
    if (this.o.installed) return this.o.installed(id);
    const hit = this.installedCache.get(id);
    if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.value;
    // One PATH index for the checks of one listing (a few seconds), not one per app.
    if (!this.index || Date.now() - this.index.at > 5_000) this.index = { at: Date.now(), names: pathIndex(this.o.env) };
    const value = appInstalled(id, this.o, this.index.names);
    this.installedCache.set(id, { at: Date.now(), value });
    return value;
  }
  private index?: { at: number; names: Set<string> };

  connect(id: McpClientId): McpClientInfo {
    const c = MCP_CLIENTS.find((x) => x.id === id)!;
    const entry = this.o.entry(c.name);
    if (!entry) throw new McpClientError("This build has no t3lab command to connect apps to. Install T3Lab Harness, or set T3_CLI_DIR in development.");
    if (!this.isInstalled(id, true)) throw new McpClientError(`${c.name} is not installed on this PC. Install it first, then press Connect.`);
    const t = targetFor(id, this.o);
    // Every file is read and changed in memory first: one that is not valid JSON stops all of them.
    const next = t.files.map((file) => {
      const text = readText(file);
      return { file, text: t.format === "json" ? setJson(text, file, t.shape(entry), t.key) : setToml(text, entry) };
    });
    for (const n of next) write(n.file, n.text);
    return this.info(id);
  }

  disconnect(id: McpClientId): McpClientInfo {
    const t = targetFor(id, this.o);
    const next = t.files.flatMap((file) => {
      const text = readText(file);
      if (text === undefined || !hasEntry(t, file, text)) return [];
      return [{ file, text: t.format === "json" ? removeJson(text, file, t.key) : removeToml(text) }];
    });
    for (const n of next) write(n.file, n.text);
    return this.info(id);
  }
}

function readText(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/**
 * Through a temporary file, so the app never reads half a file. The file as it was stays in
 * `<file>.t3lab.bak`. A link (dotfiles) stays a link, and the file keeps its access rights: these
 * files can hold the app's own keys.
 */
function write(path: string, text: string): void {
  const exists = existsSync(path);
  const file = exists ? realpathSync(path) : path;
  if (exists && readFileSync(file, "utf8") === text) return;
  mkdirSync(dirname(file), { recursive: true });
  const mode = exists ? statSync(file).mode & 0o777 : undefined;
  if (exists) copyFileSync(file, `${file}.t3lab.bak`);
  const tmp = `${file}.t3lab-${process.pid}.tmp`;
  writeFileSync(tmp, text, mode === undefined ? {} : { mode });
  renameSync(tmp, file);
}

function hasEntry(t: Target, file: string, text: string | undefined): boolean {
  if (text === undefined) return false;
  if (t.format === "toml") return TOML_HEADER.test(text);
  const servers = parseJson(text, file)[t.key];
  return !!servers && typeof servers === "object" && SERVER_NAME in servers;
}

function parseJson(text: string, file: string): Record<string, unknown> {
  if (!text.trim()) return {};
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new McpClientError(`${file} is not valid JSON, so it was left as it is. Fix it or remove it, then connect again.`);
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new McpClientError(`${file} does not hold a JSON object, so it was left as it is.`);
  return v as Record<string, unknown>;
}

export function setJson(text: string | undefined, file: string, entry: unknown, key = "mcpServers"): string {
  const doc = parseJson(text ?? "", file);
  const cur = doc[key];
  const servers = cur && typeof cur === "object" && !Array.isArray(cur) ? (cur as Record<string, unknown>) : {};
  doc[key] = { ...servers, [SERVER_NAME]: entry };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function removeJson(text: string, file: string, key = "mcpServers"): string {
  const doc = parseJson(text, file);
  const servers = { ...(doc[key] as Record<string, unknown>) };
  delete servers[SERVER_NAME];
  doc[key] = servers;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** `[mcp_servers.t3lab]` and its sub-tables (`[mcp_servers.t3lab.env]`). */
const TOML_HEADER = /^\s*\[\s*mcp_servers\.(?:t3lab|"t3lab")(?:\.[^\]]*)?\s*\]\s*$/m;

/** The TOML without our table and its sub-tables; the other tables and comments stay. */
export function removeToml(text: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) skipping = TOML_HEADER.test(line);
    if (!skipping) out.push(line);
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** TOML basic strings take JSON's escapes for paths and names. */
const tomlString = (s: string) => JSON.stringify(s);

export function setToml(text: string | undefined, entry: McpEntry): string {
  const rest = text ? removeToml(text).trimEnd() : "";
  const env = Object.entries(entry.env).map(([k, v]) => `${k} = ${tomlString(v)}`).join(", ");
  const table = [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(", ")}]`,
    ...(env ? [`env = { ${env} }`] : []),
  ].join("\n");
  return `${rest ? `${rest}\n\n` : ""}${table}\n`;
}
