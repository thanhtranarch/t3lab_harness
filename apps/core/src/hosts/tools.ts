/**
 * The tools of the external Revit and AutoCAD add-ins for the native agents (docs/architecture.md 6.7).
 * The list comes from the running add-in (`tools/list`); while Revit / AutoCAD is closed, from the
 * last list seen (kept in data/hosts/<id>-tools.json). Every call goes through the Permission
 * Engine like any tool: each tool's risk comes from its MCP annotations (classifyHostTool).
 *
 * Review before apply (5.8; Revit: docs/review-before-apply.md of thanhtranarch/t3lab_mcp-revit; AutoCAD: docs/review-before-apply.md
 * of thanhtranarch/t3lab_mcp-cad): a Revit or AutoCAD tool whose schema lists preview_token is
 * `staged` while the running add-in lists the "dry_run" capability. A staged call (the runner passes
 * ctx.hostPreview) does not write: it asks the add-in for a dry run and puts the change list in a new
 * change set of the host's target; the user's Apply sends the same arguments with the preview token.
 * Without the capability nothing is staged, and a write asks and then runs as before.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type HostAddinId, type HostAddinInstance, type WireHostId, type ToolRisk, type ToolServerInfo } from "@t3lab/protocol";
import { HostAddinError, errorMessage, hostCompat, resultText, type WireTool } from "./client.js";
import { connectionAdapter, type HostAdapter, type HostConnection } from "./adapter.js";
import { ALLOW_DELETE_ARG, deleteConsentOf, withoutAllowDelete } from "./deleteGuard.js";
import { modelChangesOf, modelChangesText } from "./modelChanges.js";
import { DRY_RUN, DRY_RUN_UNSUPPORTED, objectCount, parsePreview, PREVIEW_ARGS, previewDocument, previewRows, refusalCode, stagedAnswer, supportsPreview, withoutPreviewArgs } from "./preview.js";

export type { HostConnection };
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../tools/types.js";
import { resultContent } from "../tools/toolImages.js";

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
 * They always ask, also in Auto and Accept edits. Every other write changes the open document (one Undo step).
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

  /** Every call to the host goes through this adapter (wire or MCP bridge). */
  readonly adapter: HostAdapter;

  /** A HostAdapter, or a ready wire connection (wrapped in one). */
  constructor(host: HostAdapter | HostConnection, private readonly o: HostToolServerOptions = {}) {
    this.adapter = "transport" in host ? host : connectionAdapter(host);
    this.id = this.adapter.id;
    this.label = this.adapter.descriptor.app;
    if (o.cacheFile) {
      try {
        const c = JSON.parse(readFileSync(o.cacheFile, "utf8")) as { tools?: WireTool[] };
        if (Array.isArray(c.tools)) this.tools = c.tools.filter((t) => t && typeof t.name === "string");
      } catch {
        // no cache yet
      }
    }
  }

  /** The wire client behind the adapter; none for a host reached through its MCP bridge. */
  get client(): HostConnection | undefined {
    const t = this.adapter.transport as { client?: HostConnection };
    return t.client;
  }

  private get app(): string {
    return this.adapter.descriptor.app;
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

  /** Review before apply is on: a running supported add-in (Revit or AutoCAD) lists the "dry_run" capability. */
  previewable(): boolean {
    // SketchUp and Tekla (wire) and Archicad (MCP) join the review path with HA04; until then their writes ask and run.
    if (this.id !== "revit" && this.id !== "autocad") return false;
    return this.instances.some((i) => i.supported && i.capabilities?.includes(DRY_RUN));
  }

  /** Looks for running instances and takes the tool list of the first supported one. */
  async refresh(): Promise<void> {
    const before = JSON.stringify([this.instances, this.tools.map((t) => t.name)]);
    try {
      const t = this.adapter.transport;
      this.instances = await t.scan();
      // A wire host is asked once an instance runs; an MCP bridge has no instances to scan for.
      const first = t.kind === "mcp" ? {} : this.instances.find((i) => i.supported);
      if (first) {
        const tools = await t.listTools("port" in first ? { port: first.port as number } : {});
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
    const app = this.app;
    const n = this.instances.length;
    const bad = this.instances.filter((i) => !i.supported);
    const l = hostCompat(this.id as WireHostId);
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
    const app = this.app;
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
        // allow_delete (the add-in's delete guard) is the user's answer on the delete card, never the model's.
        delete properties[ALLOW_DELETE_ARG];
        return {
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          description: staged ? `${t.description ?? t.title ?? t.name}\n\nIn T3Lab Harness this tool does not change the ${this.id === "revit" ? "model" : "drawing"} at once: the call is previewed (a dry run that is rolled back) and staged in a change set; the user reviews it and presses Apply.` : (t.description ?? t.title ?? t.name),
          inputSchema: { ...schema, type: "object", properties: { ...properties, [INSTANCE_ARG]: instance } },
          risk: classifyHostTool(this.adapter.descriptor.executeTools, t),
          hostScope: hostToolScope(t.name),
          externalContent: true,
          ...(staged ? { staged: true } : {}),
        } satisfies ToolDef;
      }),
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const a = withoutAllowDelete({ ...((args ?? {}) as Record<string, unknown>) });
    const port = a[INSTANCE_ARG] === undefined ? undefined : Number(a[INSTANCE_ARG]);
    delete a[INSTANCE_ARG];
    try {
      if (name === "status") {
        await this.refresh();
        const app = this.app;
        if (!this.instances.length) return { text: `No ${app} window with the T3Lab ${app} add-in is running. Open ${app} with the add-in installed (Connections → Design apps).`, isError: false };
        return { text: JSON.stringify({ instances: this.instances }, null, 1), isError: false };
      }
      const wire = this.tools.find((t) => t.name === name);
      if (!wire) return { text: `Unknown ${this.label} tool: ${name}. Call ${this.id}__status, then try again once ${this.label} is open.`, isError: true };
      if (ctx.hostPreview && supportsPreview(wire)) return await this.preview(name, a, port, ctx);
      const r = await this.adapter.transport.call(name, ctx.allowDelete ? { ...a, [ALLOW_DELETE_ARG]: true } : a, { lane: ctx.lane ?? "person", ...(port !== undefined && Number.isInteger(port) ? { port } : {}), ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}) });
      // The delete guard refused (nothing ran): the runner asks the user and may call again with allowDelete.
      const deletes = ctx.allowDelete ? undefined : deleteConsentOf(r);
      if (deletes) return { text: errorMessage(resultText(r)), isError: true, deleteConsent: deletes };
      const modelChanges = modelChangesOf(r);
      // Images (export_image) go to the model with the result; an error result is its message only.
      const c = r.isError ? undefined : resultContent(r.content, `the ${this.app} add-in`);
      let text = c ? c.text : errorMessage(resultText(r));
      if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n... [truncated: ${MAX_RESULT_CHARS} of ${text.length} characters shown. Narrow the request with limit / offset, filters or detail=count.]`;
      // After the cut, so the agent always sees the counts and whether the write was read back.
      if (modelChanges) text = `${text}\n\n${modelChangesText(modelChanges, this.app)}`;
      return { text, isError: !!r.isError, ...(c?.images.length ? { images: c.images } : {}), ...(modelChanges ? { modelChanges } : {}) };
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
    const revit = this.id === "revit";
    const app = this.app;
    const model = revit ? "model" : "drawing";
    const opts = { lane: ctx.lane ?? ("person" as const), ...(port !== undefined && Number.isInteger(port) ? { port } : {}), ...(ctx.actorLabel ? { agent: ctx.actorLabel } : {}), capability: DRY_RUN };
    let r;
    try {
      r = await this.adapter.transport.call(name, { ...args, dry_run: true }, opts);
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
      const msg = err instanceof Error ? err.message : String(err);
      return { text: `${revit ? msg : msg.replace(/The Revit add-in/g, `The ${app} add-in`)} Check the ${model} in ${app}: the add-in may have run ${name}. Nothing was staged.`, isError: true };
    }
    const document = previewDocument(r.instance!, args, this.id as HostAddinId);
    const rows = previewRows(p.changes, p.warnings);
    const set = ctx.hostPreview!.stage(document, {
      tool: name, args, port: r.instance!.port, token: p.token, canApply: p.canApply, changesTotal: p.changesTotal,
      ...(p.effects ? { effects: p.effects } : {}), warnings: p.warnings, errors: p.errors, previewedAt: new Date().toISOString(),
      // AutoCAD sends preview_fidelity and undo_name (Revit sets stay as they were before other hosts).
      ...(revit ? {} : { fidelity: p.fidelity, via: "wire" as const, ...(p.undoName ? { undoName: p.undoName } : {}) }),
    }, rows, this.id as HostAddinId);
    const objects = objectCount(rows);
    const unit = revit ? ["element", "elements"] : ["object", "objects"];
    const count = `${p.changesTotal} ${p.changesTotal === 1 ? "change" : "changes"} to ${objects} ${objects === 1 ? unit[0] : unit[1]}`;
    const head = p.canApply
      ? `Staged a preview of ${name} in "${document.title}": ${count}. The add-in ran it as a dry run and rolled it back, so the ${model} is not changed yet. The user reviews the change set and presses Apply, which runs ${name} once with these arguments (one Undo step in ${app}). Until then, later calls do not see this change.`
      : `Previewed ${name} in "${document.title}": ${count}, but ${app} would roll it back, so it cannot be applied as it is (see errors). The ${model} is not changed. Fix the arguments and call ${name} again.`;
    return {
      text: stagedAnswer({ head, changeSetId: set.id, document: document.title, preview: p, rows, ...(revit ? {} : { fidelity: true }) }),
      isError: false,
    };
  }
}
