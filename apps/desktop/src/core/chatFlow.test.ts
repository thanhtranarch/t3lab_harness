import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "./thread";
import { elapsedLabel, errorLine } from "../views/ChatView";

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

  it("shows what an external agent is still doing until something else of the run arrives", () => {
    let s = reduceThread(emptyThread, ev("run.started", { agentId: "codex" }, { runId: "r1", to: { kind: "agent", id: "codex", label: "Your Codex" } }));
    const at = Date.parse("2026-12-02T10:00:00.000Z");
    s = reduceThread(s, ev("agent.status", { agentId: "codex", state: "working", tool: { callId: "c1", name: "pip install ezdxf" }, elapsedMs: 150_000 }, { runId: "r1" }));
    expect(s.activeRun?.working).toEqual({ name: "pip install ezdxf", since: at - 150_000 });
    // Quiet, no action open.
    s = reduceThread(s, ev("agent.status", { agentId: "codex", state: "working", elapsedMs: 20_000 }, { runId: "r1" }));
    expect(s.activeRun?.working).toEqual({ since: at - 20_000 });
    // Another run's report is not this chat's.
    expect(reduceThread(s, ev("agent.status", { agentId: "codex", state: "working", elapsedMs: 1 }, { runId: "r2" })).activeRun?.working).toEqual({ since: at - 20_000 });
    s = reduceThread(s, ev("message.delta", { messageId: "m1", text: "Done" }, { runId: "r1" }));
    expect(s.activeRun?.working).toBeUndefined();
    expect(elapsedLabel(45)).toBe("45 s");
    expect(elapsedLabel(150)).toBe("2:30");
  });

  it("a failed tool row shows the first line of its reason", () => {
    expect(errorLine("\n  Revit add-in not running.\nOpen Revit, then try again.")).toBe("Revit add-in not running.");
    expect(errorLine(undefined)).toBe("");
    expect(errorLine("x".repeat(200))).toHaveLength(140);
  });
});
