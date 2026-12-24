/**
 * Rule packs as project checks (card BK03): a check of kind `rule_pack` runs the rules of a pack on
 * facts read from Revit and gives one CheckResult per rule. It runs after a change set is applied
 * (ChangeSets, scope "changed" for item rules) and in the checks step of a scheduled run (scope
 * "document"). No model is called; the only calls are read tools from REVIT_FACT_SOURCES.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyRuleOverrides, MAX_CHECK_FAILURES, MODEL_HEALTH_TOOL, MODEL_HEALTH_TOOL_ALIASES, parseRulePack, type CheckDef, type CheckResult, type RulePack } from "@t3lab/protocol";
import { resultJson } from "../hosts/client.js";
import { errorResult, readElementValues, type RevitRead } from "../checks/checks.js";
import { elementNeeds, evaluatePack, factSources, UNKNOWN_SOURCE, type Facts, type RuleOutcome } from "./engine.js";

type RulePackCheck = Extract<CheckDef, { kind: "rule_pack" }>;

/** Where rule_pack checks find their packs. */
export interface RulePackSource {
  /** `look.projectRoot`: the open project's folder, for packs in its `.t3lab/packs/` (PackRegistry). */
  get(id: string, look?: { projectRoot?: string | null }): RulePack | undefined;
}

/**
 * The Revit read tools a rule may name as its fact source, with the arguments they are called with.
 * Only these are called: a rule file cannot make the engine call a tool that writes. The names
 * follow the add-in (thanhtranarch/t3lab_mcp, hosts/revit); BK06 confirms them and adds model_health_stats.
 */
export const REVIT_FACT_SOURCES: Readonly<Record<string, { tool: string; args: Record<string, unknown> }>> = {
  model_health_stats: { tool: "model_health_stats", args: {} },
  get_warnings: { tool: "get_warnings", args: { limit: 1000 } },
  get_revit_context: { tool: "get_revit_context", args: {} },
  model_overview: { tool: "model_overview", args: {} },
  list_views: { tool: "list_views", args: {} },
  list_sheets: { tool: "list_sheets", args: {} },
  list_datums: { tool: "list_datums", args: {} },
  list_links: { tool: "list_links", args: {} },
  list_worksets: { tool: "list_worksets", args: {} },
};

/**
 * Facts the Core works out itself rather than reading from Revit (they are filled by `derive`):
 * `health_history` holds the change since the last health run of the model (BK08).
 */
export const DERIVED_SOURCES: readonly string[] = ["health_history"];

/** The source `elements.<Category,Category>`: element rows from query_elements (id, category, name, values of the named parameters). */
export const ELEMENTS_SOURCE = "elements";

export interface FactReadOptions {
  /**
   * The tool names the Revit add-in offers now (found at run time). A source whose tool is not
   * offered is "not checked" with a note, never called. Unknown (undefined): every source is tried.
   */
  available?: readonly string[];
  /** `elements` source: the categories list (as written in the rule) → the parameters to read. */
  elements?: ReadonlyMap<string, readonly string[]>;
}

/** The add-in tool that answers a fact source, given what the add-in offers (model_health_stats may have another name). */
export function toolFor(source: string, available?: readonly string[]): string | undefined {
  const src = Object.hasOwn(REVIT_FACT_SOURCES, source) ? REVIT_FACT_SOURCES[source] : undefined;
  if (!src) return undefined;
  if (!available) return src.tool;
  if (source === MODEL_HEALTH_TOOL) return MODEL_HEALTH_TOOL_ALIASES.find((n) => available.includes(n));
  return available.includes(src.tool) ? src.tool : undefined;
}

/** Reads each named source once. A source that is not in the list, or whose read fails, is an error for its rules. */
export async function readRevitFacts(sources: readonly string[], read: RevitRead, pin: Record<string, unknown> = {}, o: FactReadOptions = {}): Promise<Facts> {
  const facts: Facts = { values: {}, errors: {} };
  for (const s of new Set(sources)) {
    if (DERIVED_SOURCES.includes(s)) continue;
    if (s === ELEMENTS_SOURCE) {
      if (o.available && !o.available.includes("query_elements")) {
        facts.errors![s] = "query_elements is not offered by this Revit add-in";
        continue;
      }
      const byCats: Record<string, unknown> = {};
      try {
        for (const [cats, params] of o.elements ?? []) {
          byCats[cats] = await readElementValues(read, { key: cats, categories: cats.split(",").map((c) => c.trim()).filter(Boolean), parameters: [...params] }, pin);
        }
        facts.values[s] = byCats;
      } catch (err) {
        facts.errors![s] = err instanceof Error ? err.message : String(err);
      }
      continue;
    }
    const src = Object.hasOwn(REVIT_FACT_SOURCES, s) ? REVIT_FACT_SOURCES[s] : undefined;
    if (!src) {
      facts.errors![s] = UNKNOWN_SOURCE;
      continue;
    }
    const tool = toolFor(s, o.available);
    if (!tool) {
      facts.errors![s] = s === MODEL_HEALTH_TOOL ? "not offered by this Revit add-in yet (the add-in needs model_health_stats, card BK06): not checked" : `${src.tool} is not offered by this Revit add-in: not checked`;
      continue;
    }
    try {
      facts.values[s] = resultJson<unknown>(await read(tool, { ...src.args, ...pin }));
    } catch (err) {
      facts.errors![s] = err instanceof Error ? err.message : String(err);
    }
  }
  return facts;
}

const STATUS: Record<RuleOutcome["outcome"], CheckResult["status"]> = { pass: "passed", warn: "failed", fail: "failed", error: "error", skipped: "skipped" };

/** One rule's outcome as a check result: id "<check id>:<rule id>", name "<rule id> <title>". */
export function ruleResult(def: CheckDef, pack: RulePack, r: RuleOutcome, maxFailures = MAX_CHECK_FAILURES): CheckResult {
  const ran = r.outcome === "pass" || r.outcome === "warn" || r.outcome === "fail";
  return {
    checkId: `${def.id}:${r.rule.id}`,
    name: `${r.rule.id} ${r.rule.title}`,
    kind: "rule_pack",
    status: STATUS[r.outcome],
    message: r.message,
    failures: r.failures.slice(0, maxFailures),
    failed: r.failed,
    checked: r.checked,
    rule: { pack: pack.pack, version: pack.version, ruleId: r.rule.id, severity: r.rule.severity, ...(ran ? { outcome: r.outcome as "pass" | "warn" | "fail" } : {}), ...(r.value !== undefined ? { value: r.value } : {}) },
    ranAt: new Date().toISOString(),
  };
}

export interface RulePackRunOptions {
  packs?: RulePackSource;
  /** Reads from the Revit add-in. Absent: the checks are reported as skipped. */
  read?: RevitRead;
  /** Added to each read (e.g. revit_document). */
  pin?: Record<string, unknown>;
  /** The open project's folder, so its own packs are found. */
  projectRoot?: string | null;
  /** The elements a change set changed; used by item rules of checks with scope "changed". */
  changedIds?: readonly number[];
  maxFailures?: number;
  /** The tool names the Revit add-in offers (found at run time); see FactReadOptions.available. */
  available?: () => Promise<readonly string[] | undefined>;
  /** Adds facts the Core works out (DERIVED_SOURCES) after the Revit reads, before the rules run. */
  derive?: (facts: Facts) => void;
}

/** Runs the rule_pack checks among `defs` on the open Revit model. Never throws for a rule that fails or cannot run. */
export async function runRulePackChecks(defs: readonly CheckDef[], o: RulePackRunOptions): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const ready: { def: RulePackCheck; pack: RulePack }[] = [];
  for (const def of defs) {
    if (def.kind !== "rule_pack") continue;
    const installed = o.packs?.get(def.pack, { projectRoot: o.projectRoot ?? null });
    if (!installed) {
      out.push(errorResult(def, `Rule pack "${def.pack}" is not installed.`));
      continue;
    }
    const pack = def.overrides?.length ? applyRuleOverrides(installed, def.overrides).pack : installed;
    ready.push({ def, pack });
  }
  if (!ready.length) return out;
  if (!o.read) return [...out, ...ready.map(({ def }) => errorResult(def, "Revit is not available here.", "skipped"))];
  const sources = ready.flatMap(({ def, pack }) => factSources(pack, { host: "revit", ...(def.rules ? { only: def.rules } : {}) }));
  const elements = new Map<string, Set<string>>();
  for (const { def, pack } of ready) {
    for (const [cats, params] of elementNeeds(pack, { host: "revit", ...(def.rules ? { only: def.rules } : {}) })) {
      const set = elements.get(cats) ?? new Set<string>();
      for (const p of params) set.add(p);
      elements.set(cats, set);
    }
  }
  let available: readonly string[] | undefined;
  try {
    available = await o.available?.();
  } catch {
    available = undefined;
  }
  const facts = await readRevitFacts(sources, o.read, o.pin, { ...(available ? { available } : {}), elements: new Map([...elements].map(([k, v]) => [k, [...v]])) });
  o.derive?.(facts);
  for (const { def, pack } of ready) {
    const outcomes = evaluatePack(pack, facts, { host: "revit", ...(def.rules ? { only: def.rules } : {}), ...(def.scope === "changed" && o.changedIds ? { changedIds: o.changedIds } : {}) });
    if (!outcomes.length) out.push(errorResult(def, `Rule pack "${def.pack}" has no enabled Revit rule${def.rules ? " of those picked" : ""}.`, "skipped"));
    for (const r of outcomes) out.push(ruleResult(def, pack, r, o.maxFailures));
  }
  return out;
}

/**
 * The installed rule packs: one `<pack>.json` per pack in a folder (data/rules), read when asked,
 * plus packs added in memory. The knowledge pack loader (packs/loader.ts, BK04) comes first and falls back to it.
 */
export class RulePackStore implements RulePackSource {
  private readonly mem = new Map<string, RulePack>();

  constructor(private readonly dir: string | null) {}

  /** Adds a pack (validated); the same id replaces the one before. */
  add(input: unknown): RulePack {
    const r = parseRulePack(input);
    if (!r.ok) throw new Error(`Not a valid rule pack: ${r.errors.slice(0, 5).join("; ")}`);
    this.mem.set(r.pack.pack, r.pack);
    return r.pack;
  }

  get(id: string): RulePack | undefined {
    const mem = this.mem.get(id);
    if (mem) return mem;
    if (!this.dir || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(id)) return undefined;
    const file = join(this.dir, `${id}.json`);
    if (!existsSync(file)) return undefined;
    try {
      const r = parseRulePack(JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")));
      if (r.ok && r.pack.pack === id) return r.pack;
      console.error(`[core] ${file} not loaded: ${r.ok ? `its pack id is "${r.pack.pack}"` : r.errors[0]}`);
    } catch (err) {
      console.error(`[core] ${file} not loaded: ${err instanceof Error ? err.message : String(err)}`);
    }
    return undefined;
  }

  /** The ids of the packs there are. */
  list(): string[] {
    const ids = new Set(this.mem.keys());
    if (this.dir && existsSync(this.dir)) for (const f of readdirSync(this.dir)) if (f.endsWith(".json")) ids.add(f.slice(0, -5));
    return [...ids].sort();
  }
}
