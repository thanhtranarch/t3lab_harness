/**
 * LM11: the training-data export (approved runs and recipes as chat JSONL with tool calls), the
 * hold-out against the offline BIM eval set, and the tool-call exactness check.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChangeSet, MessageCreatedPayload, ToolCallPayload, ToolResultPayload } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { argsExact, loadBimSet, runBimChecks } from "../src/evals/bim.js";
import { HOLDOUT, HOLDOUT_WORDS, buildHoldout, fingerprints, inHoldout } from "../src/evals/holdout.js";
import { TrainingExporter, approvedRunIds, runToApproved } from "../src/improve/trainingExport.js";

const set = loadBimSet(join(fileURLToPath(new URL("../../../", import.meta.url)), "evals", "bim"));
const evalItem = set.groups.find((g) => g.group === "tool-use")!.items[2]!;

function world() {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("Villa Aurora", "", null);
  const conv = store.createConversation("Doors", project.id);
  const from = { kind: "agent" as const, id: "native" };
  const user = { kind: "user" as const, id: "user" };
  /** One run: the user's message, a tool call and its result, and the answer. */
  const run = (runId: string, ask: string, call: { name: string; args: unknown }, result: string, answer: string) => {
    bus.publish<MessageCreatedPayload>({ conversationId: conv.id, runId, type: "message.created", from: user, payload: { messageId: `${runId}-u`, role: "user", text: ask } });
    bus.publish<ToolCallPayload>({ conversationId: conv.id, runId, type: "tool.call", from, payload: { callId: `${runId}-c1`, toolId: call.name, server: "revit", name: call.name, args: call.args, risk: "read" } });
    // A Code Mode script's inner call is left out: the script call stands for it.
    bus.publish<ToolCallPayload>({ conversationId: conv.id, runId, type: "tool.call", from, payload: { callId: `${runId}-inner`, toolId: "revit__list_views", server: "revit", name: "list_views", args: {}, risk: "read", parentCallId: `${runId}-c1` } });
    bus.publish<ToolResultPayload>({ conversationId: conv.id, runId, type: "tool.result", from, payload: { callId: `${runId}-c1`, toolId: call.name, text: result, isError: false, durationMs: 5 } });
    bus.publish<MessageCreatedPayload>({ conversationId: conv.id, runId, type: "message.created", from, payload: { messageId: `${runId}-a`, role: "assistant", text: answer } });
  };
  return { store, bus, conv, run, user };
}

describe("approved runs as chat examples with tool calls", () => {
  it("reads a run's chat: the ask, the top-level tool calls with their results, the answer", () => {
    const w = world();
    w.run("r1", "Rename the doors on Level 2 of C:\\Projects\\Villa Aurora\\a.rvt", { name: "revit__query_elements", args: { categories: ["Doors"], level: "Level 2" } }, '{"elementId": 4812993, "Mark": "D1"}', "Done: 1 door.");
    const r = runToApproved(w.store.runEvents("r1"), "r1");
    expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(r.messages[1]).toEqual({ role: "assistant", text: "", toolCalls: [{ id: "r1-c1", name: "revit__query_elements", args: { categories: ["Doors"], level: "Level 2" } }] });
    expect(r.messages[2]).toMatchObject({ role: "tool", toolCallId: "r1-c1" });
  });

  it("approved = a thumbs-up, or the run that staged a change set the user applied (not one the chat's mode applied)", () => {
    const w = world();
    const cs = (id: string, autoApplied?: boolean) => ({ changeSet: { id, conversationId: w.conv.id, ...(autoApplied ? { autoApplied } : {}) } as unknown as ChangeSet });
    w.bus.publish({ conversationId: w.conv.id, runId: "staged", type: "changeset.updated", from: { kind: "agent", id: "native" }, payload: cs("cs1") });
    w.bus.publish({ conversationId: w.conv.id, type: "changeset.applied", from: w.user, payload: cs("cs1") });
    w.bus.publish({ conversationId: w.conv.id, runId: "auto", type: "changeset.updated", from: { kind: "agent", id: "native" }, payload: cs("cs2") });
    w.bus.publish({ conversationId: w.conv.id, type: "changeset.applied", from: w.user, payload: cs("cs2", true) });
    expect(approvedRunIds(w.store, ["voted"]).sort()).toEqual(["staged", "voted"]);
  });

  it("exports nothing without consent; with it, scrubbed JSONL in the chat format, recipes too, eval items held out", async () => {
    const w = world();
    w.run("r1", "Rename the doors on Level 2 of C:\\Projects\\Villa Aurora\\a.rvt", { name: "revit__query_elements", args: { categories: ["Doors"], level: "Level 2", file: "C:\\Projects\\Villa Aurora\\a.rvt" } }, '{"elementId": 4812993, "author": "Nguyen Van A"}', "Done for thanh.tran@t3lab.vn");
    // A run that asked an eval item word for word: held out.
    w.run("r2", evalItem.prompt, { name: "revit__query_elements", args: { categories: ["Doors"] } }, "[]", "No doors.");
    let consent = false;
    const dir = mkdtempSync(join(tmpdir(), "t3-train-"));
    const x = new TrainingExporter({
      store: w.store, settings: () => ({ improveLocalModel: consent }), upVoted: () => ["r1", "r2"],
      recipes: async () => [{ ask: "Tag untagged doors in the active view", call: { name: "revit__tag_all_in_view", args: { category: "Doors" } } }],
      dir, now: () => new Date("2026-12-17T10:00:00Z"),
    });
    expect(await x.export()).toMatchObject({ enabled: false, examples: 0 });

    consent = true;
    const r = await x.export(["Nguyen Van A"]);
    expect(r).toMatchObject({ enabled: true, examples: 2, fromRuns: 1, fromRecipes: 1, heldOut: 1, skipped: 0 });
    expect(r.file).toBe(join(dir, "t3lab-training-2026-12-17T10-00-00.jsonl"));
    const lines = readFileSync(r.file!, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { messages: { role: string; content: string | null; tool_calls?: { type: string; function: { name: string; arguments: string } }[]; tool_call_id?: string }[] });
    expect(lines).toHaveLength(2);
    const [run, recipe] = lines;
    expect(run!.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    const call = run!.messages[1]!;
    expect(call.content).toBeNull();
    expect(call.tool_calls![0]).toMatchObject({ type: "function", function: { name: "revit__query_elements" } });
    expect(JSON.parse(call.tool_calls![0]!.function.arguments)).toEqual({ categories: ["Doors"], level: "Level 2", file: "<path>" });
    expect(run!.messages[2]!.tool_call_id).toBe("r1-c1");
    const text = readFileSync(r.file!, "utf8");
    for (const bad of ["Villa Aurora", "Projects", "4812993", "Nguyen Van A", "thanh.tran", evalItem.prompt]) expect(text, bad).not.toContain(bad);
    expect(recipe!.messages[1]!.tool_calls![0]!.function.name).toBe("revit__tag_all_in_view");
    // The overlap check passes on what was written.
    expect(inHoldout(text.split("\n"))).toBe(false);
  });
});

describe("hold-out (evals/bim)", () => {
  it("the shipped fingerprints are those of the current eval set (run pnpm --filter @t3lab/core holdout after a change)", () => {
    expect(HOLDOUT).toEqual(buildHoldout(set));
  });

  it("finds an eval item's question inside a longer text, and its data, but not ordinary words", () => {
    const spec = set.groups[0]!.items[0]!;
    expect(inHoldout([`Please help: ${spec.prompt} Thanks.`])).toBe(true);
    expect(inHoldout([spec.context!.slice(40, 200)])).toBe(true);
    expect(inHoldout(["Which fire rating do the doors of the stair core need in this project?"])).toBe(false);
    expect(fingerprints("one two three")).toHaveLength(1);
    expect(fingerprints(Array.from({ length: HOLDOUT_WORDS + 2 }, (_, i) => `w${i}`).join(" "))).toHaveLength(3);
  });
});

describe("tool-call exactness group", () => {
  it("is in the set with real tools, and scores exact arguments only", () => {
    const g = set.groups.find((x) => x.group === "tool-exact")!;
    expect(g.items.length).toBeGreaterThanOrEqual(8);
    expect(g.items.every((i) => i.checks.some((c) => c.kind === "tool_call" && c.exact))).toBe(true);
    const sel = g.items.find((i) => i.id === "exact-01")!;
    const score = (args: unknown) => runBimChecks(sel.checks, { text: "", toolCalls: [{ name: "revit__set_selection", args }] })[0]!.ok;
    expect(score({ element_ids: [310022, 310017] })).toBe(true);
    expect(score({ element_ids: [310017, 310022], zoom: true })).toBe(true); // optional
    expect(score({ element_ids: [310017, 310022], instance: 8080 })).toBe(false); // an extra argument
    expect(score({ element_ids: ["310017", "310022"] })).toBe(false); // ids as text
    expect(argsExact({ values: { Mark: "D-12" } }, { values: { Mark: "d-12" } })).toBe(false); // case
    expect(argsExact({ values: { Mark: "D-12" } }, { values: { Mark: "D-12", Comments: "" } })).toBe(false);
  });
});
