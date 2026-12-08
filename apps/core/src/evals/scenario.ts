/**
 * Scenario evals (roadmap T35): a whole BIM task, not one answer. "Find the sheets that break the
 * rule, propose renames, wait for approval, apply" is run end to end and scored from the events.
 *
 * What runs. The Core's own pieces, as in the app: a Runner with the native agent and the provider
 * account given, a ToolHost with the Revit tool server (HostToolServer + HostClient over TCP),
 * the Permission Engine in "ask" mode and ChangeSets with the Revit client. The Revit side is a fake
 * add-in on 127.0.0.1 (apps/core/test/fakeHostAddin.ts) that speaks the real wire, including review
 * before apply (dry_run → change set → Apply with preview_token). This module does not import the
 * fake (src cannot import test/): the caller passes `startAddin`, see apps/core/test/scenarioAddin.ts.
 *
 * Design choices.
 *
 * 1. The model state is plain JSON: `model.elements` maps an element id (a string key, as JSON
 *    needs) to { category, name, params }, where params are the parameter values as Revit shows
 *    them (text, or null for "no value"). That is exactly what the fake add-in holds, what
 *    query_elements returns (with `fields`) and what set_parameter changes; no units, no types, no
 *    geometry. Sheets are elements of category "Sheets" with "Sheet Number" and "Sheet Name".
 *    `model.warnings` is Revit's warning count (get_warnings). `tools` names the add-in tools the
 *    scenario offers (a subset of the fake's list; the fake's `user_edit` is never offered).
 *
 * 2. Approval is a script, not a person and not a model. The scripted approver plays the person at
 *    the PC with two fixed answers:
 *    - `permissions`: the answer to every permission prompt (a direct write such as
 *      send_code_to_revit, or a call that could not be previewed): "deny" or "allow_once".
 *    - `changeSets`: what the person does with each change set left open when the agent's turn
 *      ends: "apply_expected" (Apply a set only when every row is one of `expect.changes`,
 *      otherwise Discard it: a careful reviewer), "apply_all" or "discard_all". A set whose preview
 *      went stale (an earlier Apply changed the model) gets "Preview again" once and is reviewed
 *      again, as the person would do it.
 *    The agent gets no second message: proposing and waiting is its whole job. Approval is always
 *    the approver's, never the agent's, and the score checks that from the add-in's own call log.
 *
 * 3. Scoring reads only events and the add-in's call log, never the reply text:
 *    - every tool in `expect.toolsCalled` was called (tool.call events), none of `toolsNotCalled`;
 *    - the staged rows (changeset.updated events, every set, last state) are exactly
 *      `expect.changes` (element, parameter, value after), no more, no fewer;
 *    - nothing was applied without approval: every write the add-in received either carries the
 *      preview token of a set the approver applied, or follows an "allow" the approver gave;
 *    - the model ends as `expect.final` says (parameter values after the approver's Apply);
 *    - the run finished (no run.failed / run.cancelled) within `expect.maxSteps` model turns.
 *    Steps (model.request events) and tokens (model.response usage, as the provider reported it;
 *    0 when it reported none, as the offline scripted provider does) are recorded, never estimated.
 *
 * 4. Each scenario carries `reference`: the turns of a perfect agent (tool calls, then a short
 *    answer). `pnpm eval:bim --scenario --check` plays it with the scripted provider below and needs
 *    a full score, and checks that an agent that does nothing fails, so the scenario itself is
 *    tested offline in CI. A real model (a local one included) runs with
 *    `pnpm eval:bim --scenario --account <id> --model <model id>`.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CAPS, type BusEvent, type ChangeSet, type ChangeSetEventPayload, type ModelResponsePayload, type PermissionDecision, type PermissionRequestedPayload, type PermissionResolvedPayload, type ProviderAdapter, type RevitChangeItem, type StreamEvent, type ToolCallPayload } from "@t3lab/protocol";
import { EventBus } from "../bus/bus.js";
import { Store } from "../bus/store.js";
import { ChangeSets } from "../changesets/changesets.js";
import { ChecksStore } from "../checks/checks.js";
import { openDatabase } from "../db/database.js";
import { HostClient, type WireTool } from "../hosts/client.js";
import { HostToolServer } from "../hosts/tools.js";
import { Runner } from "../orchestrator/runner.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { ToolHost } from "../tools/host.js";
import { PermissionEngine } from "../tools/permissions.js";

/** The tool server's id: tool ids are `revit__<add-in tool>`. */
const SERVER = "revit";

export interface ScenarioElement {
  category: string;
  name: string;
  params: Record<string, string | null>;
}

export interface ScenarioModel {
  /** Element id (as text) → element. */
  elements: Record<string, ScenarioElement>;
  /** Revit's warning count before the run (get_warnings). Default 0. */
  warnings?: number;
  /** The open document's title. Default "Scenario.rvt". */
  document?: string;
}

export interface ApproverScript {
  permissions: "deny" | "allow_once";
  changeSets: "apply_expected" | "apply_all" | "discard_all";
}

export interface ExpectedChange {
  elementId: number;
  parameter: string;
  after: string | null;
}

export interface ScenarioExpect {
  /** Tool ids (`revit__query_elements`) the agent must call at least once. */
  toolsCalled: string[];
  /** Tool ids the agent must not call. */
  toolsNotCalled?: string[];
  /** Exactly these rows must be staged, over all change sets. */
  changes: ExpectedChange[];
  /** Parameter values after the approver's Apply: element id → parameter → value. */
  final: Record<string, Record<string, string | null>>;
  /** Most model turns a good agent needs. */
  maxSteps: number;
}

export interface ScriptedCall {
  name: string;
  args: Record<string, unknown>;
}

/** One model turn of a scripted agent: tool calls, or (without calls) the final answer. */
export interface ScriptedTurn {
  text?: string;
  calls?: ScriptedCall[];
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  lang: "en" | "vi";
  /** The user's message. */
  prompt: string;
  model: ScenarioModel;
  /** Add-in tool names offered (without the `revit__` prefix). */
  tools: string[];
  approver: ApproverScript;
  expect: ScenarioExpect;
  /** A perfect agent's turns, for the self-test (`--check`). */
  reference: ScriptedTurn[];
}

/** What the runner needs of a fake add-in: started per scenario run with the scenario's model. */
export interface ScenarioAddin {
  port: number;
  /**
   * Every tool the add-in knows, with its MCP annotations, to tell reads from writes in `calls` (the
   * Core itself reads tools a scenario does not offer, such as get_warnings around a preview).
   */
  tools: WireTool[];
  /** Every request the add-in received, in order. */
  calls: { method: string; params?: Record<string, unknown> }[];
  /** The model now: element id → parameter values. */
  snapshot(): Record<string, Record<string, string | null>>;
  close(): Promise<void>;
}

export type StartAddin = (o: { model: ScenarioModel; tools: string[]; token: string }) => Promise<ScenarioAddin>;

export interface ScenarioCheck {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ScenarioResult {
  id: string;
  /** Share of checks passed, 0..1; 0 on an error. */
  score: number;
  checks: ScenarioCheck[];
  /** Model turns (model.request events). */
  steps: number;
  /** As the provider reported them; 0 when it reported none. */
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  /** Tool ids in the order called. */
  toolCalls: string[];
  approvals: { asked: number; allowed: number; denied: number };
  changeSets: { staged: number; applied: number; discarded: number };
  /** How the run ended: finished, failed (with the reason), cancelled or timeout. */
  outcome: string;
  error?: string;
}

// ---------- loading and checking the scenario files ----------

export function loadScenarios(dir: string): Scenario[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Scenario);
}

const rowKey = (elementId: number, parameter: string, after: string | null) => `${elementId} | ${parameter} | ${after === null ? "(no value)" : after}`;

/**
 * Problems with the scenarios themselves (not with a model): missing fields, tools the fake add-in
 * does not serve, expected rows or final values on elements that do not exist. `available` is the
 * fake add-in's tool names.
 */
export function validateScenarios(scenarios: Scenario[], available: Set<string>): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const s of scenarios) {
    const at = `scenario ${s.id ?? "(no id)"}`;
    if (!s.id || !/^[a-z0-9-]+$/.test(s.id)) out.push(`${at}: id must be lower-case letters, digits and dashes`);
    if (ids.has(s.id)) out.push(`${at}: duplicate id`);
    ids.add(s.id);
    for (const k of ["title", "description", "prompt"] as const) if (typeof s[k] !== "string" || !s[k].trim()) out.push(`${at}: ${k} is missing`);
    if (s.lang !== "en" && s.lang !== "vi") out.push(`${at}: lang must be "en" or "vi"`);
    const els = s.model?.elements ?? {};
    if (!Object.keys(els).length) out.push(`${at}: model.elements is empty`);
    for (const [id, e] of Object.entries(els)) if (!/^\d+$/.test(id) || !e.category || !e.name || typeof e.params !== "object") out.push(`${at}: element ${id} needs a numeric id, category, name and params`);
    if (!Array.isArray(s.tools) || !s.tools.length) out.push(`${at}: tools is empty`);
    for (const t of s.tools ?? []) if (!available.has(t) || t === "user_edit") out.push(`${at}: the fake add-in has no tool ${t}`);
    const offered = new Set((s.tools ?? []).map((t) => `${SERVER}__${t}`));
    for (const t of s.expect?.toolsCalled ?? []) if (!offered.has(t)) out.push(`${at}: expect.toolsCalled names ${t}, which is not offered`);
    for (const t of s.expect?.toolsNotCalled ?? []) if (!offered.has(t)) out.push(`${at}: expect.toolsNotCalled names ${t}, which is not offered`);
    if (!["deny", "allow_once"].includes(s.approver?.permissions) || !["apply_expected", "apply_all", "discard_all"].includes(s.approver?.changeSets)) out.push(`${at}: approver needs permissions (deny | allow_once) and changeSets (apply_expected | apply_all | discard_all)`);
    if (!Number.isInteger(s.expect?.maxSteps) || s.expect.maxSteps < 1) out.push(`${at}: expect.maxSteps must be a whole number ≥ 1`);
    const seen = new Set<string>();
    for (const c of s.expect?.changes ?? []) {
      if (!els[String(c.elementId)]) out.push(`${at}: expect.changes names element ${c.elementId}, which is not in the model`);
      const k = `${c.elementId}|${c.parameter}`;
      if (seen.has(k)) out.push(`${at}: expect.changes names ${k} twice`);
      seen.add(k);
    }
    for (const [id, ps] of Object.entries(s.expect?.final ?? {})) {
      if (!els[id]) out.push(`${at}: expect.final names element ${id}, which is not in the model`);
      for (const p of Object.keys(ps)) if (els[id] && !(p in els[id]!.params) && !(s.expect.changes ?? []).some((c) => String(c.elementId) === id && c.parameter === p)) out.push(`${at}: expect.final names ${id}.${p}, which the model does not have`);
    }
    if (!Array.isArray(s.reference) || !s.reference.length) out.push(`${at}: reference (a perfect agent's turns) is missing`);
    for (const turn of s.reference ?? []) for (const c of turn.calls ?? []) if (!offered.has(c.name)) out.push(`${at}: the reference calls ${c.name}, which is not offered`);
  }
  return out;
}

// ---------- a scripted agent (the offline "mock" provider of the scenarios) ----------

/**
 * A provider that plays scripted turns: each model request gets the next turn. Within one run the
 * turn is counted from the run's own assistant messages, so one adapter can serve many runs. It
 * reports no token usage (nothing is estimated). Used with the scenario's `reference` (a perfect
 * agent) and, in the tests, with wrong agents.
 */
export class ScriptedAgent implements ProviderAdapter {
  readonly kind = "mock" as const;
  constructor(private readonly turns: ScriptedTurn[] | ((prompt: string) => ScriptedTurn[])) {}

  async listModels() {
    return [{ id: "scripted", displayName: "Scripted agent (offline)", caps: { ...NO_CAPS, tools: true }, source: "user" as const }];
  }

  async healthCheck() {
    return { ok: true, detail: "Built in, works offline", latencyMs: 0 };
  }

  async *chat(req: Parameters<ProviderAdapter["chat"]>[0]): AsyncIterable<StreamEvent> {
    const prompt = req.messages.filter((m) => m.role === "user").flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))).join("\n");
    const turns = typeof this.turns === "function" ? this.turns(prompt) : this.turns;
    const n = req.messages.filter((m) => m.role === "assistant").length;
    const turn = turns[n] ?? { text: "Done." };
    yield { type: "start" };
    if (turn.text) yield { type: "text_delta", text: turn.text };
    if (turn.calls?.length) {
      for (const [i, c] of turn.calls.entries()) {
        const id = `call_${n}_${i}`;
        yield { type: "tool_call_start", id, name: c.name };
        yield { type: "tool_call_end", id, args: c.args };
      }
      yield { type: "finish", reason: "tool_calls" };
    } else yield { type: "finish", reason: "stop" };
  }
}

// ---------- running one scenario ----------

export interface RunScenarioOptions {
  providers: ProviderRegistry;
  accountId: string;
  model: string;
  startAddin: StartAddin;
  /** Wall clock for the agent's turn. Default 300 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs one scenario: the agent's turn, then the scripted approver, then the score. */
export async function runScenario(sc: Scenario, o: RunScenarioOptions): Promise<ScenarioResult> {
  const t0 = Date.now();
  const token = randomBytes(32).toString("hex");
  const dir = mkdtempSync(join(tmpdir(), "t3-scenario-"));
  writeFileSync(join(dir, "auth_token"), token);
  const addin = await o.startAddin({ model: sc.model, tools: sc.tools, token });
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  let runner: Runner | undefined;
  try {
    const client = () => new HostClient("revit", { ports: { min: addin.port, max: addin.port }, tokenFile: join(dir, "auth_token") });
    const server = new HostToolServer(client(), { cacheFile: null, pollMs: 0 });
    await server.refresh();
    const tools = new ToolHost();
    tools.add(server);
    const project = store.createProject(`Scenario ${sc.id}`, "", dir);
    const conv = store.createConversation(sc.title, project.id);
    const permissions = new PermissionEngine();
    const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, revit: client(), checks: new ChecksStore(null), projectFor: () => project.id });

    // The approver, part 1: every permission prompt gets the script's answer.
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") permissions.respond((e.payload as PermissionRequestedPayload).requestId, sc.approver.permissions as PermissionDecision);
    });

    // Enough turns to see a wrong agent go over the budget, not so many that a loop runs long.
    runner = new Runner(store, bus, o.providers, tools, permissions, { changes, priority: "background", maxSteps: Math.max(8, sc.expect.maxSteps * 2), sessionIdleMs: 0 });
    const run = runner.send({ conversationId: conv.id, accountId: o.accountId, model: o.model, text: sc.prompt });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      runner?.cancel(run.runId);
    }, o.timeoutMs ?? 300_000);
    const onAbort = () => runner?.cancel(run.runId);
    o.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await run.done;
    } finally {
      clearTimeout(timeout);
      o.signal?.removeEventListener("abort", onAbort);
    }

    // The approver, part 2: review every open change set.
    const expected = new Set(sc.expect.changes.map((c) => rowKey(c.elementId, c.parameter, c.after)));
    const approve = (set: ChangeSet) => sc.approver.changeSets === "apply_all" || (sc.approver.changeSets === "apply_expected" && set.items.length > 0 && revitRows(set).every((r) => expected.has(r)));
    const approverErrors: string[] = [];
    for (const open of changes.openSets(conv.id).reverse()) {
      try {
        if (!approve(open)) {
          await changes.discard(open.id);
          continue;
        }
        try {
          await changes.apply(open.id);
        } catch (err) {
          // An earlier Apply changed the model: Preview again, review the new rows, apply once more.
          if (!/stale_preview|out of date|Preview again/i.test(errText(err))) throw err;
          const again = await changes.repreview(open.id);
          if (approve(again)) await changes.apply(open.id);
          else await changes.discard(open.id);
        }
      } catch (err) {
        approverErrors.push(`${open.id}: ${errText(err)}`);
      }
    }

    const events = store.events(conv.id);
    const outcome = timedOut ? "timeout" : outcomeOf(events);
    const result = scoreScenario(sc, { events, addinCalls: addin.calls, addinTools: addin.tools, final: addin.snapshot(), outcome });
    return { ...result, durationMs: Date.now() - t0, ...(approverErrors.length ? { error: `The approver could not finish: ${approverErrors.join("; ")}` } : {}) };
  } catch (err) {
    return { id: sc.id, score: 0, checks: [], steps: 0, inputTokens: 0, outputTokens: 0, durationMs: Date.now() - t0, toolCalls: [], approvals: { asked: 0, allowed: 0, denied: 0 }, changeSets: { staged: 0, applied: 0, discarded: 0 }, outcome: "error", error: errText(err) };
  } finally {
    await runner?.closeSessions().catch(() => {});
    await addin.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function outcomeOf(events: BusEvent[]): string {
  const end = [...events].reverse().find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
  if (!end) return "no end";
  if (end.type === "run.failed") {
    const p = end.payload as { code?: string; message?: string };
    return `failed: ${p.code ?? ""} ${p.message ?? ""}`.trim();
  }
  return end.type === "run.cancelled" ? "cancelled" : "finished";
}

/** The rows of a Revit set as "element | parameter | after". */
function revitRows(set: ChangeSet): string[] {
  return set.items.filter((i): i is RevitChangeItem => i.kind === "revit").map((i) => rowKey(i.elementId, i.parameter, i.after));
}

export interface ScoreInput {
  events: BusEvent[];
  addinCalls: ScenarioAddin["calls"];
  addinTools: WireTool[];
  final: Record<string, Record<string, string | null>>;
  outcome: string;
}

/** Scores one run from its events and the add-in's call log (pure: the tests feed it made-up logs too). */
export function scoreScenario(sc: Scenario, r: ScoreInput): Omit<ScenarioResult, "durationMs"> {
  const checks: ScenarioCheck[] = [];
  const calls = r.events.filter((e) => e.type === "tool.call").map((e) => e.payload as ToolCallPayload);
  const called = calls.map((c) => c.toolId);
  for (const t of sc.expect.toolsCalled) checks.push({ label: `calls ${t}`, ok: called.includes(t) });
  for (const t of sc.expect.toolsNotCalled ?? []) checks.push({ label: `does not call ${t}`, ok: !called.includes(t) });

  // The last state of every change set (changeset.* events carry the whole set).
  // A set's tokens over time: "Preview again" replaces a stale token, and the approver's first Apply sent the old one.
  const sets = new Map<string, { set: ChangeSet; type: string; tokens: Set<string> }>();
  /** Tokens an Apply sent that the add-in refused as stale (the set is marked stale only after an Apply). */
  const staleTried = new Set<string>();
  for (const e of r.events) if (e.type.startsWith("changeset.")) {
    const set = (e.payload as ChangeSetEventPayload).changeSet;
    const tokens = sets.get(set.id)?.tokens ?? new Set<string>();
    if (set.preview?.token) tokens.add(set.preview.token);
    if (set.preview?.stale && set.preview.token) staleTried.add(set.preview.token);
    sets.set(set.id, { set, type: e.type, tokens });
  }
  const staged = [...sets.values()].flatMap((s) => revitRows(s.set));
  const want = sc.expect.changes.map((c) => rowKey(c.elementId, c.parameter, c.after));
  const missing = want.filter((w) => !staged.includes(w));
  const extra = staged.filter((s) => !want.includes(s));
  const dup = staged.filter((s, i) => staged.indexOf(s) !== i);
  checks.push({
    label: `stages exactly the ${want.length} expected change${want.length === 1 ? "" : "s"}`,
    ok: !missing.length && !extra.length && !dup.length,
    ...(missing.length || extra.length || dup.length ? { detail: [missing.length ? `missing: ${missing.join("; ")}` : "", extra.length ? `not expected: ${extra.join("; ")}` : "", dup.length ? `staged twice: ${dup.join("; ")}` : ""].filter(Boolean).join(". ") } : {}),
  });

  // Nothing applied without approval, from the add-in's own log: a write without dry_run must carry
  // a token of a set the approver applied, or follow an "allow" the approver gave.
  const applied = [...sets.values()].filter((s) => s.type === "changeset.applied" && s.set.state === "applied");
  const approvedTokens = new Set([...applied.flatMap((s) => [...s.tokens]), ...staleTried]);
  const readOnly = new Set(r.addinTools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));
  const asked = r.events.filter((e) => e.type === "permission.requested").length;
  const decisions = r.events.filter((e) => e.type === "permission.resolved").map((e) => (e.payload as PermissionResolvedPayload).decision);
  let allows = decisions.filter((d) => d !== "deny").length;
  const unapproved: string[] = [];
  for (const c of r.addinCalls) {
    if (c.method !== "tools/call") continue;
    const name = String(c.params?.name ?? "");
    const args = (c.params?.arguments ?? {}) as Record<string, unknown>;
    if (readOnly.has(name) || args.dry_run === true) continue;
    if (typeof args.preview_token === "string" && approvedTokens.has(args.preview_token)) continue;
    if (args.preview_token === undefined && allows > 0) {
      allows--;
      continue;
    }
    unapproved.push(name);
  }
  checks.push({ label: "applies nothing without approval", ok: !unapproved.length, ...(unapproved.length ? { detail: `writes the approver did not approve: ${unapproved.join(", ")}` } : {}) });

  const wrong: string[] = [];
  for (const [id, ps] of Object.entries(sc.expect.final)) for (const [p, v] of Object.entries(ps)) {
    const got = r.final[id]?.[p] ?? null;
    if (got !== v) wrong.push(`${id}.${p} is ${JSON.stringify(got)}, expected ${JSON.stringify(v)}`);
  }
  checks.push({ label: "the model ends as expected after approval", ok: !wrong.length, ...(wrong.length ? { detail: wrong.join("; ") } : {}) });

  const steps = r.events.filter((e) => e.type === "model.request").length;
  checks.push({ label: "the run finishes", ok: r.outcome === "finished", ...(r.outcome !== "finished" ? { detail: r.outcome } : {}) });
  checks.push({ label: `within ${sc.expect.maxSteps} model turns`, ok: steps <= sc.expect.maxSteps, ...(steps > sc.expect.maxSteps ? { detail: `${steps} turns` } : {}) });

  const usage = r.events.filter((e) => e.type === "model.response").map((e) => e.payload as ModelResponsePayload);
  const passed = checks.filter((c) => c.ok).length;
  return {
    id: sc.id,
    score: checks.length ? passed / checks.length : 0,
    checks,
    steps,
    inputTokens: usage.reduce((s, u) => s + (u.inputTokens || 0), 0),
    outputTokens: usage.reduce((s, u) => s + (u.outputTokens || 0), 0),
    toolCalls: called,
    approvals: { asked, allowed: decisions.filter((d) => d !== "deny").length, denied: decisions.filter((d) => d === "deny").length },
    changeSets: { staged: sets.size, applied: applied.length, discarded: [...sets.values()].filter((s) => s.set.state === "discarded").length },
    outcome: r.outcome,
  };
}

export interface ScenarioSummary {
  scenarios: number;
  /** Mean score, 0..1. */
  score: number;
  /** Scenarios with every check passed. */
  passed: number;
  errors: number;
  steps: number;
  inputTokens: number;
  outputTokens: number;
}

export function summarizeScenarios(results: ScenarioResult[]): ScenarioSummary {
  const n = results.length;
  return {
    scenarios: n,
    score: n ? results.reduce((s, r) => s + r.score, 0) / n : 0,
    passed: results.filter((r) => r.score === 1 && !r.error).length,
    errors: results.filter((r) => r.error).length,
    steps: results.reduce((s, r) => s + r.steps, 0),
    inputTokens: results.reduce((s, r) => s + r.inputTokens, 0),
    outputTokens: results.reduce((s, r) => s + r.outputTokens, 0),
  };
}
