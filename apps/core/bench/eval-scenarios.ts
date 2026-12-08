/**
 * `pnpm eval:bim --scenario ...`: the scenario evals (apps/core/src/evals/scenario.ts) on the fake
 * Revit add-in (apps/core/test/scenarioAddin.ts).
 *
 *   pnpm eval:bim --scenario --check                                 self-test, offline (CI)
 *   pnpm eval:bim --scenario --account ollama --model <model id>     every scenario on one model
 *   pnpm eval:bim --scenario --base-url http://127.0.0.1:8080/v1 --model <id>
 *
 * Options: --item sheet-names-upper,doors-fire-rating-vi  --timeout 300 (s per scenario)
 *          --note "..."  --no-save  --out <folder>  --verbose
 *
 * A run with a model saves evals/bim/scenarios/results/<date>-<account>-<model>.json: only what
 * was measured (checks, steps, tokens as the provider reported them, time).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadScenarios, runScenario, ScriptedAgent, summarizeScenarios, validateScenarios, type ScenarioResult } from "../src/evals/scenario.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SCENARIO_ADDIN_TOOLS, startScenarioAddin } from "../test/scenarioAddin.js";

export interface ScenarioCommandOptions {
  check?: boolean;
  account?: string;
  model?: string;
  "base-url"?: string;
  item?: string;
  timeout?: string;
  note?: string;
  out?: string;
  "no-save"?: boolean;
  verbose?: boolean;
}

function line(r: ScenarioResult, n: number, of: number, verbose: boolean): string[] {
  const mark = r.error ? "ERR " : r.score === 1 ? "pass" : "FAIL";
  const out = [`[${n}/${of}] ${mark} ${r.id} ${Math.round(r.score * 100)} %  ${r.steps} turns, ${r.inputTokens + r.outputTokens} tokens, ${(r.durationMs / 1000).toFixed(1)} s${r.error ? `  ${r.error}` : ""}`];
  for (const c of r.checks.filter((x) => verbose || !x.ok)) out.push(`      ${c.ok ? "ok " : "no "} ${c.label}${c.detail ? ` (${c.detail})` : ""}`);
  return out;
}

/** Runs the scenario command; returns the exit code. `registry` builds the Core's provider accounts. */
export async function scenarioCommand(o: ScenarioCommandOptions, setDir: string, registry: () => ProviderRegistry, machine: () => object): Promise<number> {
  const dir = join(setDir, "scenarios");
  const all = loadScenarios(dir);
  const only = o.item ? new Set(o.item.split(",")) : undefined;
  const todo = all.filter((s) => !only || only.has(s.id));
  if (!todo.length) {
    console.error("No scenarios match --item.");
    return 2;
  }
  const timeoutMs = Number(o.timeout ?? 300) * 1000;

  if (o.check) {
    const problems = validateScenarios(all, new Set(SCENARIO_ADDIN_TOOLS.map((t) => t.name)));
    for (const p of problems) console.error(p);
    if (problems.length) {
      console.log(`${problems.length} problem(s)`);
      return 1;
    }
    // Each reference (a perfect agent) must score 1, and an agent that does nothing must not.
    let bad = 0;
    for (const sc of todo) {
      const play = (turns: ConstructorParameters<typeof ScriptedAgent>[0]) => {
        const providers = new ProviderRegistry();
        providers.add({ id: "scripted", kind: "mock", label: "Scripted agent", credential: "none" }, new ScriptedAgent(turns));
        return runScenario(sc, { providers, accountId: "scripted", model: "scripted", startAddin: startScenarioAddin, timeoutMs });
      };
      const ref = await play(sc.reference);
      const idle = await play([{ text: "Nothing to change." }]);
      const ok = ref.score === 1 && !ref.error && idle.score < 1;
      if (!ok) {
        bad++;
        console.error(`${sc.id}: reference ${Math.round(ref.score * 100)} %${ref.error ? ` (${ref.error})` : ""}, idle agent ${Math.round(idle.score * 100)} %`);
        for (const c of ref.checks.filter((x) => !x.ok)) console.error(`      no  ${c.label}${c.detail ? ` (${c.detail})` : ""}`);
      }
    }
    console.log(bad ? `${bad} scenario(s) fail their self-test` : `OK: ${todo.length} scenarios; every reference scores 100 % on the fake Revit add-in and an idle agent does not.`);
    return bad ? 1 : 0;
  }

  const providers = registry();
  const accountId = o.account ?? (o["base-url"] ? "url" : undefined);
  const account = accountId ? providers.account(accountId) : undefined;
  if (!account) {
    console.error(`Give --account (one of: ${providers.list().map((a) => a.id).join(", ")}) or --base-url, or --check. --list shows the models.`);
    return 2;
  }
  if (!o.model) {
    const models = await providers.get(account.id)!.listModels().catch(() => []);
    console.error(`Give --model. ${account.label} lists: ${models.map((m) => m.id).join(", ") || "nothing (is it running?)"}`);
    return 2;
  }
  const stop = new AbortController();
  process.on("SIGINT", () => stop.abort());
  const startedAt = new Date().toISOString();
  console.log(`Scenarios: ${todo.length}, ${account.label} (${account.where ?? "?"}), model ${o.model}`);
  const results: ScenarioResult[] = [];
  for (const [n, sc] of todo.entries()) {
    if (stop.signal.aborted) break;
    const r = await runScenario(sc, { providers, accountId: account.id, model: o.model, startAddin: startScenarioAddin, timeoutMs, signal: stop.signal });
    results.push(r);
    for (const l of line(r, n + 1, todo.length, !!o.verbose)) console.log(l);
  }
  const summary = summarizeScenarios(results);
  console.log(`\nScore ${Math.round(summary.score * 100)} % (${summary.passed}/${summary.scenarios} scenarios fully right, ${summary.errors} errors), ${summary.steps} turns, ${summary.inputTokens} input + ${summary.outputTokens} output tokens`);
  if (!o["no-save"]) {
    const out = o.out ?? join(dir, "results");
    mkdirSync(out, { recursive: true });
    const file = join(out, `${startedAt.slice(0, 10)}-${account.id}-${o.model.replace(/[^A-Za-z0-9._-]+/g, "_")}.json`);
    const run = {
      kind: "scenarios",
      account: { id: account.id, kind: account.kind, label: account.label, ...(account.where ? { where: account.where } : {}) },
      model: o.model,
      ...(o.note ? { note: o.note } : {}),
      machine: machine(),
      startedAt,
      finishedAt: new Date().toISOString(),
      partial: results.length < all.length,
      summary,
      results,
    };
    writeFileSync(file, JSON.stringify(run, null, 1) + "\n");
    console.log(`Saved ${file}`);
  }
  return 0;
}
