/**
 * Rule tools for agents (card BK05, built in): `rules.list` shows the installed knowledge packs and
 * their rules, `rules.explain` gives one rule with its source and fix (and how it did in the last
 * run of this chat), `rules.run` runs the rules of a pack on the open Revit model. All three only
 * read: run calls the read tools named in REVIT_FACT_SOURCES and never one that writes. A run is
 * written to the audit log (`rules.run` event, BK13). `rules.file_issues` is the one write: it files
 * the failed rules of the chat's last run as issues (BK09) after the user's approval.
 */
import { readFileSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CheckDef, CheckResult, KnowledgePackInfo, KnowledgePackManifest, Rule, RuleOverride, RulesRunPayload, ToolServerInfo } from "@t3lab/protocol";
import { applyRuleOverrides, KNOWLEDGE_PACK_SCHEMA, parseRulePack } from "@t3lab/protocol";
import { z } from "zod";
import type { RevitRead } from "../checks/checks.js";
import { fileRuleIssues } from "../issues/fromRules.js";
import type { IssueStore } from "../issues/store.js";
import { PackRegistry, PROJECT_PACKS_DIR, type RuleSource } from "../packs/loader.js";
import { rulesRunPayloads } from "../rules/audit.js";
import { healthRunOf, moveText, movedRules, type HealthStore } from "../rules/health.js";
import { importCheckSet, importReportText, type McImport } from "../rules/modelChecker.js";
import { runRulePackChecks } from "../rules/run.js";
import { insideRoot } from "./files.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/");

const PACK = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, "a rule pack id: lower-case letters, digits and -");
const RULE = z.string().min(1).max(40);
const ListSchema = z.object({ pack: PACK.optional() }).strict();
const ExplainSchema = z.object({ rule: RULE, pack: PACK.optional() }).strict();
const RunSchema = z
  .object({
    pack: PACK,
    rules: z.array(RULE).max(1000).optional(),
    scope: z.enum(["document", "changed"]).optional(),
    document: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
const FileSchema = z.object({ pack: PACK.optional(), rules: z.array(RULE).max(1000).optional() }).strict();
const DocsSchema = z.object({ pack: PACK.optional(), path: z.string().min(1).max(200).optional() }).strict().refine((a) => !a.path || !!a.pack, "path needs pack");
const ImportSchema = z
  .object({
    path: z.string().trim().min(1).max(500),
    to: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
/** The largest check set file read (Model Checker XML). */
export const MAX_CHECKSET_BYTES = 5 * 1024 * 1024;
/** At most this much of a pack document is returned. */
const MAX_DOC_CHARS = 30_000;

/** Chats whose last run is kept (for explain and file_issues). */
const KEEP_RUNS = 20;

export interface RulesToolDeps {
  packs: PackRegistry;
  issues: IssueStore;
  projectOf: (conversationId: string) => string | null;
  /** Reads from the Revit add-in; absent: rules.run says Revit is not available. */
  revit?: () => RevitRead | undefined;
  /** The project's overrides for a pack (its rule_pack check). */
  overridesFor?: (projectId: string, pack: string) => RuleOverride[] | undefined;
  /** Writes the `rules.run` audit event of the chat. */
  audit?: (conversationId: string, runId: string | undefined, payload: RulesRunPayload) => void;
  /** The tool names the Revit add-in offers now (found at run time, so a missing model_health_stats is "not checked"). */
  revitTools?: () => Promise<readonly string[] | undefined>;
  /** The health history (BK08): a whole-pack run on a project's model adds a line and gives the trend. */
  health?: HealthStore;
  /** The Revit document the add-in has active now, to keep each model's history apart. */
  revitDocument?: () => Promise<string | undefined>;
}

interface LastRun {
  results: CheckResult[];
  document?: string;
  scope: "document" | "changed";
  sources: Map<string, RuleSource>;
}

export class RulesToolServer implements ToolServer {
  readonly id = "rules";
  readonly label = "Rules";
  readonly kind = "builtin" as const;
  private readonly last = new Map<string, LastRun>();

  constructor(private readonly d: RulesToolDeps) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Rule packs: list, explain and run on the open model", toolCount: 8 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "list",
        title: "List rule packs",
        description: "The installed knowledge packs (built-in, team, project) with version, licence and layer, and their rule packs. With `pack`: that rule pack's rules (id, severity, host, title).",
        inputSchema: { type: "object", properties: { pack: { type: "string", description: "A rule pack id, to list its rules" } }, additionalProperties: false },
        risk: "read",
      },
      {
        name: "explain",
        title: "Explain a rule",
        description: "One rule: what it tests, the facts it reads, severity, why it matters, how to fix it and its source (standard, company BEP or own), with the pack version. When this chat ran the rule, also how it did and the first failures.",
        inputSchema: {
          type: "object",
          properties: { rule: { type: "string", description: "Rule id, e.g. MH-020" }, pack: { type: "string", description: "Rule pack id; left out: the first pack that has the rule" } },
          required: ["rule"],
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
      {
        name: "run",
        title: "Run rules",
        description: "Run the rules of a rule pack on the open Revit model: one result per rule (pass, warn, fail, error), with the failing element ids. It only reads the model. Pick rules with `rules`; `scope` is \"document\" (default, the whole model). The run is recorded in the audit log with the pack version.",
        inputSchema: {
          type: "object",
          properties: {
            pack: { type: "string", description: "Rule pack id" },
            rules: { type: "array", items: { type: "string" }, description: "Rule ids; left out: every enabled rule of the pack" },
            scope: { type: "string", enum: ["document", "changed"] },
            document: { type: "string", description: "The open Revit document (title or path); left out: the active one" },
          },
          required: ["pack"],
          additionalProperties: false,
        },
        risk: "read",
        // Element names and parameter values from the model are data written by people (9.5).
        externalContent: true,
      },
      {
        name: "health",
        title: "Model health trend",
        description: "The health score history of this chat's project, per model: score of each run (0 to 100, a trend tool, never a rating of people), rules that ran and were not checked, and the rules that moved in the last run.",
        inputSchema: { type: "object", properties: { model: { type: "string", description: "Only this model (title or path as given to rules.run)" } }, additionalProperties: false },
        risk: "read",
      },
      {
        name: "documents",
        title: "Read pack documents",
        description: "The checklists and templates of the installed knowledge packs (for example the ISO 19650 pack). Without `path`: the list, with each document's title, the pack's review state and whether its sources are due a new check. With `pack` and `path`: the document's text. Cite checklist items by their id (ISO-BEP-01 …) and give the pack version and review state.",
        inputSchema: { type: "object", properties: { pack: { type: "string", description: "Knowledge pack id" }, path: { type: "string", description: "Document path as listed" } }, additionalProperties: false },
        risk: "read",
      },
      {
        name: "import_preview",
        title: "Preview a Model Checker import",
        description: "Read an Autodesk Model Checker check set (XML) the user owns, in the project folder, and show how it converts to T3Lab rules: each check mapped, mapped with a difference (and what), or not mapped (and why). Writes nothing. Checks that are not mapped are never run by T3Lab.",
        inputSchema: { type: "object", properties: { path: { type: "string", description: "The .xml check set, relative to the project folder" } }, required: ["path"], additionalProperties: false },
        risk: "read",
        externalContent: true,
      },
      {
        name: "import",
        title: "Import a Model Checker check set",
        description: "Convert a Model Checker check set (XML) into a project knowledge pack: writes pack.json and rules.json to `to` (default .t3lab/packs/mc-<file name>/). Rules keep the file's SHA-256 and run with rules.run like any other pack. Returns the import report. The user approves the write.",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string", description: "The .xml check set, relative to the project folder" }, to: { type: "string", description: "Pack folder relative to the project folder; left out: .t3lab/packs/mc-<file name>" } },
          required: ["path"],
          additionalProperties: false,
        },
        risk: "write",
        staged: true,
        fileWrite: { args: ["to"], undo: true },
      },
      {
        name: "file_issues",
        title: "File issues from the last run",
        description: "File the failed rules of this chat's last rules.run as issues (one per rule, with the element ids; severity sets the priority). A rule that already has an issue updates it; a rule that now passes resolves it. The user approves the call.",
        inputSchema: { type: "object", properties: { pack: { type: "string" }, rules: { type: "array", items: { type: "string" } } }, additionalProperties: false },
        risk: "write",
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    try {
      if (name === "list") return this.list(raw, ctx);
      if (name === "explain") return this.explain(raw, ctx);
      if (name === "run") return await this.run(raw, ctx);
      if (name === "file_issues") return this.fileIssues(raw, ctx);
      if (name === "health") return this.healthText(raw, ctx);
      if (name === "documents") return this.documents(raw, ctx);
      if (name === "import_preview") return this.importPreview(raw, ctx);
      if (name === "import") return await this.importPack(raw, ctx);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    return fail(`Unknown tool: rules.${name}`);
  }

  /** Reads and converts the check set a call names. */
  private checkSet(raw: unknown, ctx: CallContext): { imp: McImport; path: string; to: string } {
    const p = ImportSchema.safeParse(raw ?? {});
    if (!p.success) throw new Error(zodText(p.error));
    if (!ctx.rootFolder) throw new Error("This chat has no project folder: put the check set (XML) in the project folder first.");
    if (!/\.xml$/i.test(p.data.path)) throw new Error("A Model Checker check set is an .xml file.");
    const file = insideRoot(ctx.rootFolder, p.data.path);
    const size = statSync(file).size;
    if (size > MAX_CHECKSET_BYTES) throw new Error(`${p.data.path} is ${Math.round(size / 1024 / 1024)} MB; the importer reads at most ${MAX_CHECKSET_BYTES / 1024 / 1024} MB.`);
    const imp = importCheckSet(readFileSync(file, "utf8"), p.data.path);
    const to = (p.data.to ?? `${PROJECT_PACKS_DIR}/${imp.pack.pack}`).replace(/\\/g, "/").replace(/\/+$/, "");
    insideRoot(ctx.rootFolder, to);
    return { imp, path: p.data.path, to };
  }

  private importPreview(raw: unknown, ctx: CallContext): ToolOutput {
    const { imp, path, to } = this.checkSet(raw, ctx);
    if (!imp.report.length) return fail(`${path}: no checks found. The file has an <MCSettings> root but no Heading > Section > Check: this importer may not know its format.`);
    return ok(`${importReportText(imp, path)}\n\nrules.import would write ${to}/pack.json and ${to}/rules.json.`);
  }

  private async importPack(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const { imp, path, to } = this.checkSet(raw, ctx);
    if (!imp.pack.rules.length) return fail(`${path}: no check could be converted, nothing written.\n\n${importReportText(imp, path)}`);
    const checked = parseRulePack(imp.pack);
    if (!checked.ok) return fail(`The converted rules did not pass the rule format check: ${checked.errors.slice(0, 5).join("; ")}`);
    const today = new Date().toISOString().slice(0, 10);
    const manifest: KnowledgePackManifest = {
      schema: KNOWLEDGE_PACK_SCHEMA,
      id: imp.pack.pack,
      version: "1.0.0",
      title: imp.pack.title ?? imp.pack.pack,
      description: `Imported by T3Lab from the user's Model Checker check set ${path} (SHA-256 ${imp.sha256}). ${imp.counts.mapped + imp.counts.difference} of ${imp.report.length} checks converted; the others are not run by T3Lab.`.slice(0, 1000),
      licence: "The user's own check set (imported)",
      rules: ["rules.json"],
      glossary: [],
      skills: [],
      documents: [],
      sources: [{ id: "check-set", title: path.slice(0, 300), checkedOn: today, confirmed: true, note: `sha256:${imp.sha256}` }],
      review: { state: "draft", note: "Imported: check the report before relying on these rules." },
    };
    const files: [string, string][] = [
      [`${to}/pack.json`, `${JSON.stringify(manifest, null, 2)}\n`],
      [`${to}/rules.json`, `${JSON.stringify(imp.pack, null, 2)}\n`],
    ];
    const report = importReportText(imp, path);
    if (ctx.staging) {
      const lines: string[] = [];
      for (const [f, text] of files) lines.push(await ctx.staging.stage(f, text));
      return ok(`${lines.join("\n")}\n\n${report}`);
    }
    if (ctx.undoWrite) {
      let undo: { changeSetId: string; itemId: string } | undefined;
      const lines: string[] = [];
      for (const [f, text] of files) {
        const r = await ctx.undoWrite(f, text);
        lines.push(r.text);
        undo = r.undo;
      }
      return { text: `${lines.join("\n")}\n\n${report}`, isError: false, ...(undo ? { undo } : {}) };
    }
    for (const [f, text] of files) {
      const abs = insideRoot(ctx.rootFolder!, f);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, text, "utf8");
    }
    return ok(`Wrote ${to}/pack.json and ${to}/rules.json. Run them with rules.run pack "${imp.pack.pack}".\n\n${report}`);
  }

  private look(ctx: CallContext) {
    return { projectRoot: ctx.rootFolder };
  }

  private list(raw: unknown, ctx: CallContext): ToolOutput {
    const p = ListSchema.safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const look = this.look(ctx);
    if (p.data.pack) {
      const src = this.d.packs.resolve(p.data.pack, look);
      if (!src) return fail(`No rule pack "${p.data.pack}". Call rules.list without a pack to see what is installed.`);
      return ok([
        `${src.pack.title ?? src.pack.pack} (${src.pack.pack} ${src.pack.version}, ${originText(src)}): ${src.pack.rules.length} rule(s).`,
        "",
        "| rule | severity | host | on | title |",
        "|---|---|---|---|---|",
        ...src.pack.rules.map((r) => `| ${r.id} | ${r.severity} | ${r.host} | ${r.enabled ? "yes" : "no"} | ${cell(r.title)} |`),
      ].join("\n"));
    }
    const packs = this.d.packs.list(look);
    const interim = this.d.packs.ruleSources(look).filter((s) => s.layer === "data");
    if (!packs.length && !interim.length) return ok("No knowledge pack is installed. Packs go in the app's built-in folder, the Team sync folder or the project's .t3lab/packs/ folder.");
    const lines = [
      "| pack | version | layer | licence | rule packs | overrides |",
      "|---|---|---|---|---|---|",
      ...packs.map((k) => `| ${k.id} | ${k.version} | ${k.layer} | ${cell(k.licence)} | ${k.rulePacks.map((r) => `${r.pack} ${r.version} (${r.rules})`).join(", ") || "none"} | ${k.overrides.map((o) => `${o.layer} ${o.version}`).join(", ")} |`),
      ...interim.map((s) => `| (data/rules) | ${s.pack.version} | data | | ${s.pack.pack} ${s.pack.version} (${s.pack.rules.length}) | |`),
    ];
    const problems = packs.flatMap((k) => k.problems.map((x) => `- ${k.id}: ${x}`));
    return ok([...lines, ...(problems.length ? ["", "Files that did not load:", ...problems] : [])].join("\n"));
  }

  private documents(raw: unknown, ctx: CallContext): ToolOutput {
    const p = DocsSchema.safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const packs = this.d.packs.list(this.look(ctx)).filter((k) => !p.data.pack || k.id === p.data.pack);
    if (p.data.pack && !packs.length) return fail(`No knowledge pack "${p.data.pack}". Call rules.documents without a pack to see them.`);
    if (p.data.path) {
      const k = packs[0]!;
      if (!(k.documents ?? []).includes(p.data.path)) return fail(`Pack ${k.id} has no document "${p.data.path}". It has: ${(k.documents ?? []).join(", ") || "none"}.`);
      const text = readFileSync(join(k.dir, p.data.path), "utf8");
      return ok([packStateLine(k), "", text.length > MAX_DOC_CHARS ? `${text.slice(0, MAX_DOC_CHARS)}\n… cut at ${MAX_DOC_CHARS} characters` : text].join("\n"));
    }
    const lines: string[] = [];
    for (const k of packs) {
      if (!k.documents?.length) continue;
      lines.push(packStateLine(k));
      for (const d of k.documents) lines.push(`- ${d}: ${docTitle(join(k.dir, d))}`);
      lines.push("");
    }
    return ok(lines.length ? lines.join("\n").trim() : "No installed knowledge pack has documents.");
  }

  private explain(raw: unknown, ctx: CallContext): ToolOutput {
    const p = ExplainSchema.safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const sources = p.data.pack ? [this.d.packs.resolve(p.data.pack, this.look(ctx))].filter((s): s is RuleSource => !!s) : this.d.packs.ruleSources(this.look(ctx));
    for (const src of sources) {
      const rule = src.pack.rules.find((r) => r.id === p.data.rule);
      if (rule) return ok(explainText(src, rule, this.last.get(ctx.conversationId)?.results.find((r) => r.rule?.pack === src.pack.pack && r.rule.ruleId === rule.id)));
    }
    return fail(`No rule "${p.data.rule}"${p.data.pack ? ` in pack "${p.data.pack}"` : ""}. Call rules.list to see the packs and their rules.`);
  }

  private async run(raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const p = RunSchema.safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const a = p.data;
    const look = this.look(ctx);
    const src = this.d.packs.resolve(a.pack, look);
    if (!src) return fail(`No rule pack "${a.pack}". Call rules.list to see what is installed.`);
    const read = this.d.revit?.();
    if (!read) return fail("Revit is not available here, so no rule could run. Open the model in Revit and try again.");
    const unknown = (a.rules ?? []).filter((id) => !src.pack.rules.some((r) => r.id === id));
    if (unknown.length) return fail(`The pack ${a.pack} has no rule ${unknown.join(", ")}. Nothing ran.`);
    const projectId = this.d.projectOf(ctx.conversationId);
    const overrides = (projectId ? this.d.overridesFor?.(projectId, a.pack) : undefined) ?? [];
    const scope = a.scope ?? "document";
    const def: CheckDef = { id: "rules-run", name: `Rules ${a.pack}`, enabled: true, kind: "rule_pack", pack: a.pack, scope, ...(a.rules?.length ? { rules: a.rules } : {}), ...(overrides.length ? { overrides } : {}) };
    let active: string | undefined;
    try {
      active = a.document ? undefined : await this.d.revitDocument?.();
    } catch {
      active = undefined;
    }
    const model = a.document ?? active ?? "active";
    const before = projectId ? this.d.health?.last(projectId, model) : undefined;
    const results = await runRulePackChecks([def], {
      packs: { get: () => src.pack }, read, ...(a.document ? { pin: { revit_document: a.document } } : {}), ...(ctx.rootFolder ? { projectRoot: ctx.rootFolder } : {}),
      ...(this.d.revitTools ? { available: this.d.revitTools } : {}),
      // MH-003: the warnings now against the warnings of the model's last health run.
      derive: (facts) => {
        const prev = before ? Object.entries(before.rules).find(([k]) => k.endsWith(":MH-001"))?.[1]?.value : undefined;
        const now = (facts.values.get_warnings as { total?: unknown } | undefined)?.total;
        if (typeof prev === "number" && typeof now === "number") facts.values.health_history = { warningsGrowth: now - prev };
      },
    });
    this.remember(ctx.conversationId, { results, ...(a.document ? { document: a.document } : {}), scope, sources: new Map([[src.pack.pack, src]]) });
    const applied = overrides.length ? applyRuleOverrides(src.pack, overrides).applied.length : 0;
    for (const payload of rulesRunPayloads(results, { trigger: "tool", ...(a.document ? { target: a.document } : {}), origin: () => ({ ...(src.knowledge ? { knowledgePack: src.knowledge.id } : {}), layer: src.layer }), overridden: () => applied })) {
      this.d.audit?.(ctx.conversationId, ctx.runId, payload);
    }
    let health = "";
    // A whole pack on the whole model is a health run: one line in the model's history (BK08).
    if (projectId && this.d.health && scope === "document" && !a.rules?.length) {
      const weights = src.pack.weights;
      const run = healthRunOf(results, { model, trigger: "tool", ...(weights ? { weights: () => weights } : {}) });
      this.d.health.append(projectId, run);
      const moved = movedRules(before, run);
      health = [
        "",
        `Health score of ${model === "active" ? "the active model" : model}: ${run.score} / 100 (${run.ran} rule(s) ran, ${run.notChecked} not checked)${before ? `; last run ${before.at.slice(0, 10)}: ${before.score}` : "; first run of this model"}. The score is per model, for the trend; it never rates a person.`,
        ...(moved.length ? ["Rules that moved since the last run:", ...moved.slice(0, 15).map((m) => `- ${moveText(m)}`)] : []),
      ].join("\n");
    }
    return ok(resultsText(src, results) + health);
  }

  private healthText(raw: unknown, ctx: CallContext): ToolOutput {
    const p = z.object({ model: z.string().max(300).optional() }).strict().safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const projectId = this.d.projectOf(ctx.conversationId);
    if (!projectId) return fail("This chat has no project. The health history is kept per project.");
    if (!this.d.health) return fail("The health history is not available here.");
    const models = this.d.health.history(projectId).filter((m) => !p.data.model || m.model === p.data.model);
    if (!models.length) return ok("No health run yet in this project. Run rules.run with pack core-bim (the whole pack, scope document) to start the history.");
    const lines: string[] = [];
    for (const m of models) {
      lines.push(`${m.model}: ${m.runs.length} run(s); scores ${m.runs.slice(-8).map((r) => `${r.at.slice(0, 10)} ${r.score}`).join(", ")}`);
      if (m.last) lines.push(`  last run: ${m.last.ran} rule(s) ran, ${m.last.notChecked} not checked; packs ${m.last.packs.map((x) => `${x.pack} ${x.version}`).join(", ")}`);
      for (const mv of m.moved.slice(0, 10)) lines.push(`  - ${moveText(mv)}`);
    }
    return ok(lines.join("\n"));
  }

  private fileIssues(raw: unknown, ctx: CallContext): ToolOutput {
    const p = FileSchema.safeParse(raw ?? {});
    if (!p.success) return fail(zodText(p.error));
    const projectId = this.d.projectOf(ctx.conversationId);
    if (!projectId) return fail("This chat has no project. Issues belong to a project.");
    const last = this.last.get(ctx.conversationId);
    if (!last) return fail("This chat has not run any rules yet. Call rules.run first.");
    const pick = (r: CheckResult) => !!r.rule && (!p.data.pack || r.rule.pack === p.data.pack) && (!p.data.rules?.length || p.data.rules.includes(r.rule.ruleId));
    const results = last.results.filter(pick);
    const done = fileRuleIssues(this.d.issues, projectId, results, {
      by: ctx.actorLabel?.trim() || "Agent",
      conversationId: ctx.conversationId,
      ...(ctx.runId ? { runId: ctx.runId } : {}),
      rule: (pack, id) => last.sources.get(pack)?.pack.rules.find((r) => r.id === id),
      resolvePassed: last.scope === "document",
      ...(last.document ? { file: last.document } : {}),
    });
    const lines = [
      done.created.length || done.updated.length || done.resolved.length ? "Issues from the last rule run:" : "No issue was filed or changed.",
      ...done.created.map((i) => `- filed ${i.id}: ${i.title} (${i.elements.length} element(s))`),
      ...done.updated.map((i) => `- updated ${i.id}: ${i.title}`),
      ...done.resolved.map((i) => `- resolved ${i.id}: ${i.title}`),
      done.skipped.length ? `Not filed: ${done.skipped.join(", ")}.` : "",
    ].filter(Boolean);
    return ok(lines.join("\n"));
  }

  private remember(conversationId: string, run: LastRun): void {
    // The packs this chat ran before stay explainable; the oldest chat's run goes first.
    this.last.delete(conversationId);
    this.last.set(conversationId, run);
    while (this.last.size > KEEP_RUNS) this.last.delete(this.last.keys().next().value!);
  }
}

/** One line on a pack's version, review state and freshness, for answers that cite it (T.10). */
export function packStateLine(k: KnowledgePackInfo): string {
  const review = k.review ? `${k.review.state}${k.review.by ? ` by ${k.review.by}${k.review.on ? ` on ${k.review.on}` : ""}` : ""}` : "draft (no review recorded)";
  const f = k.freshness;
  const stale = f?.stale ? ` STALE: sources were due a new check${f.dueOn ? ` on ${f.dueOn}` : ""}${f.staleSources.length ? ` (${f.staleSources.map((s) => s.title).join("; ")})` : ""}; say so in the answer.` : "";
  const unconfirmed = f?.unconfirmed.length ? ` Not confirmed yet: ${f.unconfirmed.map((s) => s.title).join("; ")}.` : "";
  return `${k.title} (${k.id} ${k.version}, ${k.layer}), review: ${review}${f?.checkedOn ? `, sources checked ${f.checkedOn}` : ""}.${stale}${unconfirmed}`;
}

function docTitle(file: string): string {
  try {
    const text = readFileSync(file, "utf8");
    const h = /^#\s+(.+)$/m.exec(text);
    return h ? h[1]!.trim() : file.endsWith(".csv") ? `table (${text.split("\n")[0]!.slice(0, 120)})` : "";
  } catch {
    return "(not readable)";
  }
}

const originText = (s: RuleSource) => (s.knowledge ? `${s.knowledge.title} ${s.knowledge.version}, ${s.layer}, licence ${s.knowledge.licence}` : "data/rules");

function explainText(src: RuleSource, r: Rule, res?: CheckResult): string {
  const lines = [
    `${r.id}: ${r.title}`,
    `Pack: ${src.pack.pack} ${src.pack.version} (${originText(src)})`,
    `Severity: ${r.severity}; host: ${r.host}; ${r.enabled ? "on" : "off"}${r.disciplines?.length ? `; disciplines: ${r.disciplines.join(", ")}` : ""}`,
    `Reads: ${r.reads}${r.field ? ` (field ${r.field})` : ""}`,
    `Test: ${JSON.stringify(r.test)}`,
    r.why ? `Why: ${r.why}` : "",
    r.fix ? `Fix: ${r.fix}` : "",
    `Source: ${r.source.kind}, ${r.source.ref}${r.source.hash ? ` (${r.source.hash})` : ""}${r.reviewed ? `; reviewed ${r.reviewed}` : ""}`,
  ];
  if (res) {
    lines.push("", `Last run in this chat: ${res.rule?.outcome ?? res.status}, ${res.message}`);
    for (const f of res.failures.slice(0, 5)) lines.push(`- ${f.elementId !== undefined ? `[${f.elementId}] ` : ""}${f.name ? `${f.name}: ` : ""}${f.message}`);
  }
  return lines.filter((l, i) => l || i > 7).join("\n");
}

function resultsText(src: RuleSource, results: CheckResult[]): string {
  const count = (f: (r: CheckResult) => boolean) => results.filter(f).length;
  const head = `${src.pack.pack} ${src.pack.version} (${src.layer}): ${results.length} rule(s), ${count((r) => r.rule?.outcome === "pass")} passed, ${count((r) => r.rule?.outcome === "fail")} failed, ${count((r) => r.rule?.outcome === "warn")} warned, ${count((r) => r.status === "error")} error(s), ${count((r) => r.status === "skipped")} skipped.`;
  const rows = results.map((r) => `| ${r.rule?.ruleId ?? r.checkId} | ${r.rule?.outcome ?? r.status} | ${r.rule?.severity ?? ""} | ${r.failed}/${r.checked} | ${cell(r.message)} | ${r.failures.filter((f) => f.elementId !== undefined).slice(0, 8).map((f) => f.elementId).join(", ")} |`);
  return [head, "", "| rule | result | severity | failed/checked | message | element ids |", "|---|---|---|---|---|---|", ...rows, "", "Call rules.explain for the source and fix of a rule; rules.file_issues files the failures as issues."].join("\n");
}

function zodText(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; ");
}
