/**
 * "Propose zones" in the Core (roadmap/ab-bim-assistant.md AB.3, card BA10): reads, read-only, the
 * Revit levels, scope boxes and worksets through the Revit add-in (which read tools it has is found
 * at run time from its tool list, never assumed) and the first two folder levels of the project,
 * then hands them to assistant-core `proposeZones`. Nothing is saved here: the user edits the tree
 * and presses Save, which calls `saveZones`.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { checkZonesForSave, parseZones, proposeZones, serializeZones, type ProposeLevel, type ZoneProposal, type ZonesBlock } from "@t3lab/assistant-core";
import type { ProjectFileInput, ProjectFileState } from "@t3lab/protocol";
import { resultText, type WireCallResult } from "../hosts/client.js";

/** What the proposal reads of Revit: the add-in's tool names and a read-only call. */
export interface RevitZoneReader {
  tools(): Promise<string[]>;
  call(name: string, args: Record<string, unknown>): Promise<WireCallResult>;
}

/** Read tools tried for each part, in order; only names the add-in lists are called. */
export const REVIT_ZONE_TOOLS = {
  levels: ["list_levels", "get_levels", "list_datums"],
  scopeBoxes: ["list_scope_boxes", "get_scope_boxes"],
  worksets: ["list_worksets", "get_worksets"],
} as const;

type Row = Record<string, unknown>;
const obj = (v: unknown): Row | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : undefined);
const name = (r: Row): string => (typeof r.name === "string" ? r.name : typeof r.Name === "string" ? r.Name : "").trim();

function json(r: WireCallResult): unknown {
  try {
    return JSON.parse(resultText(r));
  } catch {
    return undefined;
  }
}

/** The rows of a list answer, whatever key the add-in version puts them under. */
function rows(v: unknown, keys: readonly string[]): Row[] {
  if (Array.isArray(v)) return v.map(obj).filter((x): x is Row => !!x);
  const o = obj(v);
  if (!o) return [];
  for (const k of keys) if (Array.isArray(o[k])) return (o[k] as unknown[]).map(obj).filter((x): x is Row => !!x);
  return [];
}

export function levelsFrom(v: unknown): ProposeLevel[] {
  return rows(v, ["levels", "Levels", "items"])
    .map((r) => {
      const e = [r.elevation, r.Elevation, r.elevation_mm, r.elevation_ft].find((x) => typeof x === "number" && Number.isFinite(x));
      return { name: name(r), ...(typeof e === "number" ? { elevation: e } : {}) };
    })
    .filter((l) => l.name);
}

export function namesFrom(v: unknown, keys: readonly string[]): string[] {
  return rows(v, keys).map(name).filter(Boolean);
}

/** The first two folder levels of the project folder (no files, no hidden or Harness folders). */
export function projectFolders(root: string, max = 200): string[] {
  const out: string[] = [];
  const list = (dir: string) => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && !d.name.startsWith("~"));
    } catch {
      return [];
    }
  };
  for (const a of list(root)) {
    if (out.length >= max) break;
    out.push(a.name);
    for (const b of list(join(root, a.name))) {
      if (out.length >= max) break;
      out.push(`${a.name}/${b.name}`);
    }
  }
  return out;
}

export interface ProposeZonesResult extends ZoneProposal {
  /** What was read: `revit` when the add-in answered, `folder` when the folder was read. */
  read: { revit: boolean; folder: boolean; tools: string[] };
  /** Why Revit gave nothing ("Revit is not open"), when it did not. */
  revitNote?: string;
}

/** Reads Revit and the folder (read-only) and proposes a tree on top of `existing`. Saves nothing. */
export async function readAndPropose(o: { revit?: RevitZoneReader; folder?: string | null; existing?: ZonesBlock }): Promise<ProposeZonesResult> {
  let levels: ProposeLevel[] = [];
  let scopeBoxes: string[] = [];
  let worksets: string[] = [];
  const used: string[] = [];
  let revitNote: string | undefined;
  let revit = false;
  if (o.revit) {
    try {
      const names = new Set(await o.revit.tools());
      const first = async (cands: readonly string[]) => {
        for (const c of cands) {
          if (!names.has(c)) continue;
          const r = await o.revit!.call(c, {});
          if (r.isError) continue;
          used.push(c);
          return json(r);
        }
        return undefined;
      };
      levels = levelsFrom(await first(REVIT_ZONE_TOOLS.levels));
      scopeBoxes = namesFrom(await first(REVIT_ZONE_TOOLS.scopeBoxes), ["scope_boxes", "scopeBoxes", "items"]);
      worksets = namesFrom(await first(REVIT_ZONE_TOOLS.worksets), ["worksets", "Worksets", "items"]);
      revit = used.length > 0;
      if (!revit) revitNote = "The Revit add-in has no read tool for levels, scope boxes or worksets.";
    } catch (err) {
      revitNote = `Revit did not answer: ${err instanceof Error ? err.message : String(err)}`;
    }
  } else revitNote = "Revit is not connected.";
  const folders = o.folder ? projectFolders(o.folder) : [];
  const p = proposeZones({ levels, scopeBoxes, worksets, folders, ...(o.existing ? { existing: o.existing } : {}) });
  return { ...p, read: { revit, folder: !!o.folder, tools: used }, ...(revitNote ? { revitNote } : {}) };
}

/** The zones block of a project file state (empty when there is none or it has errors). */
export function zonesOfState(state: Pick<ProjectFileState, "file">): ZonesBlock {
  const p = parseZones(state.file?.zones);
  return p.ok ? p.zones : { tree: [], disciplines: [], packages: [], milestones: [] };
}

/**
 * Saves a zones block into the project file, keeping every other setting of the file. Only from the
 * user's Save: the caller is the `assistant.zones.save` RPC. Checked first; a block with errors is refused.
 */
export function saveZones(
  file: { state(projectId: string): ProjectFileState; write(projectId: string, input: ProjectFileInput, replaceInvalid?: boolean): ProjectFileState },
  projectId: string,
  zones: ZonesBlock,
): { state: ProjectFileState; warnings: string[] } {
  const checked = checkZonesForSave(zones);
  if (!checked.ok) throw new ZonesSaveError(checked.errors.join("; "));
  const state = file.state(projectId);
  if (state.status === "error") throw new ZonesSaveError("The project file has errors. Fix it in the project menu first.");
  const input: ProjectFileInput = { ...(state.file ?? { version: 1 }), zones: serializeZones(checked.zones) };
  return { state: file.write(projectId, input), warnings: checked.warnings };
}

export class ZonesSaveError extends Error {
  readonly code = "bad_request" as const;
}
