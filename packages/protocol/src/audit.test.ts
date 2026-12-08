import { describe, expect, it } from "vitest";
import { auditCsv, buildAuditLog } from "./audit.js";
import { PREVIEW_REFUSAL_REASONS, previewRefusalReason, type ChangeSet } from "./changesets.js";
import type { Actor, BusEvent, EventType } from "./events.js";
import type { ToolRisk } from "./tools.js";

const USER: Actor = { kind: "user", id: "local", label: "You" };
const MODEL: Actor = { kind: "model", id: "mock:test-model", label: "test-model" };
const T0 = Date.parse("2026-12-01T09:00:00.000Z");

function recorder() {
  const out: BusEvent[] = [];
  let seq = 0;
  const add = (at: number, type: EventType, payload: unknown, from: Actor = MODEL) => {
    out.push({ id: String(++seq), seq, ts: new Date(T0 + at).toISOString(), conversationId: "c1", runId: "r1", type, payload, from });
  };
  const call = (at: number, callId: string, risk: ToolRisk, args: unknown = {}, name = "revit_set_parameter") =>
    add(at, "tool.call", { callId, toolId: `revit:${name}`, server: "revit", name, args, risk });
  const result = (at: number, callId: string, isError = false, text = "SECRET OUTPUT") =>
    add(at, isError ? "tool.error" : "tool.result", { callId, toolId: "x", text, isError, durationMs: 40 });
  const resolve = (at: number, callId: string, decision: string) => add(at, "permission.resolved", { requestId: `q-${callId}`, callId, decision }, USER);
  return { out, add, call, result, resolve };
}

describe("buildAuditLog", () => {
  it("gives two rows, in time order, for a write call with approval", () => {
    const r = recorder();
    r.call(0, "a", "write", { documentTitle: "Tower.rvt" });
    r.resolve(2000, "a", "allow_once");
    r.result(3000, "a");
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["tool_call", "approval_allowed"]);
    expect(rows[0]).toMatchObject({ result: "ok", tool: "revit_set_parameter", risk: "write", target: "Tower.rvt", who: { kind: "agent", id: "mock:test-model" } });
    expect(rows[1]).toMatchObject({ result: "ok", who: { kind: "user", id: "local" } });
    expect(rows[0]!.ts <= rows[1]!.ts).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("SECRET OUTPUT");
  });

  it("marks a denied call as denied on both rows", () => {
    const r = recorder();
    r.call(0, "a", "destructive");
    r.resolve(1000, "a", "deny");
    r.result(1100, "a", true);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => [x.action, x.result])).toEqual([["tool_call", "denied"], ["approval_denied", "denied"]]);
  });

  it("marks a failed call as tool_failed with result error", () => {
    const r = recorder();
    r.call(0, "a", "write");
    r.result(500, "a", true);
    const rows = buildAuditLog(r.out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "tool_failed", result: "error" });
  });

  it("leaves out read calls unless includeReads is set", () => {
    const r = recorder();
    r.call(0, "a", "read", {}, "revit_get_elements");
    r.result(100, "a");
    expect(buildAuditLog(r.out)).toEqual([]);
    expect(buildAuditLog(r.out, { includeReads: true }).map((x) => x.action)).toEqual(["tool_call"]);
  });

  it("covers mode, change set, consent, delegation and question events", () => {
    const r = recorder();
    r.add(0, "permission.mode", { mode: "auto-approve", previous: "ask", by: "user", reason: "User picked it" }, USER);
    const cs = { id: "cs1", conversationId: "c1", target: "revit", state: "applied", items: [{}, {}], document: { title: "Tower", path: "C:\\p\\Tower.rvt" }, createdAt: "", updatedAt: "" } as unknown as ChangeSet;
    r.add(10, "changeset.applied", { changeSet: cs }, USER);
    r.add(20, "changeset.discarded", { changeSet: { ...cs, state: "discarded" } }, USER);
    r.add(30, "consent.resolved", { consentId: "k", decision: "deny" }, USER);
    r.add(40, "consent.resolved", { consentId: "k2", decision: "allow_chat" }, USER);
    r.add(50, "agent.delegated", { delegationId: "d", callId: "a", agentId: "mep", agentLabel: "MEP", task: "Check ducts", childConversationId: "c2", childRunId: "r2", depth: 1 });
    r.add(60, "question.answered", { questionId: "q", status: "answered", answer: "Rename" }, USER);
    r.add(70, "question.answered", { questionId: "q2", status: "timeout" }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => x.action)).toEqual(["mode_changed", "changeset_applied", "changeset_discarded", "consent_refused", "consent_given", "delegated", "question_answered"]);
    expect(rows[1]).toMatchObject({ target: "Tower.rvt", result: "ok" });
    expect(rows[3]!.result).toBe("denied");
  });

  it("keeps rows within 200 characters of detail", () => {
    const r = recorder();
    r.add(0, "agent.delegated", { delegationId: "d", callId: "a", agentId: "x", agentLabel: "X", task: "t".repeat(500), childConversationId: "c2", childRunId: "r2", depth: 1 });
    expect(buildAuditLog(r.out)[0]!.detail!.length).toBeLessThanOrEqual(200);
  });
});

describe("buildAuditLog: host change sets (K.4.5)", () => {
  const TOKEN = `pv1:${"ab".repeat(32)}`;
  const DOC = { title: "Frame", path: "C:\\Users\\an\\Projects\\Secret client\\Frame.db1" };
  const hostItem = (objectId: string, parameter: string, status = "applied") => ({ id: `i-${objectId}-${parameter}`, kind: "host", mode: "staged", status, excluded: false, objectId, category: "Beam", elementName: null, parameter, before: "1", after: "2", beforeRaw: "1", warnings: [], updatedAt: "" });
  const hostSet = (over: Partial<Omit<ChangeSet, "preview">> & { preview?: Partial<NonNullable<ChangeSet["preview"]>> } = {}): ChangeSet =>
    ({
      id: "cs1", conversationId: "c1", target: "tekla", state: "applied", document: DOC,
      items: [hostItem("1001", "Profile"), hostItem("1001", "Material"), hostItem("1002", "Profile")],
      createdAt: "", updatedAt: "",
      ...over,
      preview: {
        tool: "set_beam_profile", args: { ids: ["1001", "1002"], profile: "HEA300", apiKey: "sk-secret-arg" }, token: TOKEN, canApply: true, changesTotal: 3,
        warnings: [], errors: [], previewedAt: "", via: "mcp", server: "t3lab-tekla", fidelity: "computed",
        verify: { checked: 3, matched: 3, mismatched: [], outcome: "verified" }, undoName: "T3Lab: Set beam profile",
        ...over.preview,
      },
    }) as unknown as ChangeSet;
  const noSecrets = (rows: unknown) => {
    const s = JSON.stringify(rows);
    expect(s).not.toContain(TOKEN);
    expect(s).not.toContain("pv1:");
    expect(s).not.toContain("sk-secret-arg");
    expect(s).not.toContain("Secret client");
    expect(s).not.toContain("C:\\\\Users");
  };

  it("names the document and the preview on the staged call's row", () => {
    const r = recorder();
    r.call(0, "a", "write", { ids: ["1001"], profile: "HEA300" }, "set_beam_profile");
    r.out[0]!.payload = { ...(r.out[0]!.payload as object), server: "t3lab-tekla", staged: true };
    r.add(100, "changeset.previewed", { changeSetId: "cs1", callId: "a", target: "tekla", document: DOC, tool: "set_beam_profile", objects: 2, changesTotal: 3, canApply: true, fidelity: "computed", via: "mcp" });
    r.result(120, "a", false, `Staged … token ${TOKEN}`);
    const rows = buildAuditLog(r.out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "tool_call", tool: "set_beam_profile", target: "Frame.db1", result: "ok", detail: "staged in a change set; tekla preview, 2 objects, computed" });
    noSecrets(rows);
  });

  it("says can_apply false on the staged row of a preview that cannot be applied", () => {
    const r = recorder();
    r.call(0, "a", "write", {}, "move_entity");
    r.out[0]!.payload = { ...(r.out[0]!.payload as object), staged: true };
    r.add(100, "changeset.previewed", { changeSetId: "cs1", callId: "a", target: "autocad", document: { title: "Plan.dwg" }, tool: "move_entity", objects: 1, changesTotal: 1, canApply: false, fidelity: "executed", via: "wire" });
    expect(buildAuditLog(r.out)[0]).toMatchObject({ target: "Plan.dwg", detail: "staged in a change set; autocad preview, 1 object, executed, can_apply false" });
  });

  it("gives the apply row host, objects, tool, fidelity, verify outcome and undo name", () => {
    const r = recorder();
    r.add(0, "changeset.applied", { changeSet: hostSet() }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows[0]).toEqual({
      ts: rows[0]!.ts, conversationId: "c1", runId: "r1", who: { kind: "user", id: "local", label: "You" },
      action: "changeset_applied", tool: "set_beam_profile", target: "Frame.db1", result: "ok",
      detail: "tekla change set, 2 objects, tool set_beam_profile, computed, verify verified, undo 'T3Lab: Set beam profile'",
    });
    noSecrets(rows);
  });

  it("marks an apply whose read-back is partial as an error and counts the failed rows", () => {
    const r = recorder();
    const cs = hostSet({
      items: [hostItem("1001", "Profile"), hostItem("1002", "Profile", "failed")] as unknown as ChangeSet["items"],
      preview: { verify: { checked: 2, matched: 1, mismatched: [{ id: "1002", field: "Profile", expected: "HEA300", actual: "HEA200" }], outcome: "partial" } },
    });
    r.add(0, "changeset.applied", { changeSet: cs }, USER);
    const row0 = buildAuditLog(r.out)[0]!;
    expect(row0).toMatchObject({ action: "changeset_applied", result: "error" });
    expect(row0.detail).toBe("tekla change set, 2 objects, tool set_beam_profile, computed, verify partial, 1 failed, undo 'T3Lab: Set beam profile'");
    // Read-back values are host data: not copied.
    expect(row0.detail).not.toContain("HEA200");
  });

  it("reads a missing fidelity as executed and a missing verify as not_checked (Revit before K01)", () => {
    const r = recorder();
    const cs = hostSet({ target: "revit", document: { title: "Tower", path: "D:/jobs/Tower.rvt" }, items: [{ id: "x", kind: "revit", status: "applied", elementId: 7, parameter: "Mark" }] as unknown as ChangeSet["items"], undoName: "T3Lab: Set Mark", preview: { fidelity: undefined, verify: undefined, undoName: undefined, via: undefined } });
    r.add(0, "changeset.applied", { changeSet: cs }, USER);
    expect(buildAuditLog(r.out)[0]).toMatchObject({ target: "Tower.rvt", result: "ok", detail: "revit change set, 1 object, tool set_beam_profile, executed, verify not_checked, undo 'T3Lab: Set Mark'" });
  });

  it("keeps an undo name short and without quote marks", () => {
    const r = recorder();
    r.add(0, "changeset.applied", { changeSet: hostSet({ preview: { undoName: `T3Lab: 'Rename' ${"x".repeat(300)}` } }) }, USER);
    const d = buildAuditLog(r.out)[0]!.detail!;
    expect(d.length).toBeLessThanOrEqual(200);
    expect(d).toContain("undo 'T3Lab: Rename xxx");
    expect(d.match(/'/g)).toHaveLength(2);
  });

  it.each([
    ["unknown_token"], ["expired"], ["already_used"], ["other_tool"], ["arguments_changed"], ["other_document"], ["model_changed"],
  ])("gives a changeset_refused row for stale_preview: %s", (reason) => {
    const r = recorder();
    r.add(0, "changeset.refused", { changeSetId: "cs1", target: "sketchup", document: { title: "House", path: "/Users/an/Private/House.skp" }, tool: "push_pull", code: "stale_preview", reason, via: "mcp" }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows).toEqual([
      { ts: rows[0]!.ts, conversationId: "c1", runId: "r1", who: { kind: "user", id: "local", label: "You" }, action: "changeset_refused", tool: "push_pull", target: "House.skp", result: "error", detail: `stale_preview: ${reason}, sketchup change set` },
    ]);
    expect(JSON.stringify(rows)).not.toContain("/Users/an");
  });

  it("words a refusal without a reason, a can_apply false and one the Harness refused itself", () => {
    const r = recorder();
    r.add(0, "changeset.refused", { changeSetId: "cs1", target: "archicad", document: { title: "Office" }, tool: "set_properties", code: "stale_preview", via: "mcp" }, USER);
    r.add(10, "changeset.refused", { changeSetId: "cs1", target: "archicad", document: { title: "Office" }, tool: "set_properties", code: "stale_preview", reason: "model_changed", local: true, via: "mcp" }, USER);
    r.add(20, "changeset.refused", { changeSetId: "cs2", target: "revit", document: { title: "Tower" }, tool: "delete_elements", code: "cannot_apply", local: true, via: "wire" }, USER);
    r.add(30, "changeset.refused", { changeSetId: "cs3", target: "autocad", tool: "move_entity", code: "dry_run_unsupported", via: "wire" }, USER);
    expect(buildAuditLog(r.out).map((x) => [x.action, x.target, x.detail])).toEqual([
      ["changeset_refused", "Office", "stale_preview, archicad change set"],
      ["changeset_refused", "Office", "stale_preview: model_changed, archicad change set, not sent"],
      ["changeset_refused", "Tower", "can_apply false, revit change set, not sent"],
      ["changeset_refused", undefined, "dry_run_unsupported, autocad change set"],
    ]);
  });

  it("gives no row for Preview again, and the same discard row as before", () => {
    const r = recorder();
    r.add(0, "changeset.updated", { changeSet: { ...hostSet(), state: "open" } }, USER);
    r.add(10, "changeset.discarded", { changeSet: { ...hostSet(), state: "discarded" } }, USER);
    const rows = buildAuditLog(r.out);
    expect(rows.map((x) => [x.action, x.target, x.detail])).toEqual([["changeset_discarded", "Frame.db1", "tekla change set, 3 items"]]);
    noSecrets(rows);
  });

  it("puts no token in the CSV", () => {
    const r = recorder();
    r.add(0, "changeset.applied", { changeSet: hostSet() }, USER);
    r.add(10, "changeset.refused", { changeSetId: "cs1", target: "tekla", document: DOC, tool: "set_beam_profile", code: "stale_preview", reason: "expired", via: "mcp" }, USER);
    const csv = auditCsv(buildAuditLog(r.out));
    expect(csv).toContain("changeset_refused");
    expect(csv).not.toContain("pv1:");
    expect(csv).not.toContain("Secret client");
  });
});

describe("previewRefusalReason", () => {
  it("keeps the seven R01 words and nothing else", () => {
    expect(PREVIEW_REFUSAL_REASONS).toEqual(["unknown_token", "expired", "already_used", "other_tool", "arguments_changed", "other_document", "model_changed"]);
    for (const w of PREVIEW_REFUSAL_REASONS) expect(previewRefusalReason(w)).toBe(w);
    expect(previewRefusalReason("token pv1:abc was used")).toBeUndefined();
    expect(previewRefusalReason("used")).toBeUndefined();
    expect(previewRefusalReason(3)).toBeUndefined();
  });
});

describe("buildAuditLog (detail length)", () => {
  it("keeps rows within 200 characters of detail (delegation)", () => {
    const r = recorder();
    r.add(0, "agent.delegated", { delegationId: "d", callId: "a", agentId: "x", agentLabel: "X", task: "t".repeat(500), childConversationId: "c2", childRunId: "r2", depth: 1 });
    expect(buildAuditLog(r.out)[0]!.detail!.length).toBeLessThanOrEqual(200);
  });
});

describe("auditCsv", () => {
  it("starts with a BOM, uses CRLF and a header row", () => {
    const csv = auditCsv([]);
    expect(csv.startsWith("﻿Time,")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("guards a cell that starts with =", () => {
    const r = recorder();
    r.call(0, "a", "write", { path: "=HYPERLINK(\"x\")" });
    const csv = auditCsv(buildAuditLog(r.out));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  it("keeps Vietnamese text", () => {
    const r = recorder();
    r.call(0, "a", "write", { path: "Bản vẽ/Tầng 1, mặt bằng.rvt" });
    const csv = auditCsv(buildAuditLog(r.out));
    expect(csv).toContain(`"Bản vẽ/Tầng 1, mặt bằng.rvt"`);
  });
});
