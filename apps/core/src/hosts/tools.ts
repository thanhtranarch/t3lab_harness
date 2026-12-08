/**
 * The tools of the external Revit and AutoCAD add-ins for the native agents (docs/architecture.md 6.7).
 * The list comes from the running add-in (`tools/list`); while Revit / AutoCAD is closed, from the
 * last list seen (kept in data/hosts/<id>-tools.json). Every call goes through the Permission
 * Engine like any tool: each tool's risk comes from its MCP annotations (classifyHostTool).
 *
 * Review before apply (5.8; docs/review-before-apply.md in thanhtranarch/t3lab_mcp-revit): a Revit tool whose schema lists
 * preview_token is `staged` while the running add-in lists the "dry_run" capability. A staged call
 * (the runner passes ctx.hostPreview) does not write: it asks the add-in for a dry run and puts the
 * change list in a new change set; the user's Apply sends the same arguments with the preview token.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HOST_ADDIN_LOCK, type HostAddinInstance, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import { HostAddinError, errorMessage, resultText, type HostClient, type WireTool } from "./client.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, parsePreview, PREVIEW_ARGS, previewDocument, previewRows, refusalCode, supportsPreview, withoutPreviewArgs } from "./preview.js";

/** What the tool server needs of a client: the TCP client, or the sample model of the evals. */
export type HostConnection = Pick<HostClient, "id" | "spec" | "scan" | "listTools" | "callTool">;
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../tools/types.js";

/**
 * Read or write, from what the add-in says about each tool:
 * 1. the tool that runs arbitrary code or commands (send_code_to_revit, run_command) → execute;
 * 2. MCP annotations: readOnlyHint true → read; destructiveHint true → destructive;
 * 3. a tool that deletes or purges by its name (delete_elements, delete_layer, purge …) → destructive;
 * 4. anything else, including a tool without annotations → write (asks).
 */
export function classifyHostTool(executeTools: readonly string[], t: Pick<WireTool, "name" | "annotations">): ToolRisk {
  if (executeTools.includes(t.name)) return "execute";
  const a = t.annotations;
  if (a?.readOnlyHint === true) return "read";
  if (a?.destructiveHint === true || DESTRUCTIVE_NAME.test(t.name)) return "destructive";
  return "write";
}

const DESTRUCTIVE_NAME = /^(delete_|purge)/;

/**
 * Host tools that work on files rather than on the open document (9.3): opening, making, saving,
 * closing and renaming documents, bringing content in from other files (import, xrefs, links,
 * underlays, families), exports and publishing, document management and reloading the add-in.
 * They always ask, also in Auto-approve. Every other write changes the open document (one Undo step).
 */
const FILE_SCOPE = /^(open_document|new_document|save_document|close_document|rename_document|import_from_drawing|attach_xref|attach_underlay|attach_point_cloud|manage_xref|manage_links|export_.*|publish_.*|load_family|manage_document|reload_addin|delete_drawing_file|schedule_roundtrip|transfer_elements)$/;

/** "file" for a host tool that works on files, else "document". */
export function hostToolScope(name: string): "document" | "file" {
  return FILE_SCOPE.test(name) ? "file" : "document";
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

  /** Review before apply is on: Revit, and a running supported add-in lists the "dry_run" capability. */
  previewable(): boolean {
    return this.client.id === "revit" && this.instances.some((i) => i.supported && i.capabilities?.includes(DRY_RUN));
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
        ? `Update the ${app} add-in: ${bad.map((i) => `version ${i.version || "unknown"}, wire protocol ${i.protocol ?? 0}`).join("; ")} is not supported (this T3Lab Harness needs ${l.minVersion} or later, protocol ${l.minProtocol}–${l.maxProtocol}).`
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
    const preview = this.previewable();
    return [
      status,
      ...this.tools.map((t) => {
        const schema = (t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} }) as { properties?: Record<string, unknown> };
        // With review before apply the Harness owns dry_run / preview_token: the model is not offered them.
        const staged = preview && supportsPreview(t);
        const properties = { ...(schema.properties ?? {}) };
        if (staged) for (const k of PREVIEW_ARGS) delete properties[k];
        return {
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          description: staged ? `${t.description ?? t.title ?? t.name}\n\nIn T3Lab Harness this tool does not change the model at once: the call is previewed (a dry run that is rolled back) and staged in a change set; the user reviews it and presses Apply.` : (t.description ?? t.title ?? t.name),
          inputSchema: { ...schema, type: "object", properties: { ...properties, [INSTANCE_ARG]: instance } },
          risk: classifyHostTool(this.client.spec.executeTools, t),
          hostScope: hostToolScope(t.name),
          externalContent: true,
          ...(staged ? { staged: true } : {}),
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
      const wire = this.tools.find((t) => t.name === name);
      if (!wire) return { text: `Unknown ${this.label} tool: ${name}. Call ${this.id}__status, then try again once ${this.label} is open.`, isError: true };
      if (ctx.hostPreview && this.client.id === "revit" && supportsPreview(wire)) return await this.preview(name, a, port, ctx);
      const r = await this.client.callTool(name, a, { ...(port !== undefined && Number.isInteger(port) ? { port } : {}), ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}) });
      let text = resultText(r);
      if (r.isError) text = errorMessage(text);
      if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n... [truncated: ${MAX_RESULT_CHARS} of ${text.length} characters shown. Narrow the request with limit / offset, filters or detail=count.]`;
      return { text, isError: !!r.isError };
    } catch (err) {
      return { text: err instanceof HostAddinError || err instanceof Error ? err.message : String(err), isError: true };
    }
  }

  /**
   * A staged call: the dry run, then a new change set with its rows. Nothing in the model changes.
   * When the add-in cannot preview (no "dry_run" capability, or dry_run_unsupported) nothing ran and
   * the output says previewUnavailable, so the runner asks the user and calls the tool directly.
   */
  private async preview(name: string, given: Record<string, unknown>, port: number | undefined, ctx: CallContext): Promise<ToolOutput> {
    const args = withoutPreviewArgs(given);
    const opts = { ...(port !== undefined && Number.isInteger(port) ? { port } : {}), ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}), capability: DRY_RUN };
    let r;
    try {
      r = await this.client.callTool(name, { ...args, dry_run: true }, opts);
    } catch (err) {
      if (err instanceof HostAddinError && err.code === "no_capability") {
        void this.refresh();
        return { text: `${err.message} The change was not previewed.`, isError: false, previewUnavailable: true };
      }
      throw err;
    }
    if (r.isError) {
      if (refusalCode(r) === DRY_RUN_UNSUPPORTED) return { text: `${errorMessage(resultText(r))} The change was not previewed.`, isError: false, previewUnavailable: true };
      return { text: `${errorMessage(resultText(r))}\nThe preview failed, so nothing was staged and the model is not changed.`, isError: true };
    }
    let p;
    try {
      p = parsePreview(r);
    } catch (err) {
      return { text: `${err instanceof Error ? err.message : String(err)} Check the model in Revit: the add-in may have run ${name}. Nothing was staged.`, isError: true };
    }
    const document = previewDocument(r.instance, args);
    const rows = previewRows(p.changes, p.warnings);
    const set = ctx.hostPreview!.stage(document, {
      tool: name, args, port: r.instance.port, token: p.token, canApply: p.canApply, changesTotal: p.changesTotal,
      ...(p.effects ? { effects: p.effects } : {}), warnings: p.warnings, errors: p.errors, previewedAt: new Date().toISOString(),
    }, rows);
    const elements = new Set(rows.map((x) => x.elementId)).size;
    const count = `${p.changesTotal} ${p.changesTotal === 1 ? "change" : "changes"} to ${elements} ${elements === 1 ? "element" : "elements"}`;
    const head = p.canApply
      ? `Staged a preview of ${name} in "${document.title}": ${count}. The add-in ran it as a dry run and rolled it back, so the model is not changed yet. The user reviews the change set and presses Apply, which runs ${name} once with these arguments (one Undo step in Revit). Until then, later calls do not see this change.`
      : `Previewed ${name} in "${document.title}": ${count}, but Revit would roll it back, so it cannot be applied as it is (see errors). The model is not changed. Fix the arguments and call ${name} again.`;
    const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/[\t\r\n]+/g, " "));
    const shown = rows.slice(0, 200);
    const table = [["id", "category", "name", "field", "before", "after"].join("\t"), ...shown.map((x) => [x.elementId, x.category, x.elementName, x.change ?? x.parameter, x.before, x.after].map(cell).join("\t"))];
    if (rows.length > shown.length || p.changesTotal > shown.length) table.push(`[${shown.length} of ${p.changesTotal} changes shown]`);
    // JSON with a "warnings" list, so the run summary can count the Revit warnings.
    return {
      text: JSON.stringify({ message: head, changeSet: set.id, document: document.title, can_apply: p.canApply, staged: table.join("\n"), ...(p.effects ? { effects: p.effects } : {}), ...(p.errors.length ? { errors: p.errors } : {}), warnings: [...new Set(p.warnings.map((w) => w.message))] }, null, 1),
      isError: false,
    };
  }
}
