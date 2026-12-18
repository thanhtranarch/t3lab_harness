/**
 * Runs the offline BIM eval set (evals/bim, docs/architecture.md 4.6) against one model:
 *
 *   pnpm eval:bim --list                                   accounts and their models
 *   pnpm eval:bim --account ollama --model <model id>      the whole set, results saved
 *   pnpm eval:bim --base-url http://192.168.1.20:8080/v1 --model <id>   a server by URL (llama.cpp, vLLM, LM Studio)
 *   pnpm eval:bim --check                                  checks the set itself (no model)
 *   pnpm eval:bim --table                                  rebuilds evals/bim/RESULTS.md from evals/bim/results/
 *   pnpm eval:bim --account ollama --model <id> --baseline <results file>   run, then compare with an earlier run
 *   pnpm eval:bim --scenario [--check | --account ... --model ...]   whole-task scenarios (eval-scenarios.ts)
 *   pnpm eval:bim --account ollama --model <id> --skill <SKILL.md> --group naming --optimizer-model <id> [--optimizer-account <id>] [--candidates 3] [--guard-set]
 *       LM27: an optimizer model rewrites the skill's text; each text is measured on the group; the winner is written next to the skill as <name>.proposed.md (never applied)
 *
 * Options: --group spec-lookup,naming  --item spec-01  --limit 5  --timeout 300 (s per item)
 *          --note "RTX 4070 12 GB"  --no-save  --verbose  --max-drop 5 (points, with --baseline)
 *
 * Accounts are the Core's: cloud keys from the environment (ANTHROPIC_API_KEY, OPENAI_API_KEY,
 * GEMINI_API_KEY), Ollama on T3_OLLAMA_URL, and the custom servers in <data>/accounts.json with
 * their T3_SERVER_KEY_* variables. No model id is built in: pass one from --list.
 * Requests go through the account's inference queue at background priority. A local account
 * needs no internet.
 */
import { cpus, platform, release, totalmem } from "node:os";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CloudProviders, takeCloudSecrets } from "../src/providers/cloudProviders.js";
import { loadConfig } from "../src/config.js";
import { bimDrafts, compareBimRuns, compareLines, loadBimSet, packLines, resultsTable, runBimItem, summarizeBim, validateBimSet, type BimItemResult, type BimPackState, type BimRunFile } from "../src/evals/bim.js";
import { bimToolSpecs } from "../src/evals/bimTools.js";
import { PackRegistry } from "../src/packs/loader.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry, envSecrets } from "../src/providers/registry.js";
import { CustomServers } from "../src/providers/servers.js";
import { classifyHost } from "@t3lab/protocol";
import { scenarioCommand } from "./eval-scenarios.js";
import { skillCommand } from "./optimize-skill.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const setDir = join(repo, "evals", "bim");

const { values: o } = parseArgs({
  options: {
    list: { type: "boolean" },
    check: { type: "boolean" },
    table: { type: "boolean" },
    account: { type: "string" },
    model: { type: "string" },
    "base-url": { type: "string" },
    group: { type: "string" },
    item: { type: "string" },
    limit: { type: "string" },
    timeout: { type: "string" },
    note: { type: "string" },
    out: { type: "string" },
    "no-save": { type: "boolean" },
    verbose: { type: "boolean" },
    baseline: { type: "string" },
    "max-drop": { type: "string" },
    scenario: { type: "boolean" },
    skill: { type: "string" },
    "optimizer-account": { type: "string" },
    "optimizer-model": { type: "string" },
    candidates: { type: "string" },
    "guard-set": { type: "boolean" },
  },
});

/** The real tool schemas the tool-use items offer (nothing is connected or run). */
const toolSpecs = bimToolSpecs;

/** The built-in knowledge packs, for the per-pack lines: version, review state, stale sources (BK19). */
function packState(): (pack: string) => BimPackState | undefined {
  const packs = new PackRegistry({ builtin: fileURLToPath(new URL("../src/knowledge/packs", import.meta.url)) }).list();
  return (id) => {
    const k = packs.find((p) => p.id === id);
    if (!k) return undefined;
    return { version: k.version, review: k.review?.state ?? "draft", ...(k.freshness?.stale ? { stale: true } : {}), ...(k.freshness?.dueOn ? { dueOn: k.freshness.dueOn } : {}), ...(k.freshness?.unconfirmed.length ? { unconfirmed: k.freshness.unconfirmed.map((u) => u.title) } : {}) };
  };
}

function registry(): ProviderRegistry {
  const cfg = loadConfig();
  const secrets = envSecrets();
  const r = ProviderRegistry.fromConfig(cfg, secrets);
  new CloudProviders(r, takeCloudSecrets(), null, false).load();
  const servers = new CustomServers(r, secrets, join(cfg.dataDir, "accounts.json"));
  servers.load();
  if (servers.loadError) console.error(servers.loadError);
  if (o["base-url"]) {
    const url = o["base-url"];
    let where: "this-pc" | "lan" | "cloud" = "cloud";
    try {
      where = classifyHost(new URL(url).hostname);
    } catch {
      throw new Error(`--base-url is not a URL: ${url}`);
    }
    r.add({ id: "url", kind: "openai-compatible", label: `Server at ${url}`, credential: "none", baseUrl: url, where }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url, apiKey: process.env.T3_EVAL_API_KEY }));
  }
  return r;
}

function machine() {
  const c = cpus();
  return { os: `${platform()} ${release()}`, cpu: (c[0]?.model ?? "unknown CPU").replace(/\s+/g, " ").trim(), cores: c.length, ramGb: Math.round(totalmem() / 2 ** 30) };
}

function rebuildTable(): string {
  const set = loadBimSet(setDir);
  const dir = join(setDir, "results");
  const runs = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as BimRunFile) : [];
  const md = readFileSync(join(setDir, "RESULTS.md"), "utf8");
  const start = "<!-- results:start -->";
  const end = "<!-- results:end -->";
  const body = runs.length ? resultsTable(set, runs) : "No runs yet. Run `pnpm eval:bim --account <id> --model <model>` and commit the file it writes to `evals/bim/results/`.";
  const next = md.slice(0, md.indexOf(start) + start.length) + "\n" + body + "\n" + md.slice(md.indexOf(end));
  writeFileSync(join(setDir, "RESULTS.md"), next);
  return `${runs.length} run(s) in evals/bim/RESULTS.md`;
}

async function main(): Promise<number> {
  if (o.scenario) return scenarioCommand(o, setDir, registry, machine);
  const set = loadBimSet(setDir);
  if (o.check) {
    const specs = toolSpecs();
    const problems = validateBimSet(set, new Set(specs.map((s) => s.name)));
    for (const p of problems) console.error(p);
    const n = set.groups.reduce((s, g) => s + g.items.length, 0);
    console.log(problems.length ? `${problems.length} problem(s)` : `OK: ${n} items in ${set.groups.length} groups; every reference passes its checks.`);
    const drafts = bimDrafts(set);
    if (drafts.length) console.log(`${drafts.length} draft item(s) wait for review: ${drafts.join(", ")}`);
    return problems.length ? 1 : 0;
  }
  if (o.table) {
    console.log(rebuildTable());
    return 0;
  }

  const providers = registry();
  if (o.list) {
    for (const a of providers.list()) {
      const models = await providers.get(a.id)!.listModels().then((ms) => ms.map((m) => m.id), (e: Error) => [`(not reachable: ${e.message})`]);
      console.log(`${a.id}  ${a.label}  [${a.where ?? ""}]\n  ${models.join("\n  ") || "(no models)"}`);
    }
    return 0;
  }

  const accountId = o.account ?? (o["base-url"] ? "url" : undefined);
  const account = accountId ? providers.account(accountId) : undefined;
  if (!account) {
    console.error(`Give --account (one of: ${providers.list().map((a) => a.id).join(", ")}) or --base-url. --list shows the models.`);
    return 2;
  }
  if (!o.model) {
    const models = await providers.get(account.id)!.listModels().catch(() => []);
    console.error(`Give --model. ${account.label} lists: ${models.map((m) => m.id).join(", ") || "nothing (is it running?)"}`);
    return 2;
  }
  if (o.skill) return skillCommand({ o, set, providers, accountId: account.id, model: o.model, specs: toolSpecs() });
  // The baseline is read and checked before the run, so a wrong file does not waste a run.
  let baseline: BimRunFile | undefined;
  const maxDrop = Number(o["max-drop"] ?? 5);
  if (!Number.isFinite(maxDrop) || maxDrop < 0) {
    console.error(`--max-drop must be a number of points >= 0, not ${o["max-drop"]}`);
    return 2;
  }
  if (o.baseline) {
    try {
      baseline = JSON.parse(readFileSync(o.baseline, "utf8")) as BimRunFile;
    } catch (e) {
      console.error(`Cannot read the baseline ${o.baseline}: ${e instanceof Error ? e.message : e}`);
      return 2;
    }
    if (baseline.set?.name !== set.name || baseline.set?.version !== set.version) {
      console.error(`Not compared: the baseline is ${baseline.set?.name} v${baseline.set?.version}, the set is ${set.name} v${set.version}. Run the baseline again on this version.`);
      return 2;
    }
    if (baseline.model !== o.model) {
      console.error(`Not compared: the baseline used model ${baseline.model}, this run uses ${o.model}. Compare runs of the same model.`);
      return 2;
    }
  }
  const groups = o.group ? new Set(o.group.split(",")) : undefined;
  const only = o.item ? new Set(o.item.split(",")) : undefined;
  let todo = set.groups.flatMap((g) => (groups && !groups.has(g.group) ? [] : g.items.filter((i) => !only || only.has(i.id)).map((item) => ({ g, item }))));
  if (o.limit) todo = todo.slice(0, Number(o.limit));
  if (!todo.length) {
    console.error("No items match --group / --item.");
    return 2;
  }
  const partial = todo.length < set.groups.reduce((s, g) => s + g.items.length, 0);
  const specs = toolSpecs();
  const startedAt = new Date().toISOString();
  const results: BimItemResult[] = [];
  const stop = new AbortController();
  process.on("SIGINT", () => stop.abort());
  console.log(`${set.name} v${set.version}: ${todo.length} items, ${account.label} (${account.where ?? "?"}), model ${o.model}`);
  for (const [n, { g, item }] of todo.entries()) {
    if (stop.signal.aborted) break;
    const r = await runBimItem(providers, account.id, o.model, set, g, item, specs, { timeoutMs: Number(o.timeout ?? 300) * 1000, signal: stop.signal });
    results.push(r);
    const mark = r.error ? "ERR " : r.score === 1 ? "pass" : "FAIL";
    const t = r.ttftMs !== undefined ? ` first token ${(r.ttftMs / 1000).toFixed(1)} s` : "";
    console.log(`[${n + 1}/${todo.length}] ${mark} ${item.id} ${Math.round(r.score * 100)} %  ${(r.durationMs / 1000).toFixed(1)} s${t}${r.tokensPerSec ? ` ${r.tokensPerSec} tok/s` : ""}${r.error ? `  ${r.error}` : ""}`);
    if (o.verbose || (r.score < 1 && !r.error)) for (const c of r.checks.filter((x) => o.verbose || !x.ok)) console.log(`      ${c.ok ? "ok " : "no "} ${c.label}`);
  }
  const summary = summarizeBim(set, results);
  const run: BimRunFile = {
    set: { name: set.name, version: set.version },
    account: { id: account.id, kind: account.kind, label: account.label, ...(account.where ? { where: account.where } : {}) },
    model: o.model,
    ...(o.note ? { note: o.note } : {}),
    machine: machine(),
    startedAt,
    finishedAt: new Date().toISOString(),
    partial: partial || results.length < todo.length,
    summary,
    results,
  };
  console.log(`\nScore ${Math.round(summary.score * 100)} % (${summary.passed}/${summary.items} items fully right, ${summary.errors} errors)`);
  for (const gs of summary.groups) console.log(`  ${gs.title.padEnd(28)} ${String(Math.round(gs.score * 100)).padStart(3)} %  ${gs.passed}/${gs.items}`);
  if (summary.packs?.length) console.log(["Per knowledge pack:", ...packLines(summary.packs, packState())].join("\n"));
  // A score per model slot (LM22): which slot this model is good enough for.
  for (const ss of summary.slots ?? []) console.log(`  slot ${ss.slot.padEnd(23)} ${String(Math.round(ss.score * 100)).padStart(3)} %  ${ss.passed}/${ss.items}`);
  if (summary.medianTtftMs !== undefined) console.log(`  first token (median) ${(summary.medianTtftMs / 1000).toFixed(1)} s${summary.medianTokensPerSec ? `, ${summary.medianTokensPerSec} tokens/s` : ""}`);
  if (!o["no-save"]) {
    const dir = o.out ?? join(setDir, "results");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${startedAt.slice(0, 10)}-${account.id}-${o.model.replace(/[^A-Za-z0-9._-]+/g, "_")}.json`);
    writeFileSync(file, JSON.stringify(run, null, 1) + "\n");
    console.log(`Saved ${file}`);
    if (!o.out) console.log(rebuildTable());
  }
  if (baseline) {
    const c = compareBimRuns(run, baseline, { maxDrop });
    console.log("\n" + compareLines(c, maxDrop).join("\n"));
    if (!c.ok) return 2;
    if (c.dropped.length) return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
