/**
 * Builder tools (docs/architecture.md 11 screen 15): HTTP and script tools the user makes in the
 * Builder. Definitions are kept in user-tools.json in the data folder; keys never are. A key comes
 * from the OS keychain (the desktop Shell passes each `T3_TOOL_KEY_<TOOL>__<NAME>` it finds at
 * start) or is held in memory for this run of the Core after the user types it. The Core's
 * SecretMasker learns every key, so it never reaches an event, an export or the phone view.
 *
 * One built-in tool server ("user") serves the enabled tools to the native agent, the t3lab CLI and
 * MCP like any other tool; the Permission Engine applies (HTTP tools are `network` and ask, script
 * tools are `execute` and ask every time).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  USER_TOOL_LIMITS,
  USER_TOOL_SERVER,
  UserToolInputSchema,
  checkToolInput,
  userToolKeyRef,
  type ToolServerInfo,
  type UserTool,
  type UserToolDef,
  type UserToolInput,
  type UserToolTestResult,
} from "@t3lab/protocol";
import { z } from "zod";
import type { SecretSource } from "../providers/registry.js";
import type { ToolHost } from "./host.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";
import { runHttpTool, runScriptTool, type HostLookup } from "./userToolRun.js";

export class UserToolError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const SavedSchema = z.object({ def: z.unknown(), createdAt: z.string(), updatedAt: z.string() });
const FileSchema = z.object({ tools: z.array(SavedSchema).default([]) });

interface Saved {
  def: UserToolDef;
  createdAt: string;
  updatedAt: string;
}

export interface UserToolStoreOptions {
  /** user-tools.json; null keeps them in memory (tests). */
  file: string | null;
  /** Keys from the environment (the Shell passes keychain entries); wrapped by the masker. */
  secrets: SecretSource;
  /** Every key value is learned by the Core's masker. */
  onSecret?: (value: string) => void;
  /** Masks a test result before it goes to the UI. */
  mask?: <T>(value: T) => T;
  /** Ports of the Core's own listeners (API, Hub, LAN). */
  blockedPorts: () => number[];
  uv?: string | undefined;
  /** The bundled Node for Node scripts; default the Core's own. */
  node?: string;
  /** <data>/runtimes, where uv keeps its Python. */
  runtimesDir?: string | undefined;
  /** A project's folder, for a test run with a project picked. */
  projectFolder?: (projectId: string) => string | null;
  /** Host name → addresses (tests); default the system resolver. */
  lookup?: HostLookup;
  env?: NodeJS.ProcessEnv;
  /** Heap cap of Node scripts in MB (tests). */
  nodeHeapMb?: number;
}

export class UserToolStore {
  private items: Saved[] = [];
  /** Keys typed in the UI for this run of the Core, by keychain name. Never written anywhere. */
  private readonly sessionKeys = new Map<string, string>();
  /**
   * Keys the user forgot (or whose tool was removed) in this run of the Core. The keychain value
   * the Shell passed at start stays in the environment source, so it must not come back from there;
   * typing a new key clears the entry.
   */
  private readonly forgotten = new Set<string>();
  loadError: string | undefined;
  /** The tool server; it lists the enabled tools at each call, so changes show at once. */
  readonly server: UserToolServer;

  constructor(private readonly o: UserToolStoreOptions) {
    this.server = new UserToolServer(this);
  }

  /** Adds the tool server to the host. */
  attach(tools: ToolHost): void {
    if (!tools.has(USER_TOOL_SERVER)) tools.add(this.server);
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
      const parsed = FileSchema.parse(JSON.parse(raw));
      const bad: string[] = [];
      for (const s of parsed.tools) {
        const d = UserToolInputSchema.safeParse(s.def);
        if (d.success) this.items.push({ def: d.data, createdAt: s.createdAt, updatedAt: s.updatedAt });
        else bad.push(String((s.def as { id?: unknown })?.id ?? "?"));
      }
      if (bad.length) this.loadError = `${this.o.file}: skipped tools that are not valid: ${bad.join(", ")}`;
    } catch (err) {
      this.loadError = `${this.o.file}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** The key's value: typed in this session, else from the keychain / environment (unless forgotten). */
  secret(toolId: string, name: string): string | undefined {
    const ref = userToolKeyRef(toolId, name);
    const v = this.sessionKeys.get(ref) ?? (this.forgotten.has(ref) ? undefined : this.o.secrets.get(ref));
    if (v) this.learn(v);
    return v || undefined;
  }

  /**
   * The masker learns the key and the forms a request writes it in: percent-encoded (URL and form
   * bodies), form-encoded (+ for spaces) and escaped inside a JSON string.
   */
  private learn(v: string): void {
    const forms = new Set([v, encodeURIComponent(v), new URLSearchParams({ k: v }).toString().slice(2), JSON.stringify(v).slice(1, -1)]);
    for (const f of forms) this.o.onSecret?.(f);
  }

  private view(s: Saved): UserTool {
    const secretsSet: Record<string, boolean> = {};
    const keyRefs: Record<string, string> = {};
    for (const n of s.def.secrets) {
      keyRefs[n] = userToolKeyRef(s.def.id, n);
      secretsSet[n] = this.secret(s.def.id, n) !== undefined;
    }
    return { def: structuredClone(s.def), createdAt: s.createdAt, updatedAt: s.updatedAt, secretsSet, keyRefs };
  }

  list(): { tools: UserTool[]; python: boolean } {
    return { tools: this.items.map((s) => this.view(s)), python: !!this.o.uv };
  }

  enabled(): UserToolDef[] {
    return this.items.filter((s) => s.def.enabled).map((s) => s.def);
  }

  get(id: string): UserToolDef | undefined {
    return this.items.find((s) => s.def.id === id)?.def;
  }

  /**
   * Saves a tool. `create`: a new tool, refused when the id is taken (so a new tool titled like an
   * old one cannot replace it and inherit its keys). Without it, replaces the tool with that id.
   */
  save(input: UserToolInput, opts: { create?: boolean } = {}): UserTool {
    const def = parseDef(input);
    const now = new Date().toISOString();
    const i = this.items.findIndex((s) => s.def.id === def.id);
    if (i >= 0 && opts.create) throw new UserToolError("bad_request", `A tool with the id ${def.id} already exists. Change the id, or edit that tool instead.`);
    if (i < 0 && this.items.length >= USER_TOOL_LIMITS.count) throw new UserToolError("bad_request", `At most ${USER_TOOL_LIMITS.count} tools`);
    const saved: Saved = { def, createdAt: i >= 0 ? this.items[i]!.createdAt : now, updatedAt: now };
    const before = this.items;
    this.items = i >= 0 ? this.items.map((s, j) => (j === i ? saved : s)) : [...this.items, saved];
    try {
      this.write();
    } catch (err) {
      this.items = before;
      throw err;
    }
    return this.view(saved);
  }

  remove(id: string): void {
    const def = this.get(id);
    if (!def) throw new UserToolError("not_found", `No tool ${id}`);
    const before = this.items;
    this.items = this.items.filter((s) => s.def.id !== id);
    try {
      this.write();
    } catch (err) {
      this.items = before;
      throw err;
    }
    // Its keys are gone for this run too, also the ones the Shell passed at start.
    for (const n of def.secrets) this.forget(userToolKeyRef(id, n));
  }

  setEnabled(id: string, enabled: boolean): UserTool {
    const i = this.items.findIndex((x) => x.def.id === id);
    if (i < 0) throw new UserToolError("not_found", `No tool ${id}`);
    const old = this.items[i]!;
    const s: Saved = { ...old, def: { ...old.def, enabled }, updatedAt: new Date().toISOString() };
    const before = this.items;
    this.items = this.items.map((x, j) => (j === i ? s : x));
    try {
      this.write();
    } catch (err) {
      this.items = before;
      throw err;
    }
    return this.view(s);
  }

  private forget(ref: string): void {
    this.sessionKeys.delete(ref);
    this.forgotten.add(ref);
  }

  /** A key for this run of the Core; the desktop also writes it to the OS keychain itself. */
  setSecret(id: string, name: string, value: string | null): void {
    const ref = userToolKeyRef(id, name);
    if (value === null) {
      this.forget(ref);
      return;
    }
    this.learn(value);
    this.forgotten.delete(ref);
    this.sessionKeys.set(ref, value);
  }

  /** Runs a tool once. `cwd` null: the project folder is missing (a script needs one). */
  async run(def: UserToolDef, input: unknown, cwd: string | null, signal?: AbortSignal): Promise<UserToolTestResult> {
    const secret = (name: string) => (def.secrets.includes(name) ? this.secret(def.id, name) : undefined);
    const bad = checkToolInput(def.inputSchema, input ?? {});
    if (bad) return { ok: false, durationMs: 0, output: bad, error: bad };
    if (def.kind === "http") {
      return runHttpTool(def, input ?? {}, { secret, ...(signal ? { signal } : {}), blockedPorts: this.o.blockedPorts, ...(this.o.lookup ? { lookup: this.o.lookup } : {}) });
    }
    if (!cwd) return { ok: false, durationMs: 0, output: "No project folder is set. Script tools run in the project folder: set one in the project settings.", error: "no folder" };
    return runScriptTool(def, input ?? {}, { secret, ...(signal ? { signal } : {}), cwd, uv: this.o.uv, node: this.o.node ?? process.execPath, runtimesDir: this.o.runtimesDir, ...(this.o.env ? { env: this.o.env } : {}), ...(this.o.nodeHeapMb ? { nodeHeapMb: this.o.nodeHeapMb } : {}) });
  }

  /** The Builder's Test button: runs the form's tool (saved or not) with sample input. Masked. */
  async test(input: UserToolInput, sample: unknown, projectId?: string): Promise<UserToolTestResult> {
    const def = parseDef(input);
    const folder = projectId ? (this.o.projectFolder?.(projectId) ?? null) : null;
    const r = await this.run(def, sample, folder ? resolve(folder) : tmpdir());
    return this.o.mask ? this.o.mask(r) : r;
  }

  private write(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ tools: this.items }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }
}

/** The enabled Builder tools as one built-in tool server. */
export class UserToolServer implements ToolServer {
  readonly id = USER_TOOL_SERVER;
  readonly label = "Builder tools";
  readonly kind = "builtin" as const;

  constructor(private readonly store: UserToolStore) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "HTTP and script tools made in Builder", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return this.store.enabled().map((d) => ({
      name: d.id,
      title: d.title,
      description: d.description,
      inputSchema: d.inputSchema,
      // 9.3: a request leaves this PC (asks, and the card shows the destination); a script is a program (asks every time).
      risk: d.kind === "http" ? "network" : "execute",
      // The CLI may call an HTTP tool, but each call asks the user in the app.
      ...(d.kind === "http" ? { cliAsk: true } : {}),
    }));
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const def = this.store.enabled().find((d) => d.id === name);
    if (!def) return { text: `Unknown tool: ${name}`, isError: true };
    const r = await this.store.run(def, args, ctx.rootFolder, ctx.signal);
    return { text: r.output, isError: !r.ok };
  }
}

/** The definition, or a readable error ("url: The URL must start with http:// or https://"). */
function parseDef(input: UserToolInput): UserToolDef {
  const r = UserToolInputSchema.safeParse(input);
  if (!r.success) throw new UserToolError("bad_request", r.error.issues.map((i) => `${i.path.join(".") || "tool"}: ${i.message}`).join("; "));
  return r.data;
}
