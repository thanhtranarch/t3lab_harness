/**
 * The tools of the external Revit and AutoCAD add-ins for the native agents (docs/architecture.md 6.7).
 * The list comes from the running add-in (`tools/list`); while Revit / AutoCAD is closed, from the
 * last list seen (kept in data/hosts/<id>-tools.json). Every call goes through the Permission
 * Engine like any tool: each tool's risk comes from its MCP annotations (classifyHostTool).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HOST_ADDIN_LOCK, type HostAddinInstance, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import { HostAddinError, errorMessage, resultText, type HostClient, type WireTool } from "./client.js";

/** What the tool server needs of a client: the TCP client, or the sample model of the evals. */
export type HostConnection = Pick<HostClient, "id" | "spec" | "scan" | "listTools" | "callTool">;
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../tools/types.js";

/**
 * Read or write, from what the add-in says about each tool:
 * 1. the tool that runs arbitrary code or commands (send_code_to_revit, run_command) → execute;
 * 2. MCP annotations: readOnlyHint true → read; destructiveHint true → destructive;
 * 3. anything else, including a tool without annotations → write (asks).
 */
export function classifyHostTool(executeTools: readonly string[], t: Pick<WireTool, "name" | "annotations">): ToolRisk {
  if (executeTools.includes(t.name)) return "execute";
  const a = t.annotations;
  if (a?.readOnlyHint === true) return "read";
  if (a?.destructiveHint === true) return "destructive";
  return "write";
}

/** Longest text a result gives the model (as the add-in's own bridge does). */
export const MAX_RESULT_CHARS = 90_000;

const INSTANCE_ARG = "instance";

export interface HostToolServerOptions {
  /** Where the last tool list is kept for when the host is closed; none in tests. */
  cacheFile?: string | null;
  /** How often the running instances are looked for (ms); 0 = only on demand. */
  pollMs?: number;
}

export class HostToolServer implements ToolServer {
  readonly id: string;
  readonly label: string;
  readonly kind = "builtin" as const;
  private tools: WireTool[] = [];
  private instances: HostAddinInstance[] = [];
  private timer?: NodeJS.Timeout;
  private lastError?: string;
  readonly listeners = new Set<() => void>();

  constructor(readonly client: HostConnection, private readonly o: HostToolServerOptions = {}) {
    this.id = client.id;
    this.label = client.spec.app;
    if (o.cacheFile) {
      try {
        const c = JSON.parse(readFileSync(o.cacheFile, "utf8")) as { tools?: WireTool[] };
        if (Array.isArray(c.tools)) this.tools = c.tools.filter((t) => t && typeof t.name === "string");
      } catch {
        // no cache yet
      }
    }
  }

  async start(): Promise<void> {
    await this.refresh();
    if (this.o.pollMs) {
      this.timer = setInterval(() => void this.refresh(), this.o.pollMs);
      this.timer.unref();
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sets the tool list without a running add-in (a tools_snapshot.json, for evals and tests). */
  setTools(tools: WireTool[]): void {
    this.tools = tools.filter((t) => t && typeof t.name === "string");
  }

  running(): HostAddinInstance[] {
    return this.instances;
  }

  /** Looks for running instances and takes the tool list of the first supported one. */
  async refresh(): Promise<void> {
    const before = JSON.stringify([this.instances, this.tools.map((t) => t.name)]);
    try {
      this.instances = await this.client.scan();
      const first = this.instances.find((i) => i.supported);
      if (first) {
        const tools = await this.client.listTools(first.port);
        if (tools.length) {
          this.tools = tools;
          this.saveCache();
        }
      }
      this.lastError = undefined;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    }
    if (JSON.stringify([this.instances, this.tools.map((t) => t.name)]) !== before) for (const l of this.listeners) l();
  }

  private saveCache(): void {
    const f = this.o.cacheFile;
    if (!f) return;
    try {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(`${f}.tmp`, JSON.stringify({ savedAt: new Date().toISOString(), tools: this.tools }));
      renameSync(`${f}.tmp`, f);
    } catch {
      // a cache only
    }
  }

  info(): ToolServerInfo {
    const app = this.client.spec.app;
    const n = this.instances.length;
    const bad = this.instances.filter((i) => !i.supported);
    const l = HOST_ADDIN_LOCK[this.client.id];
    const detail = this.lastError
      ? this.lastError
      : bad.length
        ? `Update the ${app} add-in: version ${bad.map((i) => i.version || "unknown").join(", ")} is outside ${l.minVersion} – <${l.maxVersionExclusive}.`
        : n
          ? `Running: ${this.instances.map((i) => `${i.activeDocument ?? "no document"} (${app} ${i.hostVersion ?? ""}, port ${i.port})`).join(", ")}`
          : `Waiting for ${app} with the T3Lab ${app} add-in`;
    return {
      id: this.id,
      label: this.label,
      kind: this.kind,
      status: this.lastError ? "error" : "ready",
      detail,
      toolCount: this.listTools().length,
      hosts: this.instances.map((i) => ({ app, version: i.hostVersion ?? "", addinVersion: i.version })),
    };
  }

  listTools(): ToolDef[] {
    const app = this.client.spec.app;
    const status: ToolDef = {
      name: "status",
      title: `${app} windows`,
      description: `Which ${app} windows have the T3Lab ${app} add-in running: port, process id, ${app} version, add-in version and active document. With more than one, pass the port as \`instance\` to the other ${this.id} tools. Call this when a ${this.id} tool says ${app} is not running.`,
      inputSchema: { type: "object", properties: {} },
      risk: "read",
    };
    const instance = { type: "integer", description: `Port of the ${app} window to use (from ${this.id}__status), only when more than one is running.` };
    return [
      status,
      ...this.tools.map((t) => {
        const schema = (t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} }) as { properties?: Record<string, unknown> };
        return {
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          description: t.description ?? t.title ?? t.name,
          inputSchema: { ...schema, type: "object", properties: { ...(schema.properties ?? {}), [INSTANCE_ARG]: instance } },
          risk: classifyHostTool(this.client.spec.executeTools, t),
        } satisfies ToolDef;
      }),
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const a = { ...((args ?? {}) as Record<string, unknown>) };
    const port = a[INSTANCE_ARG] === undefined ? undefined : Number(a[INSTANCE_ARG]);
    delete a[INSTANCE_ARG];
    try {
      if (name === "status") {
        await this.refresh();
        const app = this.client.spec.app;
        if (!this.instances.length) return { text: `No ${app} window with the T3Lab ${app} add-in is running. Open ${app} with the add-in installed (Connections → Autodesk add-ins).`, isError: false };
        return { text: JSON.stringify({ instances: this.instances }, null, 1), isError: false };
      }
      if (!this.tools.some((t) => t.name === name)) return { text: `Unknown ${this.label} tool: ${name}. Call ${this.id}__status, then try again once ${this.label} is open.`, isError: true };
      const r = await this.client.callTool(name, a, { ...(port !== undefined && Number.isInteger(port) ? { port } : {}), ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}) });
      let text = resultText(r);
      if (r.isError) text = errorMessage(text);
      if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n... [truncated: ${MAX_RESULT_CHARS} of ${text.length} characters shown. Narrow the request with limit / offset, filters or detail=count.]`;
      return { text, isError: !!r.isError };
    } catch (err) {
      return { text: err instanceof HostAddinError || err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
