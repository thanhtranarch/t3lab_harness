/**
 * IDS tools for agents (card BK14): `ids.read` shows the specifications of an .ids file in the
 * project folder, `ids.check` checks an IFC file of the project with it (T3Lab's own IDS 1.0
 * checker in the knowledge worker), `ids.file_issues` files the failed specifications as issues,
 * with the IFC GlobalIds of the failing elements (one issue per specification; a re-run updates it).
 * read and check only read; file_issues writes issues after the user's approval.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CheckResult, RulePack, ToolServerInfo } from "@t3lab/protocol";
import { z } from "zod";
import { fileRuleIssues } from "../issues/fromRules.js";
import type { IssueStore } from "../issues/store.js";
import type { Formats } from "../knowledge/formats.js";
import { idsCheckResults, idsFacetText, idsFromRules, idsFromTable, idsRuleId, idsToRevitPack, idsWrite, type IdsCheck, type IdsDocument, type IdsRevitMapping } from "../rules/ids.js";
import { insideRoot } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim();
const MAX_OUT = 30_000;
const cut = (s: string) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n… cut at ${MAX_OUT} characters` : s);

const ReadSchema = z.object({ path: z.string().trim().min(1).max(500) }).strict();
const CheckSchema = z.object({ ids: z.string().trim().min(1).max(500), ifc: z.string().trim().min(1).max(500) }).strict();
const FileSchema = z.object({ specifications: z.array(z.string().min(1).max(40)).max(500).optional() }).strict();
const MapSchema = z.object({ path: z.string().trim().min(1).max(500), parameters: z.record(z.string().min(1).max(200), z.string().min(1).max(200)).optional() }).strict();
const RowSchema = z.object({ element: z.string().trim().min(1).max(100), property: z.string().trim().min(1).max(200), value: z.union([z.string().max(200), z.array(z.string().max(200)).max(200)]).optional(), stage: z.string().trim().max(60).optional() }).strict();
const WriteSchema = z
  .object({
    path: z.string().trim().min(1).max(500),
    title: z.string().trim().min(1).max(200),
    rows: z.array(RowSchema).max(2000).optional(),
    pack: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/).optional(),
    ifcVersion: z.enum(["IFC2X3", "IFC4", "IFC4X3_ADD2"]).optional(),
  })
  .strict()
  .refine((a) => !!a.rows?.length !== !!a.pack, "Give either rows (an EIR table) or pack (a rule pack id)");

/** Chats whose last check is kept (for file_issues). */
const KEEP = 20;

export interface IdsToolDeps {
  formats: Formats;
  issues: IssueStore;
  projectOf: (conversationId: string) => string | null;
  /** A rule pack by id, for ids.write from rules. */
  rulePack?: (id: string, projectRoot: string | null) => RulePack | undefined;
}

interface LastCheck {
  results: CheckResult[];
  ifc: string;
}

export class IdsServer implements ToolServer {
  readonly id = "ids";
  readonly label = "IDS";
  readonly kind = "builtin" as const;
  private readonly last = new Map<string, LastCheck>();

  constructor(private readonly d: IdsToolDeps) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const on = this.d.formats.available();
    const detail = "IDS 1.0 information requirements: read them and check IFC files";
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: on ? detail : `${detail}. Checking needs CAD/IFC formats (Connections, Knowledge worker)`, toolCount: 5 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "read",
        title: "Read an IDS file",
        description: "Read an IDS (buildingSMART Information Delivery Specification) file in the project folder: its specifications, what each applies to, what it requires, and the file's SHA-256.",
        inputSchema: { type: "object", properties: { path: { type: "string", description: ".ids path relative to the project folder" } }, required: ["path"], additionalProperties: false },
        risk: "read",
        externalContent: true,
      },
      {
        name: "check",
        title: "Check an IFC file with an IDS",
        description:
          "Check an IFC file of the project with an IDS file: per specification pass, fail, not checked (a facet this checker does not support) or skipped (another IFC version), with the failing elements' GlobalId, class, name and reason. Runs in the knowledge worker; it only reads. ids.file_issues files the failures.",
        inputSchema: {
          type: "object",
          properties: { ids: { type: "string", description: ".ids path relative to the project folder" }, ifc: { type: "string", description: ".ifc path relative to the project folder" } },
          required: ["ids", "ifc"],
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
      {
        name: "to_revit",
        title: "Map an IDS to Revit rules",
        description:
          "Turn the specifications of an IDS file into rules that run on the open Revit model (IFC class → Revit category, IFC property → Revit parameter). Lists every facet as mapped, mapped with a difference (and what) or not mapped (and why), and gives the rule pack as JSON. `parameters` adds the project's own mapping, e.g. {\"Pset_WallCommon.AcousticRating\": \"Acoustic Rating\"}. It only reads.",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string", description: ".ids path relative to the project folder" }, parameters: { type: "object", additionalProperties: { type: "string" }, description: "IFC Pset.Property → Revit parameter" } },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
      {
        name: "write",
        title: "Write an IDS file",
        description:
          "Write an IDS 1.0 file into the project folder from an EIR table (`rows`: element as IFC class or Revit category, property as Pset.Name or Name, optional value or list of values, optional stage) or from a rule pack's parameter rules (`pack`). The file is checked against the IDS 1.0 structure before it is written; rows or rules that have no IDS form are listed. The user approves the write.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "Where to write, relative to the project folder, ending in .ids" },
            title: { type: "string" },
            rows: { type: "array", items: { type: "object", properties: { element: { type: "string" }, property: { type: "string" }, value: {}, stage: { type: "string" } }, required: ["element", "property"] } },
            pack: { type: "string", description: "A rule pack id (rules.list)" },
            ifcVersion: { type: "string", enum: ["IFC2X3", "IFC4", "IFC4X3_ADD2"] },
          },
          required: ["path", "title"],
          additionalProperties: false,
        },
        risk: "write",
        staged: true,
        fileWrite: { args: ["path"], undo: true },
      },
      {
        name: "file_issues",
        title: "File issues from the last IDS check",
        description: "File the failed specifications of this chat's last ids.check as issues (one per specification, with the GlobalIds for BCF). A specification that already has an issue updates it; one that passes now resolves it. The user approves the call.",
        inputSchema: { type: "object", properties: { specifications: { type: "array", items: { type: "string" }, description: "Specification ids (as ids.check shows them); left out: all failed" } }, additionalProperties: false },
        risk: "write",
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    try {
      if (name === "read") return await this.read(raw, ctx);
      if (name === "check") return await this.check(raw, ctx);
      if (name === "file_issues") return this.fileIssues(raw, ctx);
      if (name === "to_revit") return await this.toRevit(raw, ctx);
      if (name === "write") return await this.write(raw, ctx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return fail(/ENOENT/.test(msg) ? "Not found in the project folder." : msg);
    }
    return fail(`Unknown tool: ids.${name}`);
  }

  private file(ctx: CallContext, rel: string, ext: RegExp, what: string): string {
    if (!ctx.rootFolder) throw new Error("No project folder is set. Set one in the project settings.");
    if (!ext.test(rel)) throw new Error(`${rel} is not ${what}.`);
    return insideRoot(ctx.rootFolder, rel.replace(/\\/g, "/"));
  }

  private async read(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = ReadSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => i.message).join("; "));
    const doc = await this.d.formats.idsRead(this.file(ctx, p.data.path, /\.(ids|xml)$/i, "an .ids file"), ctx.signal);
    const lines = [
      `${p.data.path}: ${doc.title ?? "IDS"}${doc.version ? ` ${doc.version}` : ""}${doc.author ? `, by ${doc.author}` : ""}${doc.date ? `, ${doc.date}` : ""}. ${doc.specifications.length} specification(s). SHA-256 ${doc.sha256 ?? "?"}.`,
      "",
      "| id | specification | IFC | applies to | requires | occurs |",
      "|---|---|---|---|---|---|",
      ...doc.specifications.map((s, i) =>
        `| ${idsRuleId(s, i)} | ${cell(s.name)} | ${s.ifcVersion.join(" ")} | ${cell(s.applicability.map(idsFacetText).join("; "))} | ${cell(s.requirements.map(idsFacetText).join("; ") || "(only that it exists)")} | ${s.maxOccurs === 0 ? "prohibited" : s.minOccurs > 0 ? "required" : "optional"} |`),
    ];
    return ok(cut(lines.join("\n")));
  }

  private async check(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = CheckSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => i.message).join("; "));
    const idsFile = this.file(ctx, p.data.ids, /\.(ids|xml)$/i, "an .ids file");
    const ifcFile = this.file(ctx, p.data.ifc, /\.ifc$/i, "an .ifc file");
    const check = await this.d.formats.idsCheck(idsFile, ifcFile, ctx.signal);
    const results = idsCheckResults(check, p.data.ids, p.data.ifc);
    this.last.delete(ctx.conversationId);
    this.last.set(ctx.conversationId, { results, ifc: p.data.ifc });
    while (this.last.size > KEEP) this.last.delete(this.last.keys().next().value!);
    return ok(cut(checkText(check, results, p.data.ids, p.data.ifc)));
  }

  private async toRevit(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = MapSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => i.message).join("; "));
    const doc = await this.d.formats.idsRead(this.file(ctx, p.data.path, /\.(ids|xml)$/i, "an .ids file"), ctx.signal);
    const m = idsToRevitPack(doc, p.data.path, p.data.parameters ? { parameters: p.data.parameters } : {});
    return ok(cut(mappingText(m, p.data.path)));
  }

  private async write(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = WriteSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; "));
    const a = p.data;
    if (!/\.ids$/i.test(a.path)) return fail("The path must end in .ids.");
    const file = this.file(ctx, a.path, /\.ids$/i, "an .ids file");
    let doc: IdsDocument;
    let unused: string[];
    if (a.rows?.length) {
      const r = idsFromTable(a.rows.map((x) => ({ element: x.element, property: x.property, ...(x.value !== undefined ? { value: x.value } : {}), ...(x.stage ? { stage: x.stage } : {}) })), { title: a.title, ...(a.ifcVersion ? { ifcVersion: a.ifcVersion } : {}) });
      doc = r.doc;
      unused = r.unused.map((u) => `${u.row.element} / ${u.row.property}: ${u.why}`);
    } else {
      const pack = this.d.rulePack?.(a.pack!, ctx.rootFolder);
      if (!pack) return fail(`No rule pack "${a.pack}". Call rules.list to see the packs.`);
      const r = idsFromRules(pack, { title: a.title, ...(a.ifcVersion ? { ifcVersion: a.ifcVersion } : {}) });
      doc = r.doc;
      unused = r.unused.map((u) => `${u.rule}: ${u.why}`);
    }
    if (!doc.specifications.length) return fail(`Nothing to write: no row or rule has an IDS form.${unused.length ? ` ${unused.join("; ")}` : ""}`);
    const text = idsWrite(doc);
    const note = `${doc.specifications.length} specification(s), checked against the IDS 1.0 structure.${unused.length ? ` Not written (no IDS form): ${unused.join("; ")}.` : ""}`;
    if (ctx.staging) return ok(`${await ctx.staging.stage(a.path, text)}\n${note}`);
    if (ctx.undoWrite) {
      const r = await ctx.undoWrite(a.path, text);
      return { text: `${r.text}\n${note}`, isError: false, undo: r.undo };
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return ok(`Wrote ${a.path}. ${note}`);
  }

  private fileIssues(raw: unknown, ctx: CallContext): ToolOutput {
    const p = FileSchema.safeParse(raw ?? {});
    if (!p.success) return fail(p.error.issues.map((i) => i.message).join("; "));
    const projectId = this.d.projectOf(ctx.conversationId);
    if (!projectId) return fail("This chat has no project. Issues belong to a project.");
    const last = this.last.get(ctx.conversationId);
    if (!last) return fail("This chat has not checked an IFC file with an IDS yet. Call ids.check first.");
    const want = p.data.specifications;
    const results = last.results.filter((r) => !want?.length || (r.rule && want.includes(r.rule.ruleId)));
    const done = fileRuleIssues(this.d.issues, projectId, results, {
      by: ctx.actorLabel?.trim() || "Agent",
      conversationId: ctx.conversationId,
      ...(ctx.runId ? { runId: ctx.runId } : {}),
      resolvePassed: true,
      file: last.ifc,
    });
    const lines = [
      done.created.length || done.updated.length || done.resolved.length ? "Issues from the last IDS check:" : "No issue was filed or changed.",
      ...done.created.map((i) => `- filed ${i.id}: ${i.title} (${i.elements.length} element(s))`),
      ...done.updated.map((i) => `- updated ${i.id}: ${i.title}`),
      ...done.resolved.map((i) => `- resolved ${i.id}: ${i.title}`),
      done.skipped.length ? `Not filed: ${done.skipped.join(", ")}.` : "",
    ].filter(Boolean);
    return ok(lines.join("\n"));
  }
}

/** The answer of ids.check. */
export function checkText(check: IdsCheck, results: CheckResult[], idsRel: string, ifcRel: string): string {
  const c = check.counts;
  const lines = [
    `${ifcRel} (${check.ifc_schema}) checked with ${idsRel}${check.ids.title ? ` (${check.ids.title})` : ""}: ${c.pass} pass, ${c.fail} fail, ${c.not_checked} not checked, ${c.skipped} skipped. Checker: ${check.checker}.`,
    "",
    "| id | specification | result | failed/applicable | message |",
    "|---|---|---|---|---|",
    ...results.map((r, i) => {
      const s = check.specifications[i]!;
      return `| ${r.rule?.ruleId} | ${cell(r.name)} | ${s.status} | ${s.failed_count}/${s.applicable} | ${cell(r.message)} |`;
    }),
  ];
  const failing = check.specifications.filter((s) => s.failed.length);
  if (failing.length) {
    lines.push("", "Failing elements (first 10 per specification):");
    for (const s of failing) {
      lines.push(`- ${s.name}:`);
      for (const f of s.failed.slice(0, 10)) lines.push(`  - ${f.guid ?? `#${f.id}`} ${f.ifc_class} ${f.name ?? ""}: ${f.reasons.join("; ")}`);
    }
  }
  if (c.not_checked) lines.push("", "Not checked is never a pass: the specification uses something this checker does not support yet.");
  lines.push("", "ids.file_issues files the failed specifications as issues (with GlobalIds for the BCF export).");
  return lines.join("\n");
}

/** The answer of ids.to_revit. */
export function mappingText(m: IdsRevitMapping, idsRel: string): string {
  const c = m.counts;
  const lines = [
    `${idsRel} → ${m.pack.rules.length} Revit rule(s) in pack "${m.pack.pack}": ${c.mapped} facet(s) mapped, ${c.difference} mapped with a difference, ${c.unmapped} not mapped.`,
    "",
    "| specification | facet | result | rule | note |",
    "|---|---|---|---|---|",
    ...m.items.map((i) => `| ${cell(i.spec)} | ${cell(i.facet)} | ${i.state === "difference" ? "mapped, differs" : i.state === "unmapped" ? "not mapped" : "mapped"} | ${i.ruleId ?? ""} | ${cell(i.note)} |`),
    "",
    "Not mapped facets are not checked on the Revit model; check them on an IFC export with ids.check.",
  ];
  if (m.pack.rules.length) lines.push("", "Rule pack (t3lab.rules/1), to save as a project pack in .t3lab/packs/:", "```json", JSON.stringify(m.pack, null, 2), "```");
  return lines.join("\n");
}
