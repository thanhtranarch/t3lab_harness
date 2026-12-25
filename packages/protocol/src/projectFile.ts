/**
 * The project file (roadmap F03, B.7.4 L3, idea I6): `.t3lab/project.json` in the project's folder,
 * shared by the team through the folder. It holds the settings the team agrees on: the default
 * discipline, the sheet and view naming rules, which checks run, and the default agent preset.
 *
 * Settings resolve in a fixed order: project file, then the user's own setting, then the default.
 * The IT policy still caps everything: the file carries no permission, tool rule, auto-approve,
 * MCP server or script, and a key of that kind is ignored with a warning (`FORBIDDEN_PROJECT_KEYS`).
 * It chooses among things that already exist (a discipline, a saved agent preset); it never
 * defines tools or widens what an agent may do.
 */
import { z } from "zod";
import type { CheckDef } from "./checks.js";
import { featureById, isFeatureId, type FeatureId } from "./features.js";
import { CdeSettingsSchema, ContainerNamingSchema } from "./naming.js";

export const PROJECT_FILE_DIR = ".t3lab";
export const PROJECT_FILE_NAME = "project.json";
export const PROJECT_FILE_PATH = `${PROJECT_FILE_DIR}/${PROJECT_FILE_NAME}`;
/** A project file larger than this is not read. */
export const PROJECT_FILE_MAX_BYTES = 256 * 1024;

const regex = z
  .string()
  .min(1)
  .max(500)
  .refine((s) => {
    try {
      new RegExp(s);
      return true;
    } catch {
      return false;
    }
  }, "Not a valid regular expression");

/** A naming rule: names (sheet numbers, or view names) must match the pattern. */
export const NamingRuleSchema = z.object({
  pattern: regex,
  /** Shown to the team next to the rule, for example "A101 or A-101". */
  example: z.string().trim().max(120).optional(),
});
export type NamingRule = z.infer<typeof NamingRuleSchema>;

const Id = z.string().trim().min(1).max(100);

/** A person (Entra object id or username) or an Entra group id. Case does not matter. */
const People = z.array(z.string().trim().toLowerCase().min(1).max(320)).max(1000).default([]);

/**
 * The people of one project (roadmap/aj-roles.md AJ.7, RL07). A project role only narrows the team role
 * (narrowByProject in roles.ts). Group ids are kept and match once RL06 reads the account's groups.
 * `applyNeeds: "lead"` is what Ask lead (RL09) will act on; nothing is held back by it yet.
 */
export const ProjectPeopleSchema = z.object({ leads: People, viewers: People, applyNeeds: z.enum(["self", "lead"]).default("self") });
export type ProjectPeople = z.infer<typeof ProjectPeopleSchema>;

export const ProjectFileSchema = z.object({
  version: z.literal(1).default(1),
  /** Id of a discipline profile (`arc`, `cns`, `mep`, `prefab` or one the office added). */
  discipline: z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/, "lower-case letters, digits and -, at most 24").optional(),
  naming: z
    .object({
      sheets: NamingRuleSchema.optional(),
      views: NamingRuleSchema.optional(),
      /** Information container naming (files, exports, sheets as deliverables): ordered fields and a separator (BK10). */
      containers: ContainerNamingSchema.optional(),
    })
    .optional(),
  /** CDE states of the project's folders, status codes and revision formats (BK11). T3Lab never writes to a Published or Archived file. */
  cde: CdeSettingsSchema.optional(),
  /** Check ids to switch on or off for this project, on top of the user's checks. */
  checks: z.object({ enable: z.array(Id).max(100).default([]), disable: z.array(Id).max(100).default([]) }).optional(),
  /** Id of a saved agent preset. */
  agentPreset: Id.optional(),
  /** Feature ids turned off for this project (FT11). It only narrows; ids this version does not apply are kept. */
  features: z.object({ disable: z.array(Id).max(100).default([]) }).optional(),
  /**
   * The BIM assistant's zones (roadmap AB.3: tree, aliases, disciplines, packages, milestones). Kept as
   * plain JSON here; @t3lab/assistant-core `parseZones` reads and checks it (and drops personal keys).
   */
  zones: z.record(z.string(), z.unknown()).optional(),
  /** Who leads and who only views this project (RL07). */
  people: ProjectPeopleSchema.optional(),
});
export type ProjectFile = z.infer<typeof ProjectFileSchema>;
export type ProjectFileInput = z.input<typeof ProjectFileSchema>;

/** Keys that mean permissions or tools. They are never read from a project file (the IT policy and the user decide those). */
export const FORBIDDEN_PROJECT_KEYS = [
  "permissions", "permission", "permissionmode", "mode", "rules", "toolrules", "tools", "allow", "deny", "autoapprove", "autoapproval",
  "approve", "bypass", "policy", "itpolicy", "mcp", "mcpservers", "servers", "scripts", "hooks", "env", "commands", "command", "usertools",
];

const KNOWN_KEYS = new Set(["version", "discipline", "naming", "checks", "agentPreset", "zones", "sheets", "views", "pattern", "example", "enable", "disable", "containers", "cde", "people", "leads", "viewers", "applyNeeds", "features"]);
/** Blocks with their own checker: their inner keys are not walked here (assistant-core `parseZones` checks `zones`). */
const OWN_CHECKER = new Set(["zones"]);
/** Keys whose content the schema checks in full (they hold names the team chooses, such as table ids), so the key walk stops there. */
const OPAQUE_KEYS = new Set(["containers", "cde"]);

function walkKeys(v: unknown, path: string, out: { forbidden: string[]; unknown: string[] }): void {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(v)) return v.forEach((x, i) => walkKeys(x, `${path}[${i}]`, out));
  for (const [k, child] of Object.entries(v)) {
    const p = path ? `${path}.${k}` : k;
    if (FORBIDDEN_PROJECT_KEYS.includes(k.toLowerCase())) out.forbidden.push(p);
    else if (!KNOWN_KEYS.has(k)) out.unknown.push(p);
    else if (!(path === "" && OWN_CHECKER.has(k)) && !OPAQUE_KEYS.has(k)) walkKeys(child, p, out);
  }
}

/**
 * Whether a project can turn this feature off (FT11): a `projectScoped` one that the Core applies per
 * project, which today is the assistant with its parts and sources, and schedules. The Updates tab is
 * drawn by the app alone, so it is not one yet.
 */
export function isProjectSwitch(id: string): id is FeatureId {
  return isFeatureId(id) && featureById(id).projectScoped && id !== "assistant.updates" && (id === "schedules" || id === "assistant" || id.startsWith("assistant."));
}

/** Whether a project's off list turns a feature off: itself or a parent. */
export function offInProject(id: FeatureId, disable: readonly string[] | undefined): boolean {
  for (let x: FeatureId | undefined = id; x; x = featureById(x).needs) if (featureById(x).projectScoped && disable?.includes(x)) return true;
  return false;
}

export type ProjectFileParse = { ok: true; file: ProjectFile; warnings: string[] } | { ok: false; errors: string[] };

/** Reads the text of a project file. Never throws: a bad file gives errors, and a forbidden or unknown key gives a warning and is dropped. */
export function parseProjectFile(text: string): ProjectFileParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, errors: ["The file must hold one JSON object."] };
  const keys = { forbidden: [] as string[], unknown: [] as string[] };
  walkKeys(raw, "", keys);
  const r = ProjectFileSchema.safeParse(raw);
  if (!r.success) return { ok: false, errors: r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`) };
  const warnings = [
    ...keys.forbidden.map((k) => `"${k}" is ignored: a project file never sets permissions, tools or scripts.`),
    ...keys.unknown.map((k) => `"${k}" is not a project setting and is ignored.`),
    ...(r.data.features?.disable ?? []).filter((id) => !isProjectSwitch(id)).map((id) => `"${id}" in features.disable is not a feature a project can turn off and is ignored.`),
  ];
  return { ok: true, file: r.data, warnings };
}

/** The text written to the folder: stable key order, two-space indent, a final newline. */
export function serializeProjectFile(file: ProjectFileInput): string {
  const f = ProjectFileSchema.parse(file);
  const out: Record<string, unknown> = { version: 1 };
  if (f.discipline) out.discipline = f.discipline;
  if (f.naming && (f.naming.sheets || f.naming.views || f.naming.containers)) out.naming = f.naming;
  if (f.checks && (f.checks.enable.length || f.checks.disable.length)) out.checks = f.checks;
  if (f.agentPreset) out.agentPreset = f.agentPreset;
  if (f.features?.disable.length) out.features = f.features;
  if (f.zones && Object.keys(f.zones).length) out.zones = f.zones;
  if (f.cde && (f.cde.folders.length || f.cde.statusCodes?.length || f.cde.revisions || f.cde.statusField || f.cde.revisionField)) out.cde = f.cde;
  if (f.people && (f.people.leads.length || f.people.viewers.length || f.people.applyNeeds === "lead")) out.people = f.people;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Where a resolved value comes from. */
export type SettingSource = "project" | "user" | "default";
export interface Sourced<T> {
  value: T;
  source: SettingSource;
}

/** The user's own settings that the project file can override (ui.json). */
export interface UserProjectDefaults {
  discipline?: string | undefined;
  agentPreset?: string | undefined;
}

export interface ResolvedCheck {
  id: string;
  name: string;
  enabled: boolean;
  source: SettingSource;
}

export interface ResolvedProjectSettings {
  discipline: Sourced<string | null>;
  agentPreset: Sourced<string | null>;
  sheetNaming: Sourced<NamingRule | null>;
  viewNaming: Sourced<NamingRule | null>;
  checks: ResolvedCheck[];
}

/** Check ids the naming rules add (so the panel and the checks agree). */
export const PROJECT_SHEET_CHECK_ID = "project-sheet-naming";
export const PROJECT_VIEW_CHECK_ID = "project-view-naming";

/** The naming checks a project file asks for. They only read names; they never change the model. */
export function namingChecks(file: ProjectFile | undefined): CheckDef[] {
  const out: CheckDef[] = [];
  const n = file?.naming;
  if (n?.sheets) out.push({ id: PROJECT_SHEET_CHECK_ID, name: "Sheet numbers follow the project rule", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: n.sheets.pattern, scope: "changed" });
  if (n?.views) out.push({ id: PROJECT_VIEW_CHECK_ID, name: "View names follow the project rule", enabled: true, kind: "revit_naming", target: "views", field: "name", pattern: n.views.pattern, scope: "changed" });
  return out;
}

/** The user's checks with the project file applied: enable/disable by id, plus the naming checks. */
export function applyProjectChecks(base: CheckDef[], file: ProjectFile | undefined): CheckDef[] {
  if (!file) return base;
  const on = new Set(file.checks?.enable ?? []);
  const off = new Set(file.checks?.disable ?? []);
  const list = base.map((c) => (off.has(c.id) ? { ...c, enabled: false } : on.has(c.id) ? { ...c, enabled: true } : c));
  const named = namingChecks(file).filter((n) => !list.some((c) => c.id === n.id));
  return [...list, ...named.map((n) => (off.has(n.id) ? { ...n, enabled: false } : n))];
}

/** The fixed order: project file, user setting, default. `checksAreDefault` is true when the user has no checks of their own. */
export function resolveProjectSettings(file: ProjectFile | undefined, user: UserProjectDefaults, userChecks: CheckDef[], checksAreDefault: boolean): ResolvedProjectSettings {
  const pick = <T>(project: T | undefined, own: T | undefined): Sourced<T | null> =>
    project !== undefined ? { value: project, source: "project" } : own !== undefined ? { value: own, source: "user" } : { value: null, source: "default" };
  const on = new Set(file?.checks?.enable ?? []);
  const off = new Set(file?.checks?.disable ?? []);
  const fromBase: SettingSource = checksAreDefault ? "default" : "user";
  const checks: ResolvedCheck[] = userChecks.map((c) => {
    const touched = on.has(c.id) || off.has(c.id);
    return { id: c.id, name: c.name, enabled: off.has(c.id) ? false : on.has(c.id) ? true : c.enabled, source: touched ? "project" : fromBase };
  });
  for (const n of namingChecks(file)) if (!checks.some((c) => c.id === n.id)) checks.push({ id: n.id, name: n.name, enabled: !off.has(n.id), source: "project" });
  return {
    discipline: pick(file?.discipline, user.discipline),
    agentPreset: pick(file?.agentPreset, user.agentPreset),
    sheetNaming: pick(file?.naming?.sheets, undefined),
    viewNaming: pick(file?.naming?.views, undefined),
    checks,
  };
}

export type ProjectFileStatus = "no_folder" | "none" | "ok" | "error";

export interface ProjectFileState {
  status: ProjectFileStatus;
  /** The absolute path of the file when the project has a folder. */
  path: string | null;
  /** The parsed file when status is "ok". */
  file?: ProjectFile;
  errors: string[];
  warnings: string[];
  resolved: ResolvedProjectSettings;
}

export const ProjectFileRequestSchemas = {
  "projectFile.get": z.object({ projectId: z.string().min(1).max(100) }),
  /** Writes the file into the project's folder. Only from the person's click in the project menu; never silently. */
  "projectFile.write": z.object({
    projectId: z.string().min(1).max(100),
    file: ProjectFileSchema,
    /** Required to replace a file that exists but does not parse. */
    replaceInvalid: z.boolean().optional(),
  }),
};

export interface ProjectFileResults {
  "projectFile.get": ProjectFileState;
  "projectFile.write": ProjectFileState;
}
