import { summarizeRun, type BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { axisTicks, fmtDuration, summaryRows } from "./runView";

const T0 = Date.parse("2026-11-27T10:00:00.000Z");
let seq = 0;
const ev = (at: number, type: BusEvent["type"], payload: unknown, extra: Partial<BusEvent> = {}): BusEvent => ({
  id: String(++seq), seq, ts: new Date(T0 + at).toISOString(), conversationId: "c", runId: "r1", type, payload, from: { kind: "model", id: "m" }, ...extra,
});

describe("run view helpers", () => {
  it("formats durations", () => {
    expect(fmtDuration(350)).toBe("350 ms");
    expect(fmtDuration(2400)).toBe("2.4 s");
    expect(fmtDuration(185_000)).toBe("3 min 05 s");
  });

  it("picks round axis ticks", () => {
    expect(axisTicks(0)).toEqual([0]);
    expect(axisTicks(2500)).toEqual([0, 500, 1000, 1500, 2000, 2500]);
    expect(axisTicks(9000)).toEqual([0, 2000, 4000, 6000, 8000]);
  });

  it("writes quiet rows and leaves out empty ones", () => {
    const s = summarizeRun([
      ev(0, "run.started", { accountId: "mock", model: "m1" }, { to: { kind: "model", id: "mock:m1", label: "m1" } }),
      ev(100, "tool.call", { callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" }),
      ev(100, "permission.requested", { requestId: "p1", callId: "t1", toolId: "files__write", server: "files", name: "write", args: {}, risk: "write" }),
      ev(3100, "permission.resolved", { requestId: "p1", callId: "t1", decision: "deny" }),
      ev(3100, "tool.error", { callId: "t1", toolId: "files__write", text: "no", isError: true, durationMs: 3000 }),
      ev(4100, "message.created", { messageId: "a1", role: "assistant", text: "ok" }, { meta: { tokensIn: 1200, tokensOut: 40, durationMs: 1000 } }),
      ev(4200, "run.finished", { finishReason: "stop" }),
    ])!;
    expect(summaryRows(s)).toEqual([
      { label: "Model", value: "m1" },
      { label: "Time", value: "4.2 s, 3.0 s of it waiting for you" },
      { label: "Model turns", value: "1, 1.2K in, 40 out" },
      { label: "Tools", value: "1 call, 1 not allowed, 0 ms" },
      { label: "Approvals", value: "1 asked, 1 denied" },
    ]);
  });

  it("gives one Changes row per Revit document, with Review only for open sets", () => {
    const row = (id: string, elementId: number, status = "pending") => ({
      id, kind: "revit", mode: "staged", status, excluded: false, from: { kind: "model", id: "m" }, op: { kind: "setParameter", elementId, parameter: "Mark", value: "x" },
      elementId, category: "Walls", elementName: "W", parameter: "Mark", before: null, after: "x", beforeRaw: null, warnings: [], updatedAt: new Date(T0 + 50).toISOString(),
    });
    const set = (id: string, path: string, state: string, items: unknown[]) => ({ changeSet: { id, conversationId: "c", target: "revit", state, document: { title: id, path }, items, createdAt: "", updatedAt: "" } });
    const s = summarizeRun([
      ev(0, "run.started", { accountId: "mock", model: "m1" }, { to: { kind: "model", id: "mock:m1", label: "m1" } }),
      ev(60, "changeset.updated", set("csA", "C:\\P\\A.rvt", "open", [row("a1", 1), row("a2", 2), row("a3", 2)])),
      ev(70, "changeset.updated", set("csB", "C:\\P\\B.rvt", "open", [row("b1", 5), row("b2", 6), row("b3", 7), row("b4", 7), row("b5", 8)])),
      ev(80, "run.finished", { finishReason: "stop" }),
    ], { latest: [set("csA", "C:\\P\\A.rvt", "applied", [row("a1", 1, "applied"), row("a2", 2, "applied"), row("a3", 2, "applied")]).changeSet as never] })!;
    expect(summaryRows(s).filter((r) => r.label === "Changes")).toEqual([
      { label: "Changes", value: "3 changes to 2 elements in A.rvt, 3 applied", changeSetId: "csA", open: false },
      { label: "Changes", value: "5 changes to 4 elements in B.rvt, 5 waiting for review", changeSetId: "csB", open: true },
    ]);
  });
});
