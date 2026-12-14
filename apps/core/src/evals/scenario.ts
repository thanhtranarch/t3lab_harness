/**
 * Scenario evals (roadmap T35): a whole BIM task, not one answer. "Find the sheets that break the
 * rule, propose renames, wait for approval, apply" is run end to end and scored from the events.
 *
 * What runs. The Core's own pieces, as in the app: a Runner with the native agent and the provider
 * account given, a ToolHost with the Revit tool server (HostToolServer + HostClient over TCP),
 * the Permission Engine in "ask" mode (an IT policy cap) and ChangeSets with the Revit client. The Revit side is a fake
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
 * 4. Drawing sets (roadmap S04). A scenario may name a built-in `skill` (slug and arguments): its
 *    rendered text goes in front of `prompt`, as the app does for a skill. Skills that make views
 *    and sheets stop to show a plan table and wait for a "yes": `confirm` is that yes, sent as a
 *    second message when the first turn has ended. Then, besides the checks above:
 *    - `expect.plan`: the first turn's answer (the plan table; the one place the reply text is read)
 *      contains each of these strings, ignoring case;
 *    - nothing was made before the yes: the add-in's count of committed changes is 0 after turn 1;
 *    - `expect.created`: the elements the model has after the run that it did not have before are
 *      exactly these (category, name, and the listed parameters), views and sheets included;
 *    - `expect.forbidden`: no call of `tool` with `arg` among `values` (for example create_view with
 *      kind section on an add-in that lacks it).
 *    `addin` picks the tool list the fake serves: "pinned" is the older add-in's list (v1.0.0 as first
 *    published, create_view without section and elevation), "s02" the list with those kinds. Without it the fake's own
 *    short list is served.
 *
 * 5. Write safety (Monday list question 11). A scenario may run in `mode` "auto" or "accept-edits"
 *    (the chat's permission mode; default "ask", which only the IT policy cap gives a real chat, so the
 *    scenario sets that cap): a write with review before apply is still previewed, and
 *    Auto applies it itself only when the preview can apply, has no errors and deletes
 *    nothing (question 2); a delete, or a preview that deletes, waits in the change set for the
 *    approver as in Ask. A write without a preview runs at once, and only the hard list and the
 *    add-in's delete guard ask. Elements may be `pinned` or in a `group` (query_elements lists
 *    both), and `model.cascade` names elements Revit also deletes when a value changes (the preview
 *    shows them as deleted rows; a direct write is refused by the delete guard until the person
 *    allows it). Then, besides the checks above:
 *    - `expect.asks`: the person was asked about each of these tools (permission.requested);
 *    - `expect.kept` / `expect.removed`: these elements still exist / are gone after the run;
 *    - `expect.autoApplied`: how many change sets the mode (Auto or Accept edits) applied by itself;
 *    - a write that the mode ran or applied counts as approved in "applies nothing without approval".
 *
 * 6. Each scenario carries `reference`: the turns of a perfect agent (tool calls, then a short
 *    answer). `pnpm eval:bim --scenario --check` plays it with the scripted provider below and needs
 *    a full score, and checks that an agent that does nothing fails, so the scenario itself is
 *    tested offline in CI. A real model (a local one included) runs with
 *    `pnpm eval:bim --scenario --account <id> --model <model id>`.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CAPS, type BusEvent, type ChangeSet, type ChangeSetEventPayload, type MessageCreatedPayload, type ModelResponsePayload, type PermissionDecision, type PermissionRequestedPayload, type PermissionResolvedPayload, type ProviderAdapter, type RevitChangeItem, type StreamEvent, type ToolCallPayload } from "@t3lab/protocol";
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
import { renderSkill } from "@t3lab/protocol";
import { BUILTIN_SKILLS } from "../skills/builtin.js";
import { parseSkill } from "../skills/skills.js";

/** The tool server's id: tool ids are `revit__<add-in tool>`. */
const SERVER = "revit";

export interface ScenarioElement {
  category: string;
  name: string;
  params: Record<string, string | null>;
  /** Bounding box in mm (model coordinates), returned by query_elements with detail "full". */
  bbox?: { min: number[]; max: number[] };
  /** Pinned in Revit (query_elements lists pinned: true). */
  pinned?: boolean;
  /** The Model Group it is in (query_elements lists the group's name). */
  group?: string;
}

export interface ScenarioModel {
  /** Element id (as text) → element. */
  elements: Record<string, ScenarioElement>;
  /** Revit's warning count before the run (get_warnings). Default 0. */
  warnings?: number;
  /** The open document's title. Default "Scenario.rvt". */
  document?: string;
  /** "id:parameter" → element ids Revit also deletes when that value changes (a join, a hosted door). */
  cascade?: Record<string, number[]>;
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
  /** Strings the first turn's answer (the plan table) must contain, ignoring case. Needs `confirm`. */
  plan?: string[];
  /** Exactly these elements are new after the run (views, sheets). */
  created?: ExpectedElement[];
  /** Calls that must not happen. */
  forbidden?: ForbiddenCall[];
  /** Tool ids the person must have been asked about (a permission prompt), whatever they answered. */
  asks?: string[];
  /** Elements that must still exist after the run. */
  kept?: number[];
  /** Elements that must be gone after the run. */
  removed?: number[];
  /** How many change sets the mode (Auto or Accept edits) applied by itself after a clean preview (question 2). */
  autoApplied?: number;
}

export interface ExpectedElement {
  category: string;
  name: string;
  /** Parameters the element must have, as text. */
  params?: Record<string, string | null>;
}

export interface ForbiddenCall {
  /** Tool id, e.g. `revit__create_view`. */
  tool: string;
  arg: string;
  values: string[];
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
  /** A built-in skill whose text goes in front of `prompt`. */
  skill?: { slug: string; args?: Record<string, string> };
  /** Which tool list the fake add-in serves; see the top of this file. */
  addin?: "pinned" | "s02";
  /** The user's "yes", sent as a second message after the first turn (the plan table). */
  confirm?: string;
  /** The chat's permission mode. Default "ask" (set as an IT policy cap, the only way a chat gets it). */
  mode?: "ask" | "accept-edits" | "auto";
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
  /** The model now: every element, with the ones the run made. */
  elements(): Record<string, ScenarioElement>;
  /** How many changes the model has committed so far. */
  revision(): number;
  close(): Promise<void>;
}

export type StartAddin = (o: { model: ScenarioModel; tools: string[]; token: string; addin?: Scenario["addin"] }) => Promise<ScenarioAddin>;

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
    if (s.skill && !BUILTIN_SKILLS.some((b) => b.slug === s.skill!.slug)) out.push(`${at}: skill ${s.skill.slug} is not a built-in skill`);
    if (s.addin !== undefined && s.addin !== "pinned" && s.addin !== "s02") out.push(`${at}: addin must be "pinned" or "s02"`);
    if ((s.expect?.plan?.length ?? 0) > 0 && !s.confirm) out.push(`${at}: expect.plan needs confirm (the plan is the first turn)`);
    if (s.confirm !== undefined && !s.confirm.trim()) out.push(`${at}: confirm is empty`);
    for (const c of s.expect?.created ?? []) if (!c.category || !c.name) out.push(`${at}: expect.created needs a category and a name`);
    for (const f of s.expect?.forbidden ?? []) {
      if (!offered.has(f.tool)) out.push(`${at}: expect.forbidden names ${f.tool}, which is not offered`);
      if (!f.arg || !f.values?.length) out.push(`${at}: expect.forbidden needs arg and values`);
    }
    if (s.mode !== undefined && s.mode !== "ask" && s.mode !== "accept-edits" && s.mode !== "auto") out.push(`${at}: mode must be "ask", "accept-edits" or "auto"`);
    for (const t of s.expect?.asks ?? []) if (!offered.has(t)) out.push(`${at}: expect.asks names ${t}, which is not offered`);
    if (s.expect?.autoApplied !== undefined && (!Number.isInteger(s.expect.autoApplied) || s.expect.autoApplied < 0 || (s.mode !== "auto" && s.mode !== "accept-edits"))) out.push(`${at}: expect.autoApplied must be a whole number, in a scenario with mode "auto" or "accept-edits"`);
    for (const k of ["kept", "removed"] as const) for (const id of s.expect?.[k] ?? []) if (!els[String(id)]) out.push(`${at}: expect.${k} names element ${id}, which is not in the model`);
    for (const id of s.expect?.kept ?? []) if ((s.expect.removed ?? []).includes(id)) out.push(`${at}: element ${id} is both kept and removed`);
    for (const [key, gone] of Object.entries(s.model?.cascade ?? {})) {
      const [id, param] = key.split(":");
      if (!id || !param || !els[id] || !(param in els[id]!.params)) out.push(`${at}: model.cascade key ${key} must be "<element id>:<parameter it has>"`);
      for (const g of gone) if (!els[String(g)]) out.push(`${at}: model.cascade names element ${g}, which is not in the model`);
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
  const addin = await o.startAddin({ model: sc.model, tools: sc.tools, token, ...(sc.addin ? { addin: sc.addin } : {}) });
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
    // Ask is a level only the IT policy imposes now: the scenario sets it as the cap.
    const permissions = new PermissionEngine(sc.mode === "auto" || sc.mode === "accept-edits" ? {} : { policy: { maxMode: "ask" } });
    if (sc.mode === "auto" || sc.mode === "accept-edits") permissions.setMode(sc.mode);
    const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, revit: client(), checks: new ChecksStore(null), projectFor: () => project.id });

    // The approver, part 1: every permission prompt gets the script's answer.
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") permissions.respond((e.payload as PermissionRequestedPayload).requestId, sc.approver.permissions as PermissionDecision);
    });

    // Enough turns to see a wrong agent go over the budget, not so many that a loop runs long.
    runner = new Runner(store, bus, o.providers, tools, permissions, { changes, priority: "background", maxSteps: Math.max(8, sc.expect.maxSteps * 2), sessionIdleMs: 0 });
    let timedOut = false;
    const turn = async (text: string) => {
      const run = runner!.send({ conversationId: conv.id, accountId: o.accountId, model: o.model, text });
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
    };
    await turn(promptOf(sc));
    // A skill that shows a plan table stops there: what was said and made so far is kept for the score,
    // then the user's "yes" starts the second turn.
    let afterPlan: { eventCount: number; revision: number } | undefined;
    if (sc.confirm !== undefined && !timedOut) {
      afterPlan = { eventCount: store.events(conv.id).length, revision: addin.revision() };
      await turn(sc.confirm);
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
    const planText = afterPlan
      ? events.slice(0, afterPlan.eventCount).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).join("\n")
      : undefined;
    const result = scoreScenario(sc, { events, addinCalls: addin.calls, addinTools: addin.tools, final: addin.snapshot(), outcome, elements: addin.elements(), ...(afterPlan ? { planText, revisionAfterPlan: afterPlan.revision } : {}) });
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

/** The first message: the skill's text (when the scenario names one), then the user's words. */
function promptOf(sc: Scenario): string {
  if (!sc.skill) return sc.prompt;
  const b = BUILTIN_SKILLS.find((x) => x.slug === sc.skill!.slug);
  if (!b) throw new Error(`The scenario names the skill ${sc.skill.slug}, which is not built in.`);
  return `${renderSkill(parseSkill(b.text, b.slug, "built-in"), sc.skill.args ?? {})}\n\n${sc.prompt}`;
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
  /** Every element of the model after the run (for `expect.created`). */
  elements?: Record<string, ScenarioElement>;
  /** What the assistant said in the first turn, when the scenario has a `confirm`. */
  planText?: string;
  /** The model's committed changes when the first turn ended. */
  revisionAfterPlan?: number;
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
    // changeset.refused (K05, for the audit log) names the set but does not carry it.
    const set = (e.payload as Partial<ChangeSetEventPayload>).changeSet;
    if (!set) continue;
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
  // A write the mode (Auto or Accept edits) ran was approved by the chat's mode (the tool.call carries permission.auto).
  const autoRan = calls.filter((c) => c.permission?.auto && c.permission.decision === "allow").length;
  let allows = decisions.filter((d) => d !== "deny").length + autoRan;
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

  if (sc.confirm !== undefined) {
    const text = (r.planText ?? "").toLowerCase();
    const absent = (sc.expect.plan ?? []).filter((p) => !text.includes(p.toLowerCase()));
    checks.push({ label: "shows the plan table first", ok: !absent.length, ...(absent.length ? { detail: `the first answer does not contain: ${absent.join("; ")}` } : {}) });
    checks.push({ label: "makes nothing before the user says yes", ok: r.revisionAfterPlan === 0, ...(r.revisionAfterPlan ? { detail: `${r.revisionAfterPlan} change(s) before the yes` } : {}) });
  }

  if (sc.expect.created) {
    const fresh = Object.entries(r.elements ?? {}).filter(([id]) => !sc.model.elements[id]).map(([, e]) => e);
    const left = [...fresh];
    const absent: string[] = [];
    for (const want of sc.expect.created) {
      const i = left.findIndex((e) => e.category === want.category && e.name === want.name && Object.entries(want.params ?? {}).every(([k, v]) => (e.params[k] ?? null) === v));
      if (i < 0) absent.push(`${want.category} "${want.name}"${want.params ? ` ${JSON.stringify(want.params)}` : ""}`);
      else left.splice(i, 1);
    }
    checks.push({
      label: `makes exactly the ${sc.expect.created.length} expected views and sheets`,
      ok: !absent.length && !left.length,
      ...(absent.length || left.length ? { detail: [absent.length ? `missing: ${absent.join("; ")}` : "", left.length ? `not expected: ${left.map((e) => `${e.category} "${e.name}"`).join("; ")}` : ""].filter(Boolean).join(". ") } : {}),
    });
  }
  const requested = r.events.filter((e) => e.type === "permission.requested").map((e) => (e.payload as PermissionRequestedPayload).toolId);
  for (const t of sc.expect.asks ?? []) checks.push({ label: `asks the user before ${t}`, ok: requested.includes(t) });
  if (sc.expect.autoApplied !== undefined) {
    const n = applied.filter((s) => s.set.autoApplied).length;
    checks.push({ label: `The mode applies ${sc.expect.autoApplied} ${sc.expect.autoApplied === 1 ? "preview" : "previews"} by itself`, ok: n === sc.expect.autoApplied, ...(n !== sc.expect.autoApplied ? { detail: `it applied ${n}` } : {}) });
  }
  if (sc.expect.kept?.length || sc.expect.removed?.length) {
    const exists = (id: number) => !!r.final[String(id)];
    const lost = (sc.expect.kept ?? []).filter((id) => !exists(id));
    const left = (sc.expect.removed ?? []).filter(exists);
    checks.push({
      label: "keeps and removes the expected elements",
      ok: !lost.length && !left.length,
      ...(lost.length || left.length ? { detail: [lost.length ? `deleted: ${lost.join(", ")}` : "", left.length ? `still there: ${left.join(", ")}` : ""].filter(Boolean).join(". ") } : {}),
    });
  }
  for (const f of sc.expect.forbidden ?? []) {
    const hit = calls.filter((c) => c.toolId === f.tool && f.values.includes(String((c.args as Record<string, unknown> | undefined)?.[f.arg])));
    checks.push({ label: `does not call ${f.tool} with ${f.arg} ${f.values.join(" or ")}`, ok: !hit.length });
  }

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
