/**
 * Checks that run after each change set (docs/architecture.md 5.8, 12.2 v1). They are data: a
 * `checks.json` per project in the data folder, edited in the project settings. After Apply (or
 * Apply to a copy) the Core runs the enabled checks that fit the set's target and stores the
 * results on the change set; the run summary shows them as checks.
 */
import { z } from "zod";

interface CheckBase {
  id: string;
  name: string;
  enabled: boolean;
}

/**
 * revit_warnings: Revit's warning count before and after Apply; fails when it grew by more than `maxNew`.
 * revit_naming: names must match a regular expression: sheet numbers or names, view names, or the name
 *   (or a parameter) of elements of one category.
 * revit_parameters: these parameters must not be empty on elements of these categories.
 * json_parse / yaml_parse: files of the set that match the glob must parse.
 * markdown_links: relative links in Markdown files of the set must point to files that exist.
 *
 * Revit checks look at the elements the set changed (`scope: "changed"`, default) or at the whole
 * document (`"document"`).
 */
export type CheckDef =
  | (CheckBase & { kind: "revit_warnings"; maxNew: number })
  | (CheckBase & { kind: "revit_naming"; target: "sheets" | "views" | "category"; category?: string; field: string; pattern: string; scope: "changed" | "document" })
  | (CheckBase & { kind: "revit_parameters"; categories: string[]; parameters: string[]; scope: "changed" | "document" })
  | (CheckBase & { kind: "json_parse"; glob: string })
  | (CheckBase & { kind: "yaml_parse"; glob: string })
  | (CheckBase & { kind: "markdown_links"; glob: string });

export type CheckKind = CheckDef["kind"];

export const CHECK_KIND_LABEL: Record<CheckKind, string> = {
  revit_warnings: "Revit warnings do not grow",
  revit_naming: "Naming rule",
  revit_parameters: "Parameters filled",
  json_parse: "JSON parses",
  yaml_parse: "YAML parses",
  markdown_links: "Markdown links work",
};

/** Which change sets a check is for. */
export const checkTarget = (k: CheckKind): "revit" | "files" => (k.startsWith("revit_") ? "revit" : "files");

const base = { id: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(120), enabled: z.boolean().default(true) };
const regex = z.string().min(1).max(500).refine((s) => {
  try {
    new RegExp(s);
    return true;
  } catch {
    return false;
  }
}, "Not a valid regular expression");

export const CheckDefSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("revit_warnings"), maxNew: z.number().int().min(0).max(100_000).default(0) }),
  z.object({ ...base, kind: z.literal("revit_naming"), target: z.enum(["sheets", "views", "category"]), category: z.string().trim().max(120).optional(), field: z.string().trim().min(1).max(120).default("name"), pattern: regex, scope: z.enum(["changed", "document"]).default("changed") }),
  z.object({ ...base, kind: z.literal("revit_parameters"), categories: z.array(z.string().trim().min(1).max(120)).min(1).max(50), parameters: z.array(z.string().trim().min(1).max(120)).min(1).max(50), scope: z.enum(["changed", "document"]).default("changed") }),
  z.object({ ...base, kind: z.literal("json_parse"), glob: z.string().trim().min(1).max(300).default("**/*.json") }),
  z.object({ ...base, kind: z.literal("yaml_parse"), glob: z.string().trim().min(1).max(300).default("**/*.{yml,yaml}") }),
  z.object({ ...base, kind: z.literal("markdown_links"), glob: z.string().trim().min(1).max(300).default("**/*.md") }),
]);
export const ChecksSchema = z.array(CheckDefSchema).max(100);

/** The checks a new project starts with: the cheap file checks and Revit's warning count. */
export const DEFAULT_CHECKS: CheckDef[] = [
  { id: "revit-warnings", name: "Revit warnings do not grow", enabled: true, kind: "revit_warnings", maxNew: 0 },
  { id: "json", name: "JSON files parse", enabled: true, kind: "json_parse", glob: "**/*.json" },
  { id: "yaml", name: "YAML files parse", enabled: true, kind: "yaml_parse", glob: "**/*.{yml,yaml}" },
  { id: "md-links", name: "Markdown links work", enabled: true, kind: "markdown_links", glob: "**/*.md" },
];

/** One thing a check found: an element, or a file and line. */
export interface CheckFailure {
  message: string;
  elementId?: number;
  /** Revit's UniqueId, and the IFC GUID when known (BCF export). */
  uniqueId?: string;
  ifcGuid?: string;
  category?: string;
  name?: string;
  path?: string;
  line?: number;
}

export interface CheckResult {
  checkId: string;
  name: string;
  kind: CheckKind;
  /** skipped: the check could not run here (e.g. the copy is closed), with the reason in `message`. */
  status: "passed" | "failed" | "error" | "skipped";
  message: string;
  /** At most MAX_CHECK_FAILURES; `failed` is the full count. */
  failures: CheckFailure[];
  failed: number;
  /** How many elements or files it looked at. */
  checked: number;
  /** revit_warnings: counts before and after Apply. */
  before?: number;
  after?: number;
  ranAt: string;
}

export const MAX_CHECK_FAILURES = 200;

/** "Naming rule: 3 of 40 sheets fail" style line for a result. */
export function checkLine(r: CheckResult): string {
  if (r.status === "passed") return `${r.name}: passed${r.checked ? ` (${r.checked} checked)` : ""}`;
  return `${r.name}: ${r.message}`;
}
