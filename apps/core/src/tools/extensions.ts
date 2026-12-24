/**
 * Extensions: MCP servers for Revit, AutoCAD and other tools that the user adds in the app
 * (Connections → MCP servers), kept in extensions.json in the data folder and started at once.
 * mcp.json stays the user's own hand-edited file and is never rewritten.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ExtensionBaseSchema, ExtensionInputSchema, toolOffered, type Extension, type ExtensionInput, type ExtensionTestResult } from "@t3lab/protocol";
import { z } from "zod";
import type { ToolHost } from "./host.js";
import { McpStdioServer, type McpServerConfig } from "./mcp.js";
import { McpOAuth } from "./mcpOAuth.js";
import { memorySink, type SecretSink } from "../aps/secretSink.js";

export class ExtensionError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const FileSchema = z.object({ extensions: z.array(ExtensionBaseSchema.extend({ addedAt: z.string() }).refine((e) => !!e.command !== !!e.url).refine((e) => !e.oauth || !!e.url)).default([]) });
type Saved = z.infer<typeof FileSchema>["extensions"][number];

export const EXTENSION_TEST_TIMEOUT_MS = 30_000;

export interface ExtensionStoreOptions {
  tools: ToolHost;
  /** extensions.json; null keeps them in memory (tests). */
  file: string | null;
  /** Ids already used by mcp.json or the catalogue: an extension may not take them. */
  reservedIds: () => string[];
  /** Tests make servers that need no real program. */
  makeServer?: (cfg: McpServerConfig) => McpStdioServer;
  /** Env and header values may hold keys: the Core's masker learns them (P2). */
  onSecret?: (value: string) => void;
  testTimeoutMs?: number;
  /** Where the OAuth state of `oauth` extensions is kept (the Shell's keychain); default memory only. */
  secrets?: SecretSink;
  /** Opens the system browser for a sign-in (tests replace it). */
  openUrl?: (url: string) => boolean;
  fetch?: typeof fetch;
  /** Called when a sign-in state changes, so the UI can reload the list. */
  onChange?: () => void;
}

export function toServerConfig(e: ExtensionInput, oauth?: McpOAuth): McpServerConfig {
  return {
    ...(oauth && e.url ? { oauth } : {}),
    id: e.id,
    label: e.label,
    command: e.command,
    ...(e.url ? { url: e.url } : {}),
    ...(Object.keys(e.headers).length ? { headers: e.headers } : {}),
    ...(e.args.length ? { args: e.args } : {}),
    ...(Object.keys(e.env).length ? { env: e.env } : {}),
    ...(e.cwd ? { cwd: e.cwd } : {}),
    ...(e.readTools.length ? { trustedReadTools: e.readTools } : {}),
    ...(e.includeTools?.length ? { includeTools: e.includeTools } : {}),
    ...(e.excludeTools?.length ? { excludeTools: e.excludeTools } : {}),
    ...(e.trust ? { trust: e.trust } : {}),
  };
}

export class ExtensionStore {
  private items: Saved[] = [];
  loadError: string | undefined;
  /** One sign-in per `oauth` extension, kept while its URL and typed client id stay the same. */
  private readonly auths = new Map<string, McpOAuth>();

  constructor(private readonly o: ExtensionStoreOptions) {}

  /** The sign-in of an `oauth` extension (made on first use; a new URL starts a new one). */
  private oauthOf(e: ExtensionInput): McpOAuth | undefined {
    if (!e.oauth || !e.url) return undefined;
    const had = this.auths.get(e.id);
    if (had && had.serverUrl === e.url && had.clientId === e.oauthClientId) return had;
    had?.cancel();
    const made = new McpOAuth({
      id: e.id, label: e.label, serverUrl: e.url, secrets: this.o.secrets ?? memorySink(),
      ...(e.oauthClientId ? { clientId: e.oauthClientId } : {}),
      ...(this.o.openUrl ? { openUrl: this.o.openUrl } : {}), ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
      ...(this.o.onChange ? { onChange: this.o.onChange } : {}),
    });
    this.auths.set(e.id, made);
    return made;
  }

  private configOf(e: ExtensionInput): McpServerConfig {
    return toServerConfig(e, this.oauthOf(e));
  }

  private server(id: string): McpStdioServer {
    const s = this.o.tools.get(id);
    if (!(s instanceof McpStdioServer)) throw new ExtensionError("bad_request", `${id} is not running. Turn it on first.`);
    return s;
  }

  /** Opens the browser at the server's sign-in page; resolves when signed in and connected again. */
  async signIn(id: string): Promise<Extension> {
    const e = this.items.find((x) => x.id === id);
    if (!e) throw new ExtensionError("not_found", `No extension ${id}`);
    if (!e.oauth) throw new ExtensionError("bad_request", `${e.label} does not use a sign-in.`);
    if (e.disabled) throw new ExtensionError("bad_request", `${e.label} is turned off. Turn it on first.`);
    try {
      await this.server(id).signIn();
    } catch (err) {
      if (err instanceof ExtensionError) throw err;
      throw new ExtensionError("bad_request", err instanceof Error ? err.message : String(err));
    }
    return this.list().find((x) => x.id === id)!;
  }

  /** Forgets the tokens; the server waits for a new sign-in. */
  async signOut(id: string): Promise<Extension> {
    const e = this.items.find((x) => x.id === id);
    if (!e) throw new ExtensionError("not_found", `No extension ${id}`);
    const s = this.o.tools.get(id);
    if (s instanceof McpStdioServer) await s.signOut();
    else this.oauthOf(e)?.signOut();
    return this.list().find((x) => x.id === id)!;
  }

  private learn(e: ExtensionInput): void {
    for (const v of [...Object.values(e.env), ...Object.values(e.headers)]) this.o.onSecret?.(v.replace(/^Bearer\s+/i, ""));
  }

  private make(cfg: McpServerConfig): McpStdioServer {
    return this.o.makeServer?.(cfg) ?? new McpStdioServer(cfg);
  }

  /** Reads extensions.json and adds their servers to the tool host (started with the others). */
  load(): void {
    if (!this.o.file) return;
    let raw: string;
    try {
      raw = readFileSync(this.o.file, "utf8");
    } catch {
      return;
    }
    try {
      this.items = FileSchema.parse(JSON.parse(raw)).extensions;
    } catch (err) {
      this.loadError = `${this.o.file}: ${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    const reserved = new Set(this.o.reservedIds());
    for (const e of this.items) this.learn(e);
    for (const e of this.items) if (!e.disabled && !reserved.has(e.id) && !this.o.tools.has(e.id)) this.o.tools.add(this.make(this.configOf(e)));
  }

  list(): Extension[] {
    const info = new Map(this.o.tools.serverInfo().map((s) => [s.id, s]));
    return this.items.map((e) => {
      const s = info.get(e.id);
      const a = e.oauth ? this.oauthOf(e) : undefined;
      return {
        ...e, status: s?.status ?? "stopped", ...(s?.detail ? { detail: s.detail } : {}), toolCount: s?.toolCount ?? 0,
        ...(a ? { signIn: a.state, ...(a.error ? { signInError: a.error } : {}) } : {}),
      };
    });
  }

  /** Configs for external agents (ACP session/new), like mcp.json servers. */
  agentServers(): McpServerConfig[] {
    // ACP session/new gets stdio servers; URL servers stay with the native agent for now.
    return this.items.filter((e) => !e.url && !e.disabled).map((e) => toServerConfig(e));
  }

  /** Starts the server once with a throw-away id, lists its tools, stops it. Saves nothing. */
  async test(input: ExtensionInput): Promise<ExtensionTestResult> {
    const e = ExtensionInputSchema.parse(input);
    this.learn(e);
    const t0 = Date.now();
    // The test has no sign-in of its own: an existing one is used, else the user signs in after adding it.
    const had = this.auths.get(e.id);
    if (e.oauth && !(had && had.serverUrl === e.url && had.state === "signed_in")) {
      return { ok: false, error: "This server needs a sign-in with your account. Add it, then press Sign in; its tools are listed after that.", tools: [], durationMs: 0 };
    }
    // The test lists every tool, so the user can pick which to offer; `offered` says what the filter keeps.
    const { includeTools: _i, excludeTools: _x, trust: _t, ...whole } = toServerConfig(e, e.oauth ? had : undefined);
    const server = this.make({ ...whole, id: `${e.id}-test` });
    const timeout = this.o.testTimeoutMs ?? EXTENSION_TEST_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      const started = await Promise.race([
        server.start().then(() => true),
        new Promise<false>((r) => { timer = setTimeout(() => r(false), timeout); }),
      ]);
      const info = server.info();
      if (!started) return { ok: false, error: `It did not answer within ${Math.round(timeout / 1000)} s. Check that the command starts an MCP server over stdio, or that the URL is an MCP server (and that Revit or AutoCAD is open if it needs it).`, tools: [], durationMs: Date.now() - t0 };
      if (info.status !== "ready") return { ok: false, error: info.detail ?? "It did not start.", tools: [], durationMs: Date.now() - t0 };
      const tools = server.listTools().map((t) => ({
        name: t.name, description: t.description.slice(0, 300), risk: e.trust === "untrusted" && t.risk === "read" ? "write" as const : t.risk,
        ...(toolOffered(t.name, e) ? {} : { offered: false }),
      }));
      return { ok: true, tools, durationMs: Date.now() - t0 };
    } finally {
      clearTimeout(timer);
      await server.stop().catch(() => {});
    }
  }

  /** Saves it (replacing one with the same id) and starts it now. */
  async save(input: ExtensionInput): Promise<Extension> {
    const e = ExtensionInputSchema.parse(input);
    this.learn(e);
    const existing = this.items.find((x) => x.id === e.id);
    if (!existing && (this.o.reservedIds().includes(e.id) || this.o.tools.has(e.id))) {
      throw new ExtensionError("bad_request", `"${e.id}" is already used by another tool server. Choose another id.`);
    }
    if (existing) await this.o.tools.remove(e.id);
    // An edit keeps a server that was turned off, off.
    const disabled = e.disabled ?? existing?.disabled;
    const saved: Saved = { ...e, addedAt: existing?.addedAt ?? new Date().toISOString() };
    // The form does not show the client id: an edit of the same server keeps it.
    if (saved.oauth && !saved.oauthClientId && existing?.oauthClientId && existing.url === saved.url) saved.oauthClientId = existing.oauthClientId;
    if (disabled) saved.disabled = true;
    else delete saved.disabled;
    this.items = existing ? this.items.map((x) => (x.id === e.id ? saved : x)) : [...this.items, saved];
    this.write();
    if (!disabled) {
      const server = this.make(this.configOf(saved));
      this.o.tools.add(server);
      await server.start();
    }
    return this.list().find((x) => x.id === e.id)!;
  }

  async remove(id: string): Promise<void> {
    if (!this.items.some((x) => x.id === id)) throw new ExtensionError("not_found", `No extension ${id}`);
    await this.o.tools.remove(id);
    this.items = this.items.filter((x) => x.id !== id);
    this.write();
    this.auths.get(id)?.forget();
    this.auths.delete(id);
  }

  /** Off: stopped and kept in the list (not offered to agents). On: started now. */
  async setEnabled(id: string, enabled: boolean): Promise<Extension> {
    const e = this.items.find((x) => x.id === id);
    if (!e) throw new ExtensionError("not_found", `No extension ${id}`);
    if (!enabled === !!e.disabled) return this.list().find((x) => x.id === id)!;
    const next: Saved = { ...e };
    if (enabled) delete next.disabled;
    else next.disabled = true;
    this.items = this.items.map((x) => (x.id === id ? next : x));
    this.write();
    await this.o.tools.remove(id);
    if (enabled) {
      const server = this.make(this.configOf(next));
      this.o.tools.add(server);
      await server.start();
    }
    return this.list().find((x) => x.id === id)!;
  }

  async restart(id: string): Promise<Extension> {
    const e = this.items.find((x) => x.id === id);
    if (!e) throw new ExtensionError("not_found", `No extension ${id}`);
    if (e.disabled) return this.setEnabled(id, true);
    await this.o.tools.remove(id);
    const server = this.make(this.configOf(e));
    this.o.tools.add(server);
    await server.start();
    return this.list().find((x) => x.id === id)!;
  }

  private write(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    // Env values can hold keys: the file is readable by this user only.
    writeFileSync(tmp, JSON.stringify({ extensions: this.items }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }
}
