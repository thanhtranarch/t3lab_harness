import type { RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "../core/thread";
import { setLanguagePref } from "../i18n";
import { PermissionCard } from "./PermissionCard";
import { PermissionModeChip } from "./PermissionModeChip";
import { PermissionsSettingsView, type PermissionsViewProps } from "./PermissionsSettings";
import { RunSummaryCard, RunSummaryLine } from "./RunSummaryCard";

const noop = () => {};
afterEach(() => setLanguagePref("en", { remember: false }));

describe("the permission mode chip in the composer", () => {
  it("offers Ask, Read-only and Auto-approve, Ask first, never just 'Auto'", () => {
    const html = renderToStaticMarkup(<PermissionModeChip mode="ask" policy={{}} onPick={noop} onStop={noop} />);
    expect(html).toContain('aria-label="Permission mode for this chat"');
    expect([...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual(["ask", "read-only", "auto-approve"]);
    expect(html).toContain(">Auto-approve<");
    expect(html).not.toMatch(/>Auto</);
    expect(html).not.toContain("Auto-approve on");
  });

  it("while Auto-approve is on: a chip that says so, and Stop while a run goes", () => {
    const idle = renderToStaticMarkup(<PermissionModeChip mode="auto-approve" policy={{}} onPick={noop} onStop={noop} />);
    expect(idle).toContain("Auto-approve on");
    expect(idle).toContain('role="status"');
    expect(idle).not.toContain(">Stop<");
    const running = renderToStaticMarkup(<PermissionModeChip mode="auto-approve" policy={{}} running onPick={noop} onStop={noop} />);
    expect(running).toContain(">Stop<");
  });

  it("the IT policy disables Auto-approve (autoApprove off, or maxMode)", () => {
    for (const policy of [{ autoApprove: "off" as const }, { maxMode: "ask" as const }]) {
      const html = renderToStaticMarkup(<PermissionModeChip mode="ask" policy={policy} onPick={noop} onStop={noop} />);
      expect(html).toMatch(/<option value="auto-approve" disabled=""[^>]*>Auto-approve \(Not allowed by the IT policy\)/);
    }
  });

  it("external agents always ask: Auto-approve is not offered and the chip stays off", () => {
    const html = renderToStaticMarkup(<PermissionModeChip mode="auto-approve" policy={{}} external running onPick={noop} onStop={noop} />);
    expect(html).not.toContain("Auto-approve on");
    expect(html).toContain("External agents always ask");
    const ask = renderToStaticMarkup(<PermissionModeChip mode="ask" policy={{}} external onPick={noop} onStop={noop} />);
    expect(ask).toMatch(/<option value="auto-approve" disabled=""/);
  });

  it("in Vietnamese it is Tự duyệt", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<PermissionModeChip mode="auto-approve" policy={{}} onPick={noop} onStop={noop} />);
    expect(html).toContain(">Tự duyệt<");
    expect(html).toContain("Đang tự duyệt");
  });
});

describe("Settings → Permissions: Auto-approve", () => {
  const props = (p: Partial<PermissionsViewProps> = {}): PermissionsViewProps => ({
    mode: "ask", policy: {}, rules: [], tools: [], projects: [{ id: "p1", name: "Riverside" }, { id: "p2", name: "Harbour" }], projectId: "", onProject: noop, onMode: noop, onSave: noop, onDelete: noop, onProjectMode: noop, ...p,
  });

  it("a default mode per project, else the default", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ projectModes: { p1: "auto-approve" } })} />);
    expect(html).toContain("Default for chats in a project");
    expect(html).toContain("Use the default (Ask)");
    expect(html).toMatch(/aria-label="Default for chats in a project: Riverside"><option value="">[^<]*<\/option><option value="read-only">Read-only<\/option><option value="ask">Ask<\/option><option value="auto-approve" selected="">Auto-approve/);
    expect(html).toMatch(/aria-label="Default for chats in a project: Harbour"><option value="" selected="">/);
  });

  it("autoApprove off in the IT policy: a line, and Auto-approve disabled", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ policy: { autoApprove: "off", source: "policy.json" } })} />);
    expect(html).toContain("Auto-approve: off");
    expect(html).toMatch(/aria-disabled="true"><input type="radio" name="perm-mode" disabled=""[^>]*\/><span><span class="perm-mode-name">Auto-approve</);
  });
});

describe("the approval card", () => {
  it("never focuses Allow once by itself (Enter must not approve)", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: {}, risk: "write" }} onDecide={noop} />);
    expect(html).not.toMatch(/autofocus/i);
  });

  it("a call that always asks offers only Allow once and Deny", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "autocad", name: "save_document", args: {}, risk: "write", alwaysAsk: true, reason: "Asks every time: it works on files" }} onDecide={noop} />);
    expect(html).toContain("Allow once");
    expect(html).not.toContain("Allow for this chat");
    expect(html).not.toContain("Always allow");
    const net = renderToStaticMarkup(<PermissionCard tool={{ server: "web", name: "fetch", args: {}, risk: "network" }} onDecide={noop} />);
    expect(net).not.toContain("Allow for this chat");
  });
});

describe("Auto-approved in the run summary", () => {
  const s = {
    runId: "r", conversationId: "c", status: "finished", actor: { kind: "model", id: "m", label: "m1" }, wallMs: 1400, startedAt: "", endedAt: "",
    turns: { count: 1, tokensIn: 1, tokensOut: 55, timeMs: 1400 }, tools: { calls: 2, failed: 0, denied: 0, stopped: 0, timeMs: 0, byTool: [] },
    approvals: { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 }, questions: { asked: 0, answered: 0, waitMs: 0 }, sources: [], timeline: [],
    delegations: [], orchestrations: [], checks: [], fallbacks: [], switches: [],
    autoApproved: [
      { callId: "t1", toolId: "files__write", server: "files", name: "write", args: { path: "notes/a.md" }, reason: "Auto-approve: writes inside the project folder", status: "ok", undo: { changeSetId: "cs1", itemId: "chg1" } },
      { callId: "t2", toolId: "revit__set_parameter", server: "revit", name: "set_parameter", args: { id: 1 }, reason: "Auto-approve: changes the open document", status: "ok" },
    ],
  } as unknown as RunSummary;

  it("one row with each call, its arguments, why, and Undo for file writes", () => {
    const html = renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} onUndo={async () => {}} exportable={false} />);
    expect(html).toContain("Auto-approved (2)");
    expect(html).toContain("files.write");
    expect(html).toContain("{&quot;path&quot;:&quot;notes/a.md&quot;}");
    expect(html).toContain("Auto-approve: changes the open document");
    expect(html.match(/>Undo</g)).toHaveLength(1);
    // Without the Core (no onUndo) there is no Undo button.
    expect(renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} exportable={false} />)).not.toContain(">Undo<");
  });

  it("the line under the answer counts them", () => {
    expect(renderToStaticMarkup(<RunSummaryLine summary={s} onOpenRef={noop} />)).toContain("2 tools, Auto-approved (2)");
  });
});

describe("the thread", () => {
  it("keeps the latest mode change and the always-ask flag of a request", () => {
    const ev = (type: string, payload: unknown, seq: number) => ({ id: `e${seq}`, seq, type, conversationId: "c", runId: "r", from: { kind: "system", id: "core" }, ts: "", payload }) as never;
    let st = reduceThread(emptyThread, ev("tool.call", { callId: "t1", toolId: "x__y", server: "x", name: "y", args: {}, risk: "write" }, 1));
    st = reduceThread(st, ev("permission.requested", { requestId: "p1", callId: "t1", toolId: "x__y", server: "x", name: "y", args: {}, risk: "write", alwaysAsk: true }, 2));
    expect(st.tools.t1).toMatchObject({ status: "asking", alwaysAsk: true });
    st = reduceThread(st, ev("permission.mode", { mode: "ask", previous: "auto-approve", by: "breaker", reason: "x" }, 3));
    expect(st.modeChange).toMatchObject({ mode: "ask", by: "breaker", seq: 3 });
  });
});
