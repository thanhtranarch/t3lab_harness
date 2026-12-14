/**
 * Rule tools for agents (card BK05, built in): `rules.list` shows the installed knowledge packs and
 * their rules, `rules.explain` gives one rule with its source and fix (and how it did in the last
 * run of this chat), `rules.run` runs the rules of a pack on the open Revit model. All three only
 * read: run calls the read tools named in REVIT_FACT_SOURCES and never one that writes. A run is
 * written to the audit log (`rules.run` event, BK13). `rules.file_issues` is the one write: it files
 * the failed rules of the chat's last run as issues (BK09) after the user's approval.
 */
import type { CheckDef, CheckResult, Rule, RuleOverride, RulesRunPayload, ToolServerInfo } from "@t3lab/protocol";
import { applyRuleOverrides } from "@t3lab/protocol";
import { z } from "zod";
import type { RevitRead } from "../checks/checks.js";
import { fileRuleIssues } from "../issues/fromRules.js";
import type { IssueStore } from "../issues/store.js";
import { PackRegistry, type RuleSource } from "../packs/loader.js";
import { rulesRunPayloads } from "../rules/audit.js";
import { runRulePackChecks } from "../rules/run.js";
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
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Rule packs: list, explain and run on the open model", toolCount: 4 };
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
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    return fail(`Unknown tool: rules.${name}`);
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
    const results = await runRulePackChecks([def], { packs: { get: () => src.pack }, read, ...(a.document ? { pin: { revit_document: a.document } } : {}), ...(ctx.rootFolder ? { projectRoot: ctx.rootFolder } : {}) });
    this.remember(ctx.conversationId, { results, ...(a.document ? { document: a.document } : {}), scope, sources: new Map([[src.pack.pack, src]]) });
    const applied = overrides.length ? applyRuleOverrides(src.pack, overrides).applied.length : 0;
    for (const payload of rulesRunPayloads(results, { trigger: "tool", ...(a.document ? { target: a.document } : {}), origin: () => ({ ...(src.knowledge ? { knowledgePack: src.knowledge.id } : {}), layer: src.layer }), overridden: () => applied })) {
      this.d.audit?.(ctx.conversationId, ctx.runId, payload);
    }
    return ok(resultsText(src, results));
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
