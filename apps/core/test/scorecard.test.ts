/** Skill and recipe scorecard (LM25) and the "Save as recipe" suggestion after repeats (LM26): pure parts, then the Core. */
import type { BusEvent, EventType, RecipeSuggestedPayload } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { buildScorecard } from "../src/improve/scorecard.js";
import { RecipeSuggester, repeatSuggestion, sequenceOf, sequencesOf, signatureOf } from "../src/recipes/repeat.js";

let n = 0;
const ev = (type: EventType, runId: string, payload: unknown, ts = new Date(Date.UTC(2026, 11, 1, 0, 0, n++)).toISOString()): BusEvent =>
  ({ id: `e${n}`, seq: n, ts, conversationId: "c1", runId, from: { kind: "system", id: "t" }, type, payload }) as BusEvent;
const started = (runId: string, extra: object = {}) => ev("run.started", runId, extra);
const call = (runId: string, toolId: string, args: unknown = {}) => ev("tool.call", runId, { callId: `${runId}-${toolId}-${n}`, toolId, server: toolId.split("__")[0], name: toolId, args, risk: "write" });
const result = (runId: string, toolId: string, isError = false) => ev(isError ? "tool.error" : "tool.result", runId, { callId: "x", toolId, text: "", isError, durationMs: 1 });
const finished = (runId: string) => ev("run.finished", runId, { finishReason: "stop" });
const failed = (runId: string) => ev("run.failed", runId, { code: "x", message: "m", retryable: false });
const useSkill = (runId: string, name: string) => call(runId, "skills__use", { name });

describe("scorecard (LM25)", () => {
  it("counts runs, approvals, rejections and errors per skill, keyed by kind and id", () => {
    const events = [
      started("r1"), useSkill("r1", "Check-Doors"), ev("permission.resolved", "r1", { requestId: "q", callId: "c", decision: "allow_once" }), result("r1", "revit__set_parameter"), finished("r1"),
      started("r2"), useSkill("r2", "/check-doors"), ev("permission.resolved", "r2", { requestId: "q", callId: "c", decision: "deny" }), result("r2", "revit__set_parameter", true), finished("r2"),
      started("r3", { recipe: { id: "rename-sheets", title: "Rename" } }), finished("r3"),
    ];
    const card = buildScorecard({ events, since: "2026-11-01T00:00:00Z" });
    const skill = card.rows.find((r) => r.kind === "skill" && r.id === "check-doors")!;
    expect(skill).toMatchObject({ runs: 2, approvals: 1, rejections: 1, errors: 1, undos: 0, evalScore: null });
    expect(card.rows.find((r) => r.kind === "recipe" && r.id === "rename-sheets")).toMatchObject({ runs: 1, errors: 0 });
    expect(skill.lastUsed).toBeDefined();
  });

  it("counts undone change set items in the run that made them", () => {
    const set = (status: string) => ({ changeSet: { id: "cs", items: [{ id: "i1", status }, { id: "i2", status: "applied" }] }, changedItemIds: ["i1", "i2"] });
    const events = [started("r1"), useSkill("r1", "fix"), ev("changeset.updated", "r1", set("applied")), finished("r1"), { ...ev("changeset.updated", "", set("undone")), runId: undefined } as BusEvent];
    expect(buildScorecard({ events, since: "x" }).rows[0]).toMatchObject({ id: "fix", undos: 1 });
  });

  it("flags 3 failures in a row as weak, and a known skill with no run as unused", () => {
    const events = [started("a"), useSkill("a", "ok"), finished("a")];
    for (const r of ["f1", "f2", "f3"]) events.push(started(r), useSkill(r, "bad"), failed(r));
    const card = buildScorecard({ events, since: "x", known: [{ kind: "skill", id: "idle" }, { kind: "skill", id: "ok" }] });
    expect(card.rows.map((r) => [r.id, r.flag])).toEqual([["bad", "weak"], ["ok", undefined], ["idle", "unused"]]);
    expect(card.rows[0]!.failStreak).toBe(3);
  });

  it("a success after failures resets the streak, and two failures are not weak", () => {
    const events = [started("f1"), useSkill("f1", "s"), failed("f1"), started("f2"), useSkill("f2", "s"), failed("f2"), started("f3"), useSkill("f3", "s"), finished("f3")];
    const row = buildScorecard({ events, since: "x" }).rows[0]!;
    expect(row.failStreak).toBe(0);
    expect(row.flag).toBeUndefined();
  });

  it("takes the eval score from the callback", () => {
    const events = [started("a"), useSkill("a", "s"), finished("a")];
    const row = buildScorecard({ events, since: "x", evalScore: (k) => (k.kind === "skill" && k.id === "s" ? 0.75 : null) }).rows[0]!;
    expect(row.evalScore).toBe(0.75);
  });
});

describe("repeat detection (LM26)", () => {
  const run = (id: string, tools: string[], opts: { fail?: boolean; extra?: object } = {}) => [started(id, opts.extra), ...tools.flatMap((t) => [call(id, t), result(id, t, false)]), ...(opts.fail ? [result(id, tools[0]!, true)] : []), finished(id)];
  const T = ["revit__query_elements", "revit__set_parameter"];

  it("ignores harness tools and one-step runs, recipe runs and runs with an error", () => {
    expect(sequenceOf(run("a", ["revit__query_elements"]))).toBeUndefined();
    expect(sequenceOf(run("a", ["revit__query_elements", "skills__use", "harness__code_run"]))).toBeUndefined();
    expect(sequenceOf(run("a", T, { extra: { recipe: { id: "r", title: "r" } } }))).toBeUndefined();
    expect(sequenceOf(run("a", T, { fail: true }))?.ok).toBe(false);
    expect(sequenceOf(run("a", T))).toMatchObject({ steps: T, ok: true });
  });

  it("suggests when the third successful run of the same sequence ends, not the second", () => {
    const seqs = sequencesOf([...run("r1", T), ...run("r2", T)]);
    const current = sequenceOf(run("r3", T))!;
    expect(repeatSuggestion(seqs.slice(0, 1), current, 3, new Set())).toBeUndefined();
    expect(repeatSuggestion(seqs, current, 3, new Set())).toMatchObject({ runId: "r3", count: 3, steps: T, signature: signatureOf(T) });
  });

  it("does not count failed runs or another sequence, and 0 turns it off", () => {
    const seqs = sequencesOf([...run("r1", T), ...run("r2", T, { fail: true }), ...run("r4", ["revit__query_elements", "revit__delete_elements"])]);
    const current = sequenceOf(run("r3", T))!;
    expect(repeatSuggestion(seqs, current, 3, new Set())).toBeUndefined();
    expect(repeatSuggestion(sequencesOf([...run("r1", T), ...run("r2", T)]), current, 0, new Set())).toBeUndefined();
  });

  it("suggests once per sequence", () => {
    const seqs = sequencesOf([...run("r1", T), ...run("r2", T), ...run("r3", T)]);
    const current = sequenceOf(run("r4", T))!;
    expect(repeatSuggestion(seqs, current, 3, new Set([signatureOf(T)]))).toBeUndefined();
  });

  it("RecipeSuggester publishes one recipe.suggested event on the run that reaches N", () => {
    const stored: BusEvent[] = [];
    const published: BusEvent[] = [];
    const store = {
      runEvents: (id: string) => stored.filter((e) => e.runId === id),
      recentEvents: (types: readonly string[]) => stored.filter((e) => types.includes(e.type)),
    };
    const bus = { subscribeAll: () => () => {}, publish: (e: BusEvent) => (stored.push(e), published.push(e), e) };
    const s = new RecipeSuggester({ store: store as never, bus: bus as never, after: () => 3 });
    const out: (RecipeSuggestedPayload | undefined)[] = [];
    for (const id of ["r1", "r2", "r3", "r4"]) {
      stored.push(...run(id, T));
      out.push(s.afterRun(id));
    }
    expect(out.map((x) => x?.count)).toEqual([undefined, undefined, 3, undefined]);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ type: "recipe.suggested", runId: "r3" });
  });
});
