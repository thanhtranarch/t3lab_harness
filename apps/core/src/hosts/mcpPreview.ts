/**
 * Review before apply over MCP (Appendix K, K.3 and K.5 item 4): SketchUp, Archicad and Tekla are
 * reached through their T3Lab catalogue bridges (stdio MCP servers), not over a wire of our own.
 *
 * - The bridge says it can preview in the result of its status tool (`health` or `get_status`):
 *   `capabilities: ["dry_run"]` (K.3 rule 1). Without that, the Harness never sends `dry_run` or
 *   `preview_token`: an old host part would take them as nothing and write (K.3 rule 3).
 * - A write tool whose inputSchema lists `preview_token` is staged: the call is sent with
 *   `dry_run: true`, its change list becomes a change set, and Apply sends the same arguments with
 *   the token over the same MCP connection. The answers are parsed as for Revit (preview.ts).
 *
 * Only the servers below get this. Revit and AutoCAD previews go over their own wire (hosts/tools.ts).
 */
import { HOST_DRAWING_SERVERS, type ChangeSetTarget, type RevitDocumentRef } from "@t3lab/protocol";
import type { WireCallResult } from "./client.js";

/** A host bridge whose write tools can be previewed over MCP: the change set target and the program's name. */
export interface McpPreviewHost {
  target: Exclude<ChangeSetTarget, "files" | "revit" | "autocad" | "issues">;
  app: string;
}

const HOSTS: Record<string, McpPreviewHost> = {
  "t3lab-sketchup": { target: "sketchup", app: "SketchUp" },
  "t3lab-archicad": { target: "archicad", app: "Archicad" },
  "t3lab-tekla": { target: "tekla", app: "Tekla Structures" },
};

/** The bridge an MCP server id names, when it is one of the T3Lab host bridges that preview over MCP. */
export function mcpPreviewHost(serverId: string): McpPreviewHost | undefined {
  // Never a server outside the T3Lab host bridges, whatever its id table says (K.5 item 4).
  if (!(HOST_DRAWING_SERVERS as readonly string[]).includes(serverId)) return undefined;
  return Object.prototype.hasOwnProperty.call(HOSTS, serverId) ? HOSTS[serverId] : undefined;
}

/** The program's name for a change set target (messages). */
export function hostAppName(target: ChangeSetTarget): string {
  if (target === "revit") return "Revit";
  if (target === "autocad") return "AutoCAD";
  if (target === "files") return "files";
  return Object.values(HOSTS).find((h) => h.target === target)?.app ?? target;
}

/** The bridge's status tools, in the order they are tried (`health` first, as on the wire). */
export const STATUS_TOOLS = ["health", "get_status"] as const;

/** What the Harness reads from a bridge's status answer. */
export interface McpHostStatus {
  capabilities: string[];
  /** The open model or project, when the bridge names it. */
  document?: { title?: string; path?: string };
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function capsOf(o: Record<string, unknown>): string[] | undefined {
  return Array.isArray(o.capabilities) ? o.capabilities.filter((c): c is string => typeof c === "string") : undefined;
}

function docOf(o: Record<string, unknown>): McpHostStatus["document"] {
  for (const k of ["document", "active_document", "activeDocument", "model", "project"]) {
    const v = o[k];
    const s = text(v);
    if (s) return /[\\/]/.test(s) ? { path: s } : { title: s };
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const d = v as Record<string, unknown>;
      const title = text(d.title) ?? text(d.name);
      const path = text(d.path) ?? text(d.file) ?? text(d.model_path) ?? text(d.project_path);
      if (title || path) return { ...(title ? { title } : {}), ...(path ? { path } : {}) };
    }
  }
  const path = text(o.model_path) ?? text(o.project_path) ?? text(o.path);
  const title = text(o.model_name) ?? text(o.project_name) ?? text(o.title);
  return path || title ? { ...(title ? { title } : {}), ...(path ? { path } : {}) } : undefined;
}

/**
 * The status answer: `capabilities` at the top or in a `health` / `host` object (a bridge that
 * passes on its host part's health), and the open document. Not JSON, or an error: no capabilities.
 * [ASSUMPTION] The document field names: K.4.2–K.4.4 name the keys (model path, project file path,
 * model folder) but not the fields of the status answer; the usual spellings are read.
 */
export function parseHostStatus(r: WireCallResult): McpHostStatus {
  if (r.isError) return { capabilities: [] };
  const raw = (r.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return { capabilities: [] };
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return { capabilities: [] };
  const o = j as Record<string, unknown>;
  const nested = [o.health, o.host].filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
  const caps = [capsOf(o), ...nested.map(capsOf)].flatMap((c) => c ?? []);
  const document = docOf(o) ?? nested.map(docOf).find((d) => d);
  return { capabilities: [...new Set(caps)], ...(document ? { document } : {}) };
}

/**
 * The document a preview over MCP is for. A saved model is known by its path; an unsaved one by its
 * title on this bridge (the server id is the session, so two programs' "Untitled" never share a key).
 */
export function mcpPreviewDocument(serverId: string, host: McpPreviewHost, status: McpHostStatus | undefined): RevitDocumentRef {
  const d = status?.document;
  const path = d?.path;
  const title = d?.title ?? (path ? path.split(/[\\/]/).filter(Boolean).pop() : undefined) ?? `${host.app} model`;
  return { title, ...(path ? { path } : { session: serverId }) };
}
