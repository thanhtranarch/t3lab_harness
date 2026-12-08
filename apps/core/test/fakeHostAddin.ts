/**
 * A fake external add-in on 127.0.0.1 speaking the T3Lab Revit / CAD MCP wire: one JSON object per
 * line, methods health, tools/list and tools/call (MCP-shaped results).
 * - Protocol 1 (with `token`): every request carries "auth"; health answers the full record with
 *   protocol 1, auth_required and authorized: true for the right token, and only app, version, pid,
 *   port, protocol, auth_required, authorized: false otherwise; other methods answer
 *   {code: -32001, error_code: "unauthorized"} without the right token.
 * - Protocol 0 (no `token`): no `protocol` field and no auth, as add-ins before 1.2.0 / 1.6.0.
 * - Review before apply (`model`, docs/review-before-apply.md of thanhtranarch/t3lab_mcp-revit, as its
 *   tests/mock_revit.py does it): health lists capabilities ["dry_run"]; set_parameter and
 *   delete_elements work on a small model held here, with dry_run (preview, nothing changes) and
 *   preview_token (apply, or the stale_preview refusal with its reason: unknown_token, already_used,
 *   expired, other_tool, arguments_changed, model_changed; a token is used up by an apply or a refusal);
 *   dry_run / preview_token on another write tool answer dry_run_unsupported; user_edit is a change
 *   by the person in Revit; get_warnings and query_elements read the model. The drawing-set tools
 *   (list_views, create_view, create_sheets …) are in fakeDrawing.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import net from "node:net";
import type { WireTool } from "../src/hosts/client.js";
import { drawingCall } from "./fakeDrawing.js";

/** One element of the fake model. */
export interface FakeElement {
  category: string;
  name: string;
  params: Record<string, string | null>;
  /** Bounding box in mm, returned by query_elements with detail "full". */
  bbox?: { min: number[]; max: number[] };
}

/** The fake add-in's model: element id -> element, a counter of every committed change, and Revit's warning count. */
export interface FakeModel {
  elements: Map<number, FakeElement>;
  changes: number;
  epoch: string;
  warnings: number;
  /** Tools that list preview_token but refuse dry_run (dry_run_unsupported), to test the fallback. */
  unsupported?: string[];
  /** Tokens issued by dry runs: tool, canonical arguments, model change counter, used. */
  issued: Map<string, { tool: string; args: string; changes: number; used: boolean }>;
  /** Every issued token is past its lifetime (the add-in's 15 minutes). */
  expired?: boolean;
}

export function fakeModel(elements: Record<number, FakeElement> = { 1001: { category: "Walls", name: "Wall 1001", params: { Comments: null, Mark: "W1" } }, 1002: { category: "Walls", name: "Wall 1002", params: { Comments: "old", Mark: "W2" } } }): FakeModel {
  return { elements: new Map(Object.entries(elements).map(([k, v]) => [Number(k), structuredClone(v)])), changes: 0, epoch: randomBytes(8).toString("hex"), warnings: 3, issued: new Map() };
}

const PREVIEW_PROPS = {
  dry_run: { type: "boolean", description: "Preview only" },
  preview_token: { type: "string", description: "Apply what a dry run previewed" },
};

/** The tools of an add-in with review before apply (a part of the list in fixtures/addins/revit-r01-5057a38.tools_snapshot.json). */
export const DRY_RUN_TOOLS: WireTool[] = [
  { name: "query_elements", description: "Find elements", inputSchema: { type: "object", properties: { categories: { type: "array" }, fields: { type: "array" }, limit: { type: "integer" }, offset: { type: "integer" } } }, annotations: { readOnlyHint: true } },
  { name: "get_warnings", description: "Revit warnings", inputSchema: { type: "object", properties: { limit: { type: "integer" } } }, annotations: { readOnlyHint: true } },
  { name: "set_selection", description: "Select", inputSchema: { type: "object", properties: { element_ids: { type: "array" } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "set_parameter", description: "Set parameter values", inputSchema: { type: "object", properties: { element_ids: { type: "array" }, values: { type: "object" }, revit_document: { type: "string" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_elements", description: "Delete elements", inputSchema: { type: "object", properties: { element_ids: { type: "array" }, ...PREVIEW_PROPS } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "send_code_to_revit", description: "Python", inputSchema: { type: "object", properties: { code: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "user_edit", description: "The person edits the model", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } },
];

/** Canonical arguments as the token covers them (keys sorted, null members and dry_run / preview_token / pin left out). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== null).map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  }
  return v;
}

const canonicalArgs = (args: Record<string, unknown>) => JSON.stringify(canonical(Object.fromEntries(Object.entries(args).filter(([k]) => k !== "dry_run" && k !== "preview_token" && k !== "revit_document"))));

/** A new token for a dry run, remembered with what it is bound to. */
function issueToken(m: FakeModel, tool: string, args: Record<string, unknown>): string {
  const token = `pv1:${createHash("sha256").update(`${m.epoch}|${m.issued.size}|${randomBytes(8).toString("hex")}`).digest("hex")}`;
  m.issued.set(token, { tool, args: canonicalArgs(args), changes: m.changes, used: false });
  return token;
}

/** Why a token cannot apply this call (the refusal's reason), or undefined when it can. Uses it up. */
function redeem(m: FakeModel, tool: string, args: Record<string, unknown>, token: unknown): string | undefined {
  const t = typeof token === "string" ? m.issued.get(token) : undefined;
  if (!t) return "unknown_token";
  if (t.used) return "already_used";
  t.used = true;
  if (m.expired) return "expired";
  if (t.tool !== tool) return "other_tool";
  if (t.args !== canonicalArgs(args)) return "arguments_changed";
  if (t.changes !== m.changes) return "model_changed";
  return undefined;
}

const coded = (code: string, message: string, retryable: boolean, hint: string, reason?: string) => ({ isError: true, body: { error_code: code, ...(reason ? { reason } : {}), message, retryable, nothing_ran: true, hint } });

/** One tools/call on the model; undefined when the tool is not one of the model's. */
function modelCall(m: FakeModel, tools: WireTool[], name: string, args: Record<string, unknown>): { isError?: boolean; body: unknown } | undefined {
  const ids = (Array.isArray(args.element_ids) ? args.element_ids : []).map(Number);
  const wantsPreview = args.dry_run === true || args.preview_token !== undefined;
  const tool = tools.find((t) => t.name === name);
  const previewable = !!(tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties?.preview_token;
  if (wantsPreview && (!previewable || m.unsupported?.includes(name)) && tool?.annotations?.readOnlyHint !== true) {
    return coded("dry_run_unsupported", `${name} has no dry run: it would change the model. Nothing was run.`, false, "Call it without dry_run after the user agreed.");
  }
  if (name === "set_parameter" || name === "delete_elements") {
    const values = (args.values ?? {}) as Record<string, unknown>;
    const changes: Record<string, unknown>[] = [];
    const errors: Record<string, unknown>[] = [];
    const warnings: Record<string, unknown>[] = [];
    for (const id of ids) {
      const e = m.elements.get(id);
      if (!e) {
        errors.push({ elementId: id, field: name === "set_parameter" ? Object.keys(values)[0] ?? null : "exists", message: "no such element" });
        continue;
      }
      if (name === "delete_elements") changes.push({ elementId: id, uniqueId: `u-${id}`, category: e.category, name: e.name, field: "exists", before: true, after: false });
      else for (const [k, v] of Object.entries(values)) changes.push({ elementId: id, uniqueId: `u-${id}`, category: e.category, name: e.name, field: k, before: e.params[k] ?? null, after: v });
    }
    // A read-only parameter: Revit would roll the whole call back.
    const locked = name === "set_parameter" && "Locked" in values;
    if (locked) errors.push({ elementId: null, field: "Locked", message: "The parameter Locked is read-only." });
    // A duplicate Mark raises a Revit warning (dismissed on apply, counted in the model).
    const marks = name === "set_parameter" && typeof values.Mark === "string" ? ids.filter((id) => m.elements.has(id)) : [];
    if (marks.length > 1) warnings.push({ message: "Elements have duplicate Mark values.", elementIds: marks });
    if (args.dry_run === true) {
      const canApply = !locked;
      return { body: { dry_run: true, tool: name, changes, changes_total: changes.length, warnings, errors, effects: { created: 0, modified: name === "set_parameter" ? changes.length : 0, deleted: name === "delete_elements" ? changes.length : 0 }, can_apply: canApply, preview_token: canApply ? issueToken(m, name, args) : null } };
    }
    const given = args.preview_token;
    const refused = given !== undefined ? redeem(m, name, args, given) : undefined;
    if (refused) {
      return coded("stale_preview", `'mock.rvt' changed since the preview of ${name} (${refused}). Nothing was changed.`, true, "Call the tool again with dry_run=true, show the new changes, then apply with the new preview_token.", refused);
    }
    if (locked) return { isError: true, body: "The parameter Locked is read-only." };
    for (const c of changes) {
      const id = c.elementId as number;
      if (name === "delete_elements") m.elements.delete(id);
      else m.elements.get(id)!.params[c.field as string] = c.after === null ? null : String(c.after);
    }
    m.changes += 1;
    m.warnings += warnings.length;
    return { body: { done: changes.length, ...(given !== undefined ? { applied_preview: true, changes, errors, warnings } : {}) } };
  }
  if (name === "user_edit") {
    const e = m.elements.get(1002);
    if (e) e.params.Comments = "edited in Revit";
    m.changes += 1;
    return { body: {} };
  }
  if (name === "get_warnings") return { body: { total: m.warnings, groups: [] } };
  if (name === "query_elements") {
    const cats = (Array.isArray(args.categories) ? args.categories : []).map(String);
    const fields = (Array.isArray(args.fields) ? args.fields : []).map(String);
    const all = [...m.elements].filter(([, e]) => !cats.length || cats.includes(e.category));
    const offset = Number(args.offset ?? 0);
    const limit = Number(args.limit ?? 200);
    const rows = all.slice(offset, offset + limit).map(([id, e]) => ({ id, category: e.category, name: e.name, ...(fields.length ? { values: Object.fromEntries(fields.map((f) => [f, e.params[f] ?? null])) } : {}), ...(args.detail === "full" && e.bbox ? { bbox: e.bbox } : {}) }));
    return { body: { total: all.length, offset, elements: rows, ...(offset + rows.length < all.length ? { next_offset: offset + rows.length } : {}) } };
  }
  return drawingCall(m, tools, name, args);
}

export interface FakeCall {
  method: string;
  params?: Record<string, unknown>;
  auth?: string;
}

export interface FakeAddinOptions {
  app?: "T3LabRevit" | "T3LabCAD";
  version?: string;
  activeDocument?: string;
  tools?: WireTool[];
  /** Answer of a tool call (JSON value → text block), or throw for an error result. */
  onCall?: (name: string, args: Record<string, unknown>) => unknown;
  /** Protocol 1: require this token on every request (health answers a short record without it). */
  token?: string;
  /** Called when a request is refused for its token (e.g. to write a new token file, as a restarted add-in does). */
  onRefuse?: () => void;
  /** Never answer tools/call (a busy Revit). */
  hang?: boolean;
  /** Review before apply on this model (health lists "dry_run"); see the top of this file. */
  model?: FakeModel;
  /** Health capabilities; default ["dry_run"] with a model, none without. */
  capabilities?: string[];
}

export interface FakeAddin {
  port: number;
  /** Change the token (an add-in restart). */
  setToken(t: string): void;
  calls: FakeCall[];
  close(): Promise<void>;
}

/** Starts one fake add-in on `port` (0 = any free port). */
export async function fakeAddin(port: number, o: FakeAddinOptions = {}): Promise<FakeAddin> {
  const calls: FakeCall[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    let buf = "";
    sock.on("data", (b) => {
      buf += b.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const req = JSON.parse(line) as { id: unknown; method: string; params?: Record<string, unknown>; auth?: string };
        calls.push({ method: req.method, ...(req.params ? { params: req.params } : {}), ...(req.auth ? { auth: req.auth } : {}) });
        const reply = (body: Record<string, unknown>) => sock.write(JSON.stringify({ id: req.id, ...body }) + "\n");
        const authorized = !o.token || req.auth === o.token;
        if (!authorized) o.onRefuse?.();
        if (req.method === "health") {
          const base = { app: o.app ?? "T3LabRevit", version: o.version ?? (o.token ? "1.2.0" : "1.1.0"), pid: 4242, port: (server.address() as net.AddressInfo).port };
          if (o.token && !authorized) reply({ result: { ...base, protocol: 1, auth_required: true, authorized: false } });
          else {
            const capabilities = o.capabilities ?? (o.model ? ["dry_run"] : undefined);
            reply({ result: { ...base, revit: "2026 (test)", autocad: "R25.1 (test)", active_document: o.activeDocument ?? "A.rvt", calls: 0, queue: { busy: false, waiting: 0 }, ...(o.token ? { protocol: 1, auth_required: true, authorized: true } : {}), ...(capabilities ? { capabilities } : {}) } });
          }
          continue;
        }
        if (!authorized) {
          reply({ error: { code: -32001, error_code: "unauthorized", message: "Missing or wrong auth token." } });
          continue;
        }
        if (req.method === "tools/list") reply({ result: { tools: o.tools ?? [] } });
        else if (req.method === "tools/call") {
          if (o.hang) continue;
          const name = String(req.params?.name ?? "");
          const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
          const fromModel = o.model ? modelCall(o.model, o.tools ?? [], name, args) : undefined;
          if (fromModel) {
            reply({ result: { content: [{ type: "text", text: typeof fromModel.body === "string" ? fromModel.body : JSON.stringify(fromModel.body) }], ...(fromModel.isError ? { isError: true } : {}) } });
            continue;
          }
          try {
            const v = o.onCall ? o.onCall(name, args) : { echo: args, tool: name };
            reply({ result: { content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] } });
          } catch (err) {
            reply({ result: { content: [{ type: "text", text: JSON.stringify({ error_code: "revit_busy", message: err instanceof Error ? err.message : String(err), nothing_ran: true }) }], isError: true } });
          }
        } else reply({ error: { code: -32601, error_code: "unknown_method", message: `Unknown method: ${req.method}` } });
      }
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    setToken: (t: string) => {
      o.token = t;
    },
    calls,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** A free range of `n` ports on 127.0.0.1 (best effort: probed now, used right after). */
export async function freePorts(n: number): Promise<{ min: number; max: number }> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const min = 20000 + Math.floor(Math.random() * 30000);
    const ok = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        new Promise<boolean>((resolve) => {
          const s = net.createServer();
          s.once("error", () => resolve(false));
          s.listen(min + i, "127.0.0.1", () => s.close(() => resolve(true)));
        }),
      ),
    );
    if (ok.every(Boolean)) return { min, max: min + n - 1 };
  }
  throw new Error("no free port range");
}
