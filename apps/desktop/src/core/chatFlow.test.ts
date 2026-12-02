import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "./thread";
import { errorLine } from "../views/ChatView";

const ev = (type: BusEvent["type"], payload: unknown, extra: Partial<BusEvent> = {}): BusEvent => ({
  id: `e${Math.random()}`, seq: 1, ts: "2026-12-02T10:00:00.000Z", conversationId: "c", type, from: { kind: "user", id: "u", label: "You" }, payload, ...extra,
}) as BusEvent;

describe("Chat flow while an answer runs", () => {
  it("knows when the run started and while an external agent is still starting", () => {
    let s = reduceThread(emptyThread, ev("run.started", { agentId: "claude-code" }, { runId: "r1", to: { kind: "agent", id: "claude-code", label: "Your Claude Code" } }));
    expect(s.activeRun).toMatchObject({ runId: "r1", model: "Your Claude Code", startedAt: Date.parse("2026-12-02T10:00:00.000Z") });
    s = reduceThread(s, ev("agent.status", { agentId: "claude-code", state: "starting" }, { runId: "r1" }));
    expect(s.activeRun?.starting).toBe(true);
    s = reduceThread(s, ev("agent.status", { agentId: "claude-code", state: "ready" }, { runId: "r1" }));
    expect(s.activeRun?.starting).toBe(false);
  });

  it("a failed tool row shows the first line of its reason", () => {
    expect(errorLine("\n  Revit add-in not running.\nOpen Revit, then try again.")).toBe("Revit add-in not running.");
    expect(errorLine(undefined)).toBe("");
    expect(errorLine("x".repeat(200))).toHaveLength(140);
  });
});
