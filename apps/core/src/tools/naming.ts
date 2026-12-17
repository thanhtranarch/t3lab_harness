/**
 * Naming and CDE tools for agents (cards BK10, BK11), built in and read-only:
 * - `naming.template`: the container naming template and CDE settings this project uses, and where they come from.
 * - `naming.check`: checks names (given, the project's files, or the open model's sheets or views)
 *   field by field against the template, with a suggested fix when only the form is wrong.
 * - `naming.cde`: the project's files by CDE state, with status code and revision problems.
 *
 * None of them changes a name. A rename is the person's choice (or a later write tool, with approval).
 */
import { DEFAULT_CONTAINER_NAMING, type CdeSettings, type ContainerNaming, type ToolServerInfo } from "@t3lab/protocol";
import { z } from "zod";
import { projectFiles, readElementValues, type RevitRead } from "../checks/checks.js";
import { checkContainerName, reviewCde, type NameResult } from "../rules/naming.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/");

/** At most this many names in one answer (the rest are counted). */
export const NAMING_MAX_ROWS = 200;

const CheckSchema = z
  .object({
    names: z.array(z.string().min(1).max(300)).max(2000).optional(),
    source: z.enum(["files", "sheets", "views"]).optional(),
    folder: z.string().max(300).optional(),
    parameter: z.string().min(1).max(120).optional(),
    only_problems: z.boolean().optional(),
  })
  .strict()
  .refine((a) => !!a.names?.length !== !!a.source, "Give either names or source");
const CdeSchema = z.object({ folder: z.string().max(300).optional(), only_problems: z.boolean().optional() }).strict();

export interface NamingToolDeps {
  projectOf: (conversationId: string) => string | null;
  /** The project's container naming template (project file), or undefined for the default. */
  template: (projectId: string) => ContainerNaming | undefined;
  /** The project's CDE settings (project file). */
  cde: (projectId: string) => CdeSettings | undefined;
  /** Reads from the Revit add-in, for sheets and views. */
  revit?: () => RevitRead | undefined;
}

export class NamingToolServer implements ToolServer {
  readonly id = "naming";
  readonly label = "Naming";
  readonly kind = "builtin" as const;

  constructor(private readonly d: NamingToolDeps) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Container naming and CDE states: check names and folders", toolCount: 3 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "template",
        title: "Naming template",
        description: "The information container naming template of this chat's project (fields, separator, code tables, example) and its CDE settings (folder states, status codes, revision forms). Says when the default template is used because the project file has none.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        risk: "read",
      },
      {
        name: "check",
        title: "Check names",
        description:
          "Check names against the project's container naming template, field by field, with a suggested fix when only the form is wrong (case, separators, leading zeros, file extension). Give `names`, or `source`: \"files\" (the project folder, optionally one `folder`), \"sheets\" or \"views\" (the open Revit model; `parameter` picks the value, default Sheet Number for sheets and the name for views). It never renames anything.",
        inputSchema: {
          type: "object",
          properties: {
            names: { type: "array", items: { type: "string" }, description: "Names or file names to check" },
            source: { type: "string", enum: ["files", "sheets", "views"] },
            folder: { type: "string", description: "With source files: only this folder of the project" },
            parameter: { type: "string", description: "With source sheets or views: the parameter that holds the container name" },
            only_problems: { type: "boolean", description: "List only the names that do not fit" },
          },
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
      {
        name: "cde",
        title: "CDE states",
        description:
          "The project's files by CDE state (WIP, Shared, Published, Archived) from the folder map in the project file, with problems: a status code that belongs to another state, a revision without the state's form. T3Lab never writes to a Published or Archived file.",
        inputSchema: {
          type: "object",
          properties: { folder: { type: "string", description: "Only this folder" }, only_problems: { type: "boolean" } },
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    try {
      if (name === "template") return this.templateText(ctx);
      if (name === "check") return await this.check(raw, ctx);
      if (name === "cde") return await this.cde(raw, ctx);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    return fail(`Unknown tool: naming.${name}`);
  }

  private templateOf(ctx: CallContext): { t: ContainerNaming; fromProject: boolean; projectId: string | null } {
    const projectId = this.d.projectOf(ctx.conversationId);
    const own = projectId ? this.d.template(projectId) : undefined;
    return { t: own ?? DEFAULT_CONTAINER_NAMING, fromProject: !!own, projectId };
  }

  private templateText(ctx: CallContext): ToolOutput {
    const { t, fromProject, projectId } = this.templateOf(ctx);
    const cde = projectId ? this.d.cde(projectId) : undefined;
    const lines = [
      fromProject
        ? "Container naming template of this project (project file .t3lab/project.json, naming.containers):"
        : "The project file has no container naming template, so the default is used (fields with patterns only, no code lists; the team adds its own codes from its BEP in naming.containers):",
      `Separator "${t.separator}"${t.example ? `, example ${t.example}` : ""}.`,
      "",
      "| # | field | rule |",
      "|---|---|---|",
      ...t.fields.map((f, i) => `| ${i + 1} | ${cell(f.name)} | ${cell(f.type === "list" ? `one of ${f.values.join(", ")}` : f.type === "table" ? `a code of table ${f.table} (${t.tables?.[f.table]?.length ?? 0} codes)` : f.type === "pattern" ? `matches ${f.pattern}` : `${f.digits} digits`)} |`),
    ];
    if (cde?.folders.length) {
      lines.push("", "CDE folders:", ...cde.folders.map((f) => `- ${f.folder}: ${f.state}`));
      if (cde.statusCodes?.length) lines.push("", "Status codes:", ...cde.statusCodes.map((c) => `- ${c.code}: ${c.state}${c.description ? ` (${c.description})` : ""}`));
    } else lines.push("", "No CDE folder map: every folder is treated as work in progress, and no file is locked.");
    return ok(lines.join("\n"));
  }

  private async check(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = CheckSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; "));
    const a = p.data;
    const { t, fromProject } = this.templateOf(ctx);
    let names: string[] = a.names ?? [];
    let note = "";
    if (a.source === "files") {
      if (!ctx.rootFolder) return fail("This chat's project has no folder, so there are no files to check. Give `names` instead.");
      const prefix = (a.folder ?? "").replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, "");
      const r = await projectFiles(ctx.rootFolder, [prefix ? `${prefix}/**` : "**"], ctx.signal ? { signal: ctx.signal } : {});
      names = r.paths;
      if (r.truncated) note = " (the folder walk stopped at its file limit)";
    } else if (a.source === "sheets" || a.source === "views") {
      const call = this.d.revit?.();
      if (!call) return fail("Revit is not available, so sheets and views cannot be read. Give `names` instead.");
      const sheets = a.source === "sheets";
      const param = a.parameter ?? (sheets ? "Sheet Number" : undefined);
      const els = await readElementValues(call, { key: `naming:${a.source}`, categories: [sheets ? "OST_Sheets" : "OST_Views"], parameters: param ? [param] : [] });
      names = els.map((e) => (param ? (e.values?.[param] ?? "") : (e.name ?? ""))).filter((n): n is string => !!n);
    }
    if (!names.length) return ok("No names to check.");
    const results = names.map((n) => checkContainerName(n, t, { stripExtension: a.source !== "sheets" && a.source !== "views" }));
    return ok(checkText(results, t, fromProject, a.only_problems ?? false) + note);
  }

  private async cde(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = CdeSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => i.message).join("; "));
    const { t, fromProject, projectId } = this.templateOf(ctx);
    const cde = projectId ? this.d.cde(projectId) : undefined;
    if (!cde?.folders.length) return ok("The project file maps no folder to a CDE state (cde.folders in .t3lab/project.json), so there is nothing to check. Add the folders of WIP, Shared, Published and Archived there.");
    if (!ctx.rootFolder) return fail("This chat's project has no folder.");
    const prefix = (p.data.folder ?? "").replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, "");
    const r = await projectFiles(ctx.rootFolder, [prefix ? `${prefix}/**` : "**"], ctx.signal ? { signal: ctx.signal } : {});
    const rows = reviewCde(r.paths, cde, cde.statusField || cde.revisionField ? (fromProject ? t : undefined) : undefined);
    const by = { wip: 0, shared: 0, published: 0, archived: 0, none: 0 };
    for (const x of rows) by[x.state ?? "none"]++;
    const problems = rows.filter((x) => x.problems.length);
    const shown = (p.data.only_problems ? problems : rows.filter((x) => x.state)).slice(0, NAMING_MAX_ROWS);
    const lines = [
      `${rows.length} file(s): WIP ${by.wip}, Shared ${by.shared}, Published ${by.published}, Archived ${by.archived}, in no CDE folder ${by.none}. ${problems.length} with a problem.`,
      "Published and Archived files are locked: T3Lab refuses any write to them.",
      ...((cde.statusField || cde.revisionField) && !fromProject ? ["The status and revision fields are not checked: the project file has no container naming template (naming.containers)."] : []),
      "",
      "| file | state | status | revision | problems |",
      "|---|---|---|---|---|",
      ...shown.map((x) => `| ${cell(x.path)} | ${x.state ?? ""} | ${cell(x.status)} | ${cell(x.revision)} | ${cell(x.problems.join("; "))} |`),
    ];
    if (shown.length < (p.data.only_problems ? problems.length : rows.filter((x) => x.state).length)) lines.push(`… and more (first ${NAMING_MAX_ROWS} shown).`);
    if (r.truncated) lines.push("The folder walk stopped at its file limit.");
    return ok(lines.join("\n"));
  }
}

/** The table naming.check answers with. */
export function checkText(results: readonly NameResult[], t: ContainerNaming, fromProject: boolean, onlyProblems: boolean): string {
  const bad = results.filter((r) => !r.ok);
  const fixable = bad.filter((r) => r.suggestion).length;
  const shown = (onlyProblems ? bad : results).slice(0, NAMING_MAX_ROWS);
  const lines = [
    `${results.length} name(s) checked against the ${fromProject ? "project's" : "default"} template (${t.fields.map((f) => f.name).join(t.separator)}): ${results.length - bad.length} fit, ${bad.length} do not${bad.length ? ` (${fixable} with a suggested fix)` : ""}.`,
    "",
    "| name | fits | problem | suggestion |",
    "|---|---|---|---|",
    ...shown.map((r) => `| ${cell(r.input)} | ${r.ok ? "yes" : "no"} | ${cell(r.problem)} | ${cell(r.suggestion)} |`),
  ];
  if (shown.length < (onlyProblems ? bad.length : results.length)) lines.push(`… and ${(onlyProblems ? bad.length : results.length) - shown.length} more.`);
  if (!fromProject) lines.push("", "The default template checks the form of each field only. Add the project's codes in naming.containers of .t3lab/project.json.");
  return lines.join("\n");
}
