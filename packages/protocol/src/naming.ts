/**
 * Information container naming and CDE states (roadmap/t-bim-knowledge.md T.6.1–T.6.3, cards BK10, BK11).
 *
 * A project names its files, sheets and exports as ordered fields with a separator. Each field is a
 * fixed list, a code table, a pattern or a number of digits (NameFieldSchema, rules.ts). The template
 * lives in the project file (`naming.containers`), so the team shares and edits it.
 *
 * The default template has the seven fields commonly used with ISO 19650 naming (project,
 * originator, functional breakdown, spatial breakdown, form, discipline, number). It holds patterns
 * only, no code lists: the code lists of the UK National Annex are BSI's (paid), so a project adds its
 * own codes from its BEP. Nothing here is copied from a standard.
 *
 * CDE states: a folder of the project maps to WIP, Shared, Published or Archived. T3Lab does not
 * become a CDE; it reads the state from the folder and never writes to a Published or Archived file.
 */
import { z } from "zod";
import { NameFieldSchema } from "./rules.js";
import { CDE_STATES, type CdeState } from "./packs.js";

const TABLE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

export const ContainerNamingSchema = z
  .object({
    separator: z.string().min(1).max(5),
    fields: z.array(NameFieldSchema).min(1).max(20),
    /** Code tables the fields of type "table" name: code → (optional) meaning is kept as "CODE" or "CODE: meaning". */
    tables: z.record(z.string().regex(TABLE_ID), z.array(z.string().min(1).max(200)).max(5000)).optional(),
    /** Shown next to the rule, e.g. "RVO-T3L-ZZ-02-DR-A-0102". */
    example: z.string().max(200).optional(),
  })
  .strict()
  .superRefine((t, ctx) => {
    t.fields.forEach((f, i) => {
      if (f.type === "table" && !t.tables?.[f.table]) ctx.addIssue({ code: "custom", path: ["fields", i, "table"], message: `Table "${f.table}" is not in the template` });
    });
  });
export type ContainerNaming = z.infer<typeof ContainerNamingSchema>;

/** The code of a table entry ("DR: drawing" → "DR"). */
export const tableCode = (entry: string): string => entry.split(":")[0]!.trim();

/** Our default template (patterns only; a project adds its code lists). */
export const DEFAULT_CONTAINER_NAMING: ContainerNaming = {
  separator: "-",
  fields: [
    { name: "Project", type: "pattern", pattern: "^[A-Z0-9]{2,6}$" },
    { name: "Originator", type: "pattern", pattern: "^[A-Z0-9]{3,6}$" },
    { name: "Functional breakdown", type: "pattern", pattern: "^[A-Z0-9]{2}$" },
    { name: "Spatial breakdown", type: "pattern", pattern: "^[A-Z0-9]{2}$" },
    { name: "Form", type: "pattern", pattern: "^[A-Z0-9]{2}$" },
    { name: "Discipline", type: "pattern", pattern: "^[A-Z]{1,2}$" },
    { name: "Number", type: "number", digits: 4 },
  ],
  example: "RVO-T3L-ZZ-02-DR-A-0102",
};

/** A folder of the project (relative, "/" separators) and its CDE state. The longest matching folder wins. */
export const CdeFolderSchema = z
  .object({
    folder: z.string().trim().min(1).max(300).refine((f) => !/(^|[\\/])\.\.([\\/]|$)/.test(f) && !/^([A-Za-z]:|[\\/])/.test(f), "A folder inside the project, relative"),
    state: z.enum(CDE_STATES),
  })
  .strict();

const regex = z.string().min(1).max(300).refine((s) => {
  try {
    new RegExp(s, "u");
    return true;
  } catch {
    return false;
  }
}, "Not a valid regular expression");

export const CdeSettingsSchema = z
  .object({
    folders: z.array(CdeFolderSchema).max(50).default([]),
    /** The project's status (suitability) codes and the state each belongs to. No codes are built in. */
    statusCodes: z.array(z.object({ code: z.string().trim().min(1).max(10), state: z.enum(CDE_STATES), description: z.string().max(200).optional() }).strict()).max(50).optional(),
    /** The revision format each state allows, as a regular expression (e.g. a "P" revision only before Published). */
    revisions: z.object({ wip: regex.optional(), shared: regex.optional(), published: regex.optional(), archived: regex.optional() }).strict().optional(),
    /** The container naming field that holds the status code, and the one that holds the revision, when the names carry them. */
    statusField: z.string().max(60).optional(),
    revisionField: z.string().max(60).optional(),
  })
  .strict();
export type CdeSettings = z.infer<typeof CdeSettingsSchema>;

/** The state of a path (relative to the project, "/" separators) from the folder map; undefined when no folder maps it. */
export function cdeStateOf(relPath: string, folders: readonly { folder: string; state: CdeState }[]): { state: CdeState; folder: string } | undefined {
  const p = relPath.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  let best: { state: CdeState; folder: string } | undefined;
  for (const f of folders) {
    const dir = f.folder.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
    if ((p === dir || p.startsWith(`${dir}/`)) && (!best || dir.length > best.folder.length)) best = { state: f.state, folder: dir };
  }
  return best;
}

/** States whose files T3Lab never writes. */
export const CDE_LOCKED_STATES: readonly CdeState[] = ["published", "archived"];

export const CDE_STATE_LABEL: Record<CdeState, string> = { wip: "Work in progress", shared: "Shared", published: "Published", archived: "Archived" };
