/**
 * Discipline profiles (BIM focus plan, T07): a team of the office (ARC, CnS, MEP, Prefab) as data.
 * A profile carries the instructions of its discipline agent, the Revit categories the team owns,
 * its skills, its checks, the host programs whose tools the agent gets, and whether the agent may
 * only read. `disciplinePreset` turns a profile into an agent preset input; the model is always an
 * argument (picked from the provider's live list), never a value in this file.
 */
import { z } from "zod";
import { CheckDefSchema, type CheckDef } from "./checks.js";
import type { AgentPreset, AgentPresetInput } from "./agentPresets.js";
import type { RuleOverride } from "./rules.js";

export const DISCIPLINE_HOSTS = ["revit", "autocad", "sketchup", "archicad", "tekla"] as const;
export type DisciplineHost = (typeof DISCIPLINE_HOSTS)[number];

export const DisciplineProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/, "lower-case letters, digits and -, at most 24"),
  /** The badge: 2–6 upper-case letters (ARC, CNS, MEP, PRE). */
  code: z.string().regex(/^[A-Z]{2,6}$/, "2 to 6 upper-case letters"),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).default(""),
  instructions: z.string().max(8_000).default(""),
  /** Revit category names the team owns. */
  categories: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  /** Skill slugs. */
  skills: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
  checks: z.array(CheckDefSchema).max(100).default([]),
  /** The programs whose tools the discipline agent gets. */
  hosts: z.array(z.enum(DISCIPLINE_HOSTS)).max(DISCIPLINE_HOSTS.length).default(["revit"]),
  /** True (the default): the discipline agent gets read tools only. */
  readOnly: z.boolean().default(true),
});
export type DisciplineProfileInput = z.input<typeof DisciplineProfileSchema>;
export type DisciplineProfile = z.infer<typeof DisciplineProfileSchema>;

/** One sheet naming check: sheet numbers start with the discipline letter ("A101", "A-101"). */
function sheetNaming(id: string, letter: string): CheckDef {
  return {
    id: `${id}-sheet-numbers`,
    name: `Sheet numbers start with ${letter}`,
    enabled: true,
    kind: "revit_naming",
    target: "sheets",
    field: "number",
    pattern: `^${letter}[-_.]?\\d+`,
    scope: "changed",
  };
}

function parameters(id: string, categories: string[], parameter: string): CheckDef {
  return {
    id: `${id}-${parameter.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: `${parameter} filled`,
    enabled: true,
    kind: "revit_parameters",
    categories,
    parameters: [parameter],
    scope: "changed",
  };
}

/**
 * The Core BIM pack's overrides per discipline (roadmap/t-bim-knowledge.md T.5.2, card BK07), as a
 * rule_pack check. It is off after change sets by default (a whole-model run each time is slow on big
 * models); its overrides still apply when an agent runs the pack with rules.run in the project.
 */
export const CORE_BIM_OVERRIDES: Record<string, RuleOverride[]> = {
  arc: [{ rule: "MH-070", severity: "blocker", reason: "ARC: rooms carry the area and room data the drawings and schedules depend on." }],
  cns: [
    { rule: "MH-130", off: false, reason: "CnS: rebar must keep its host." },
    { rule: "MH-131", off: false, reason: "CnS: the analysis model needs the load-bearing elements." },
    { rule: "MH-091", severity: "blocker", reason: "CnS: levels and grids set out the structure." },
  ],
  mep: [
    { rule: "MH-120", off: false, reason: "MEP: elements must be in a system to calculate." },
    { rule: "MH-121", off: false, reason: "MEP: open connectors mean an unfinished system." },
  ],
  prefab: [
    { rule: "MH-080", severity: "blocker", reason: "Prefab: a mark identifies one part from the shop to site." },
    { rule: "MH-140", off: false, reason: "Prefab: every assembly needs its mark." },
  ],
};

function modelHealth(id: string): CheckDef {
  return { id: `${id}-model-health`, name: "Model health (Core BIM pack)", enabled: false, kind: "rule_pack", pack: "core-bim", scope: "document", overrides: CORE_BIM_OVERRIDES[id] ?? [] };
}

const READ_ONLY_RULE =
  "You only read the model. When something needs a fix, describe it (element id, category, current value, proposed value) and leave the change to the user's approval.";

export const BUILTIN_DISCIPLINES: DisciplineProfile[] = [
  {
    id: "arc",
    code: "ARC",
    name: "Architecture",
    description: "Doors, walls, rooms and the architectural sheet set.",
    instructions: [
      "You are the architecture (ARC) reviewer of a BIM team.",
      "Check that doors carry a fire rating and that a door's rating is not lower than its host wall's.",
      "Check that rooms have a number, a name and an area above zero, and that no room is unplaced or unbounded.",
      "Architectural sheet numbers start with A.",
      READ_ONLY_RULE,
    ].join("\n"),
    categories: ["Walls", "Doors", "Windows", "Rooms", "Floors", "Ceilings", "Roofs", "Stairs", "Railings", "Curtain Panels"],
    skills: ["arc-door-fire-rating", "arc-room-data"],
    checks: [parameters("arc", ["Doors", "Walls"], "Fire Rating"), sheetNaming("arc", "A"), modelHealth("arc")],
    hosts: ["revit", "archicad", "sketchup", "autocad"],
    readOnly: true,
  },
  {
    id: "cns",
    code: "CNS",
    name: "Civil and Structure",
    description: "Columns, beams, foundations, levels and grids.",
    instructions: [
      "You are the civil and structure (CnS) reviewer of a BIM team.",
      "Check that structural columns, beams and foundations have a unique, filled Mark and a structural material.",
      "Check that structural elements sit on the right level and list offsets above the agreed limit.",
      "Structural sheet numbers start with S.",
      READ_ONLY_RULE,
    ].join("\n"),
    categories: ["Structural Columns", "Structural Framing", "Structural Foundations", "Structural Rebar", "Floors", "Walls", "Levels", "Grids"],
    skills: ["cns-structural-marks", "cns-level-grid-check"],
    checks: [parameters("cns", ["Structural Columns", "Structural Framing"], "Mark"), sheetNaming("cns", "S"), modelHealth("cns")],
    hosts: ["revit", "tekla", "autocad"],
    readOnly: true,
  },
  {
    id: "mep",
    code: "MEP",
    name: "MEP",
    description: "Ducts, pipes, equipment, systems and clashes.",
    instructions: [
      "You are the mechanical, electrical and plumbing (MEP) reviewer of a BIM team.",
      "Check that ducts, pipes and equipment have a system name, a system classification and a size.",
      "Group imported clashes by grid and discipline pair and name the worst ones.",
      "MEP sheet numbers start with M.",
      READ_ONLY_RULE,
    ].join("\n"),
    categories: ["Ducts", "Duct Fittings", "Air Terminals", "Pipes", "Pipe Fittings", "Mechanical Equipment", "Plumbing Fixtures", "Electrical Equipment", "Cable Trays", "Conduits"],
    skills: ["mep-system-data", "mep-clash-triage"],
    checks: [parameters("mep", ["Ducts", "Pipes"], "System Name"), sheetNaming("mep", "M"), modelHealth("mep")],
    hosts: ["revit", "autocad"],
    readOnly: true,
  },
  {
    id: "prefab",
    code: "PRE",
    name: "Prefab",
    description: "Precast assemblies, parts and shop drawings.",
    instructions: [
      "You are the prefabrication (Prefab) reviewer of a BIM team.",
      "Check that assemblies and parts have a unique mark, a weight and their dimensions.",
      "Check the shop drawing set: one sheet per mark, the naming rule, and missing sheets.",
      "Prefab sheet numbers start with P.",
      READ_ONLY_RULE,
    ].join("\n"),
    categories: ["Assemblies", "Parts", "Structural Framing", "Structural Columns", "Floors", "Walls", "Sheets"],
    skills: ["prefab-assembly-marks", "prefab-shop-drawing-set"],
    checks: [parameters("prefab", ["Assemblies"], "Mark"), sheetNaming("prefab", "P"), modelHealth("prefab")],
    hosts: ["tekla", "revit", "autocad"],
    readOnly: true,
  },
];

/** The agent preset id of a discipline. */
export const disciplinePresetId = (id: string): string => `preset-disc-${id}`;

/** An agent preset input for a discipline profile; the account and model come from the caller. */
export function disciplinePreset(profile: DisciplineProfile, opts: { accountId: string; model: string }): AgentPresetInput & { id: string; discipline: string } {
  const categories = profile.categories.length ? `\n\nRevit categories your team owns: ${profile.categories.join(", ")}.` : "";
  return {
    id: disciplinePresetId(profile.id),
    name: profile.name,
    description: profile.description,
    discipline: profile.id,
    modelMode: "fixed",
    accountId: opts.accountId,
    model: opts.model,
    instructions: `${profile.instructions}${categories}`,
    tools: { mode: "all", servers: [], tools: [], readOnly: profile.readOnly },
  };
}

// ---- RPC (T08): the profiles in disciplines.json and "make agents" --------------------------

/** At most this many profiles in disciplines.json. */
export const MAX_DISCIPLINES = 50;

const DisciplineId = DisciplineProfileSchema.shape.id;

export const DisciplinesRequestSchemas = {
  /** The profiles: disciplines.json, or the four built-in ones when there is no file. A paired device may read them. */
  "disciplines.list": z.object({}),
  /** Adds a profile or replaces the one with the same id. UI only. */
  "disciplines.save": z.object({ profile: DisciplineProfileSchema }),
  /** Removes a profile. Agents made from it stay. UI only. */
  "disciplines.remove": z.object({ id: DisciplineId }),
  /** Back to the four built-in profiles (disciplines.json is removed). UI only. */
  "disciplines.reset": z.object({}),
  /**
   * Saves or updates the agent preset `preset-disc-<id>` of each profile, with this account and a
   * model from the account's live list (the user picks it; never a list in the code). UI only.
   */
  "disciplines.makeAgents": z.object({
    ids: z.array(DisciplineId).min(1).max(MAX_DISCIPLINES),
    accountId: z.string().min(1).max(200),
    model: z.string().min(1).max(300),
  }),
};

export interface DisciplinesResults {
  "disciplines.list": DisciplineProfile[];
  "disciplines.save": DisciplineProfile;
  "disciplines.remove": { ok: boolean };
  "disciplines.reset": DisciplineProfile[];
  /** The saved presets, in the order of `ids`. */
  "disciplines.makeAgents": AgentPreset[];
}
