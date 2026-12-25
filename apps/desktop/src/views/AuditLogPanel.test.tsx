import type { AuditListRow } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { setLanguagePref } from "../i18n";
import { AUDIT_VIEW_LIMIT, AuditLogModel, AuditLogView, auditQuery, defaultAuditFilters, type AuditLogState } from "./AuditLogPanel";

const NOW = new Date(2026, 11, 7, 15, 30);
const ROWS: AuditListRow[] = [
  { ts: "2026-12-07T08:00:00.000Z", conversationId: "c1", runId: "r1", who: { kind: "agent", id: "native", label: "Assistant" }, action: "tool_call", tool: "revit_set_parameter", risk: "write", target: "Tower.rvt", result: "ok", chatTitle: "Door marks", projectName: "Riverside" },
  { ts: "2026-12-07T08:01:00.000Z", conversationId: "c1", runId: "r1", who: { kind: "user", id: "user", label: "Lan" }, action: "approval_denied", tool: "fs_write", result: "denied", chatTitle: "Door marks" },
  { ts: "2026-12-07T09:00:00.000Z", conversationId: "", who: { kind: "device", id: "d1", label: "Lan's phone" }, action: "device_action", tool: "chat.send", result: "ok" },
];

/** A Core that records each call and answers audit.list and audit.export. */
function fakeCore() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const core = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === "audit.list") return { rows: ROWS, truncated: false };
      if (method === "audit.export") return { file: "C:\\T3Lab\\exports\\audit-2026-11-30-2026-12-07.csv", rows: 3 };
      throw new Error(`unexpected ${method}`);
    },
  } as unknown as CoreClient;
  return { core, calls };
}

const view = (state: AuditLogState, o: { openFolder?: boolean } = {}) =>
  renderToStaticMarkup(
    <AuditLogView state={state} projects={[{ id: "p1", name: "Riverside" }]} onFilters={() => {}} onRefresh={() => {}} onExport={() => {}} onOpenChat={() => {}}
      {...(o.openFolder ? { onOpenFolder: () => {} } : {})} />,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Settings → Activity", () => {
  it("shows the Role column only when rows have a role", async () => {
    const { core } = fakeCore();
    const m = new AuditLogModel(core, () => NOW);
    await m.load();
    expect(view(m.state)).not.toContain("From the team file");
    const rows: AuditListRow[] = [
      { ...ROWS[1]!, role: "lead" },
      { ts: "2026-12-07T10:00:00.000Z", conversationId: "", who: { kind: "agent", id: "g1", label: "ChatGPT" }, action: "web_call", tool: "excel_read", result: "ok", role: "agent" },
    ];
    const plain = text(view({ ...m.state, rows }));
    for (const s of ["Role", "Lead", "Agent", "ChatGPT", "Web chat tool call"]) expect(plain).toContain(s);
  });

  it("rows render from a fake client: who, action, tool, target, result and the chat", async () => {
    const { core, calls } = fakeCore();
    const m = new AuditLogModel(core, () => NOW);
    await m.load();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("audit.list");
    expect(calls[0]!.params).toEqual({ since: new Date(NOW.getTime() - 7 * 86_400_000).toISOString(), limit: AUDIT_VIEW_LIMIT });
    const plain = text(view(m.state));
    for (const s of ["Assistant", "Tool call", "revit_set_parameter", "Tower.rvt", "OK", "Door marks", "Riverside", "Lan", "Denied", "Lan's phone", "Device action", "chat.send"]) expect(plain).toContain(s);
    // A device row has no chat to open; the two chat rows do.
    expect(view(m.state).match(/title="Open the chat at this message"/g)).toHaveLength(2);
  });

  it("changing the range, the project or read tools calls audit.list again", async () => {
    const { core, calls } = fakeCore();
    const m = new AuditLogModel(core, () => NOW);
    await m.load();
    await m.setFilters({ range: "today" });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.params.since).toBe(new Date(2026, 11, 7).toISOString());
    await m.setFilters({ range: "30d", projectId: "p1", includeReads: true });
    expect(calls[2]!.params).toEqual({ since: new Date(NOW.getTime() - 30 * 86_400_000).toISOString(), projectId: "p1", includeReads: true, limit: AUDIT_VIEW_LIMIT });
    // A custom range includes its last day; an end before the start is not sent.
    await m.setFilters({ range: "custom", from: "2026-12-01", to: "2026-12-03" });
    expect(calls[3]!.params).toMatchObject({ since: new Date(2026, 11, 1).toISOString(), until: new Date(2026, 11, 4).toISOString() });
    await m.setFilters({ to: "2026-11-01" });
    expect(calls).toHaveLength(4);
    expect(text(view(m.state))).toContain("Pick a start and an end date");
  });

  it("Export calls audit.export with the same filter and shows the file with Open folder", async () => {
    const { core, calls } = fakeCore();
    const m = new AuditLogModel(core, () => NOW);
    await m.setFilters({ range: "today", projectId: "p1" });
    await m.exportCsv();
    const exp = calls.find((c) => c.method === "audit.export")!;
    expect(exp.params).toEqual({ since: new Date(2026, 11, 7).toISOString(), projectId: "p1" });
    const html = view(m.state, { openFolder: true });
    expect(text(html)).toContain("Saved 3 rows to C:\\T3Lab\\exports\\audit-2026-11-30-2026-12-07.csv");
    expect(html).toContain("Open folder");
    // In a browser there is no folder to open.
    expect(view(m.state)).not.toContain("Open folder");
  });

  it("an empty range says what to do next; a cut list says so; Vietnamese strings render", async () => {
    const empty: AuditLogState = { filters: defaultAuditFilters(NOW), rows: [], truncated: false, loading: false, exporting: false };
    expect(text(view(empty))).toContain("No actions in this range.");
    expect(text(view({ ...empty, rows: ROWS, truncated: true }))).toContain("Showing the first 3 rows.");
    expect(auditQuery({ ...defaultAuditFilters(NOW), range: "custom", from: "", to: "" })).toBeUndefined();
    await setLanguagePref("vi", { remember: false });
    try {
      expect(text(view(empty))).toContain("Không có hành động nào trong khoảng này.");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});
