/**
 * One-click "Connect" for other apps: writes the `t3lab` MCP server into the app's own MCP config
 * (Claude Desktop and Code, Codex, Antigravity, Gemini CLI, Cursor, VS Code, Cline, Windsurf,
 * Copilot CLI, OpenCode, Kiro, Amazon Q, LM Studio), so the user copies nothing. The entry
 * runs the CLI that ships with this app (`node t3lab.mjs mcp`) and names the app, so tasks it
 * gives the Harness agents show up in chats named after it.
 *
 * Only our own `t3lab` entry is added, changed or removed; everything else in the file is kept as
 * it was. A file that is not valid JSON is never overwritten. The person at the desktop does this
 * (USER_ONLY_METHODS); each app keeps its own sign-in and plan.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
}

type Format = "json" | "toml";

interface Target {
  /** The app's folder: when it is there, the app is (or was) on this PC. */
  appDir: string;
  file: string;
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
  const json = (appDir: string, file: string, key = "mcpServers", shape: Target["shape"] = plain): Target => ({ appDir, file, format: "json", key, shape });
  switch (id) {
    case "claude-desktop": {
      const dir = appData("Claude");
      return json(dir, join(dir, "claude_desktop_config.json"));
    }
    case "claude-code":
      // User scope: every project of this user sees it.
      return json(join(home, ".claude"), join(home, ".claude.json"));
    case "codex": {
      const dir = env.CODEX_HOME || join(home, ".codex");
      return { appDir: dir, file: join(dir, "config.toml"), format: "toml", key: "mcp_servers", shape: plain };
    }
    case "antigravity": {
      const dir = join(home, ".gemini", "antigravity");
      return json(dir, join(dir, "mcp_config.json"));
    }
    case "gemini-cli":
      return json(join(home, ".gemini", "settings.json"), join(home, ".gemini", "settings.json"));
    case "cursor":
      return json(join(home, ".cursor"), join(home, ".cursor", "mcp.json"));
    case "vscode": {
      const dir = join(appData("Code"), "User");
      return json(dir, join(dir, "mcp.json"), "servers", (e) => ({ type: "stdio", ...e }));
    }
    case "cline": {
      const dir = join(appData("Code"), "User", "globalStorage", "saoudrizwan.claude-dev");
      return json(dir, join(dir, "settings", "cline_mcp_settings.json"));
    }
    case "windsurf": {
      const dir = join(home, ".codeium", "windsurf");
      return json(dir, join(dir, "mcp_config.json"));
    }
    case "copilot-cli": {
      const dir = join(home, ".copilot");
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
      const dir = join(home, ".lmstudio");
      return json(dir, join(dir, "mcp.json"));
    }
  }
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
    let connected = false;
    let error: string | undefined;
    try {
      connected = hasEntry(t, readText(t.file));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    return { id, name: c.name, found: existsSync(t.appDir) || existsSync(t.file), connected, configPath: t.file, ...(error ? { error } : {}) };
  }

  connect(id: McpClientId): McpClientInfo {
    const c = MCP_CLIENTS.find((x) => x.id === id)!;
    const entry = this.o.entry(c.name);
    if (!entry) throw new McpClientError("This build has no t3lab command to connect apps to. Install T3Lab Harness, or set T3_CLI_DIR in development.");
    const t = targetFor(id, this.o);
    const text = readText(t.file);
    write(t.file, t.format === "json" ? setJson(text, t.file, t.shape(entry), t.key) : setToml(text, entry));
    return this.info(id);
  }

  disconnect(id: McpClientId): McpClientInfo {
    const t = targetFor(id, this.o);
    const text = readText(t.file);
    if (text !== undefined && hasEntry(t, text)) write(t.file, t.format === "json" ? removeJson(text, t.file, t.key) : removeToml(text));
    return this.info(id);
  }
}

function readText(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** Through a temporary file, so the app never reads half a file. */
function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.t3lab-${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function hasEntry(t: Target, text: string | undefined): boolean {
  if (text === undefined) return false;
  if (t.format === "toml") return TOML_HEADER.test(text);
  const servers = parseJson(text, t.file)[t.key];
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
