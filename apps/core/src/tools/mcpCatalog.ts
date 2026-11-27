import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import type { McpCatalogItem } from "@t3lab/protocol";
import { z } from "zod";
import { T3LAB_CATALOG, type CatalogEntry } from "./catalogEntries.js";
import type { ToolHost } from "./host.js";
import { McpStdioServer, type McpServerConfig } from "./mcp.js";

const FileSchema = z.object({ connected: z.array(z.object({ id: z.string(), bridgePath: z.string().optional() })).default([]) });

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

interface Resolved {
  bridge?: string;
  bridgeFound: boolean;
  python?: { command: string; args: string[] };
}

export interface McpCatalogOptions {
  tools: ToolHost;
  /** mcp-catalog.json in the data folder; null keeps choices in memory (tests). */
  file: string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  entries?: CatalogEntry[];
  /** Server ids in mcp.json: an entry with the same id is already connected by hand. */
  mcpJsonIds?: () => string[];
}

/**
 * Connects catalogue servers (6.4) without an app restart. Detection is passive: it looks for
 * the bridge file and a Python program and runs nothing until the user presses Connect.
 */
export class McpCatalog {
  private readonly connected = new Map<string, { bridgePath?: string }>();
  private readonly busy = new Set<string>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly entries: CatalogEntry[];
  loadError: string | undefined;

  constructor(private readonly o: McpCatalogOptions) {
    this.env = o.env ?? process.env;
    this.platform = o.platform ?? catalogPlatform(this.env);
    this.entries = o.entries ?? T3LAB_CATALOG;
  }

  get file(): string | null {
    return this.o.file;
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
      for (const c of FileSchema.parse(JSON.parse(raw)).connected) this.connected.set(c.id, c.bridgePath ? { bridgePath: c.bridgePath } : {});
    } catch (err) {
      this.loadError = `${this.o.file}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Adds the saved servers to the tool host before ToolHost.startAll. */
  addSaved(): void {
    for (const [id, saved] of this.connected) {
      const e = this.entry(id);
      if (!e || !this.supported(e) || this.inMcpJson(id) || this.o.tools.has(id)) continue;
      const cfg = this.config(e, this.resolve(e, saved.bridgePath));
      if (cfg) this.o.tools.add(new McpStdioServer(cfg));
    }
  }

  list(): McpCatalogItem[] {
    return this.entries.map((e) => this.item(e));
  }

  /** Servers to hand to external agents in session/new (mcp.json servers are passed separately). */
  agentServers(): McpServerConfig[] {
    const out: McpServerConfig[] = [];
    for (const [id, saved] of this.connected) {
      const e = this.entry(id);
      if (!e || !this.supported(e) || this.inMcpJson(id)) continue;
      const cfg = this.config(e, this.resolve(e, saved.bridgePath));
      if (cfg) out.push(cfg);
    }
    return out;
  }

  async connect(id: string, bridgePath?: string): Promise<McpCatalogItem> {
    const e = this.entry(id);
    if (!e) throw new CatalogError("not_found", `Not in the catalogue: ${id}`);
    if (!this.supported(e)) throw new CatalogError("bad_request", `${e.name} runs on Windows only`);
    if (this.inMcpJson(id)) throw new CatalogError("bad_request", `mcp.json already has a server named ${id}`);
    if (bridgePath !== undefined && (!isAbsolute(bridgePath) || !isFile(bridgePath))) throw new CatalogError("bad_request", `No bridge file at ${bridgePath}`);
    if (this.busy.has(id)) throw new CatalogError("bad_request", `${e.name} is already connecting`);
    const custom = bridgePath ?? this.connected.get(id)?.bridgePath;
    const r = this.resolve(e, custom);
    const cfg = this.config(e, r);
    if (!cfg) throw new CatalogError("bad_request", this.missing(e, r));
    this.busy.add(id);
    try {
      await this.o.tools.remove(id);
      const server = new McpStdioServer(cfg);
      await server.start();
      const info = server.info();
      if (info.status !== "ready") {
        await server.stop();
        return { ...this.item(e), state: "error", detail: `Did not start: ${info.detail ?? info.status}` };
      }
      this.o.tools.add(server);
      this.connected.set(id, custom ? { bridgePath: custom } : {});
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
    return this.item(e);
  }

  private entry(id: string): CatalogEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  private supported(e: CatalogEntry): boolean {
    return e.platforms.includes(this.platform);
  }

  private inMcpJson(id: string): boolean {
    return this.o.mcpJsonIds?.().includes(id) ?? false;
  }

  private resolve(e: CatalogEntry, bridgePath?: string): Resolved {
    const appData = this.env.APPDATA;
    const bridge = bridgePath ?? (appData ? join(appData, ...e.bridge) : undefined);
    let python: Resolved["python"];
    for (const p of e.python) {
      if ("appData" in p) {
        const file = appData ? join(appData, ...p.appData) : undefined;
        if (file && isFile(file)) python = { command: file, args: [] };
      } else {
        const found = findOnPath(p.program, this.env, this.platform);
        if (found) python = { command: found, args: p.args ?? [] };
      }
      if (python) break;
    }
    return { ...(bridge ? { bridge } : {}), bridgeFound: !!bridge && isFile(bridge), ...(python ? { python } : {}) };
  }

  private config(e: CatalogEntry, r: Resolved): McpServerConfig | undefined {
    if (!r.bridgeFound || !r.python) return undefined;
    return { id: e.id, label: e.name, command: r.python.command, args: [...r.python.args, ...e.args.map((a) => (a === "{bridge}" ? r.bridge! : a))] };
  }

  private missing(e: CatalogEntry, r: Resolved): string {
    if (!r.bridgeFound) return r.bridge ? `Bridge not found at ${r.bridge}. Run the ${e.name} installer first.` : "APPDATA is not set, so the bridge cannot be found";
    return "Bridge found, but no Python 3.8 or newer was found. Run the installer again.";
  }

  private item(e: CatalogEntry): McpCatalogItem {
    const tools = this.o.tools.list().filter((t) => t.server === e.id);
    const base: McpCatalogItem = {
      id: e.id, name: e.name, publisher: e.publisher, description: e.description, needs: e.needs, repoUrl: e.repoUrl,
      installCommand: e.install.command, ...(e.install.note ? { installNote: e.install.note } : {}),
      state: "ready", toolCount: tools.length, readTools: tools.filter((t) => t.risk === "read").length,
    };
    if (!this.supported(e)) return { ...base, state: "unsupported", detail: "Windows only" };
    const info = this.o.tools.serverInfo().find((s) => s.id === e.id);
    const running = (notAdded: string): Pick<McpCatalogItem, "state" | "detail"> =>
      !info ? { state: "error", detail: notAdded }
      : info.status === "ready" ? { state: "connected" }
      : info.status === "starting" ? { state: "connected", detail: "Starting" }
      : { state: "error", detail: info.detail ?? "Stopped" };
    if (this.inMcpJson(e.id)) return { ...base, ...running("In mcp.json, but not running"), fromMcpJson: true };
    const saved = this.connected.get(e.id);
    const r = this.resolve(e, saved?.bridgePath);
    const found = { ...(r.bridge ? { bridgePath: r.bridge } : {}), ...(r.python ? { python: [r.python.command, ...r.python.args].join(" ") } : {}), ...(saved?.bridgePath ? { customBridge: true } : {}) };
    if (saved) return { ...base, ...found, ...running("Saved as connected, but the bridge or Python was not found. Install again or disconnect.") };
    if (!r.bridgeFound || !r.python) return { ...base, ...found, state: "not-installed", detail: this.missing(e, r) };
    return { ...base, ...found };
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
