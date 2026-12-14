import type { RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "../core/thread";
import { setLanguagePref } from "../i18n";
import { PermissionCard } from "./PermissionCard";
import { modeForKey, PermissionModeChip } from "./PermissionModeChip";
import { PermissionsSettingsView, type PermissionsViewProps } from "./PermissionsSettings";
import { RunSummaryCard, RunSummaryLine } from "./RunSummaryCard";

const noop = () => {};
afterEach(() => setLanguagePref("en", { remember: false }));

describe("the permission mode chip in the composer", () => {
  const items = (html: string) => [...html.matchAll(/role="menuitemradio" aria-checked="(true|false)"[^>]*>.*?<span class="perm-menu-name">([^<]+)<\/span><span class="perm-menu-hint">([^<]+)<\/span>.*?<kbd class="t3-kbd"[^>]*>(\d)<\/kbd>/g)].map((m) => ({ checked: m[1] === "true", name: m[2], hint: m[3], key: m[4] }));

  it("a compact chip: the mode's name and icon, and a menu button; the menu is closed at first", () => {
    const html = renderToStaticMarkup(<PermissionModeChip mode="auto" policy={{}} onPick={noop} onStop={noop} />);
    expect(html).toContain('aria-label="Permission mode: Auto"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("codicon-zap");
    expect(html).toContain('<span class="perm-chip-name">Auto</span>');
    expect(html).not.toContain('role="menu"');
    // No select any more, and none of the old modes.
    expect(html).not.toContain("<select");
    expect(html).not.toMatch(/Auto-approve|Read-only|>Ask</);
    const edits = renderToStaticMarkup(<PermissionModeChip mode="accept-edits" policy={{}} onPick={noop} onStop={noop} />);
    expect(edits).toContain('<span class="perm-chip-name">Accept edits</span>');
    expect(edits).toContain("codicon-edit");
  });

  it("the menu: title Permission mode, two options with a line each, a check on the current one and keys 1 and 2", () => {
    const html = renderToStaticMarkup(<PermissionModeChip mode="accept-edits" policy={{}} onPick={noop} onStop={noop} defaultOpen />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toMatch(/role="menu" aria-label="Permission mode"/);
    expect(html).toContain('<div class="perm-menu-title t3-label">Permission mode</div>');
    const opts = items(html);
    expect(opts.map((o) => [o.name, o.checked, o.key])).toEqual([["Accept edits", true, "1"], ["Auto", false, "2"]]);
    expect(opts[1]!.hint).toBe("Runs what is lower-risk, asks only before deletes, sync, overwrites and untrusted tools.");
    expect(opts[0]!.hint).toMatch(/^Reads and edits run/);
    expect(html.match(/codicon-check/g)).toHaveLength(1);
  });

  it("number keys pick a mode while the menu is open; a mode the policy forbids or another key picks nothing", () => {
    expect(modeForKey("1", {})).toBe("accept-edits");
    expect(modeForKey("2", {})).toBe("auto");
    expect(modeForKey("3", {})).toBeUndefined();
    expect(modeForKey("a", {})).toBeUndefined();
    expect(modeForKey("2", { autoApprove: "off" })).toBeUndefined();
    expect(modeForKey("1", { autoApprove: "off" })).toBe("accept-edits");
    expect(modeForKey("1", { maxMode: "ask" })).toBeUndefined();
  });

  it("in Auto, Stop while a run goes", () => {
    expect(renderToStaticMarkup(<PermissionModeChip mode="auto" policy={{}} onPick={noop} onStop={noop} />)).not.toContain(">Stop<");
    expect(renderToStaticMarkup(<PermissionModeChip mode="auto" policy={{}} running onPick={noop} onStop={noop} />)).toContain(">Stop<");
    expect(renderToStaticMarkup(<PermissionModeChip mode="accept-edits" policy={{}} running onPick={noop} onStop={noop} />)).not.toContain(">Stop<");
  });

  it("the IT policy: autoApprove off (or maxMode accept-edits) disables Auto in the menu", () => {
    for (const policy of [{ autoApprove: "off" as const }, { maxMode: "accept-edits" as const }]) {
      const html = renderToStaticMarkup(<PermissionModeChip mode="accept-edits" policy={policy} onPick={noop} onStop={noop} defaultOpen />);
      expect(html).toMatch(/aria-checked="false" class="perm-menu-item" tabindex="-1" disabled=""[^>]*>.*?Auto<\/span><span class="perm-menu-hint">Not allowed by the IT policy/);
      expect(html).not.toMatch(/aria-checked="true" class="perm-menu-item" tabindex="-1" disabled=""/);
    }
  });

  it("a policy that holds every chat at Ask or Read-only: the chip shows that level, locked, and names the policy", () => {
    for (const [maxMode, label] of [["ask", "Ask"], ["read-only", "Read-only"]] as const) {
      const html = renderToStaticMarkup(<PermissionModeChip mode={maxMode} policy={{ maxMode, source: "C:\\ProgramData\\T3Lab\\policy.json" }} onPick={noop} onStop={noop} defaultOpen />);
      expect(html).toContain(`<span class="perm-chip-name">${label}</span>`);
      expect(html).toContain("codicon-lock");
      expect(html).toContain('aria-disabled="true"');
      expect(html).toContain(`title="${label}, set by your organization&#x27;s policy (C:\\ProgramData\\T3Lab\\policy.json). Ask your IT team to change it."`);
      // Locked: no menu, no chevron.
      expect(html).not.toContain('role="menu"');
      expect(html).not.toContain("codicon-chevron-down");
    }
  });

  it("in Vietnamese: Tự động and Chấp nhận chỉnh sửa", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<PermissionModeChip mode="auto" policy={{}} onPick={noop} onStop={noop} defaultOpen />);
    expect(html).toContain('<span class="perm-chip-name">Tự động</span>');
    expect(html).toContain('<div class="perm-menu-title t3-label">Chế độ quyền</div>');
    expect(items(html).map((o) => o.name)).toEqual(["Chấp nhận chỉnh sửa", "Tự động"]);
  });
});

describe("Settings → Permissions: the modes", () => {
  const props = (p: Partial<PermissionsViewProps> = {}): PermissionsViewProps => ({
    mode: "auto", policy: {}, rules: [], tools: [], projects: [{ id: "p1", name: "Riverside" }, { id: "p2", name: "Harbour" }], projectId: "", onProject: noop, onMode: noop, onSave: noop, onDelete: noop, onProjectMode: noop, ...p,
  });

  it("the default-mode picker offers the same two modes as the chip", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props()} />);
    expect([...html.matchAll(/<span class="perm-mode-name">([^<]+)</g)].map((m) => m[1])).toEqual(["Accept edits", "Auto"]);
    expect(html).toMatch(/<input type="radio" name="perm-mode" checked=""[^>]*\/><span><span class="perm-mode-name">Auto</);
  });

  it("a default mode per project, else the default", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ projectModes: { p1: "accept-edits" } })} />);
    expect(html).toContain("Default for chats in a project");
    expect(html).toContain("Use the default (Auto)");
    expect(html).toMatch(/aria-label="Default for chats in a project: Riverside"><option value="">[^<]*<\/option><option value="accept-edits" selected="">Accept edits<\/option><option value="auto">Auto<\/option><\/select>/);
    expect(html).toMatch(/aria-label="Default for chats in a project: Harbour"><option value="" selected="">/);
  });

  it("autoApprove off in the IT policy: a line, and Auto disabled", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ mode: "accept-edits", policy: { autoApprove: "off", source: "policy.json" } })} />);
    expect(html).toContain("Auto: off (your organization&#x27;s policy)");
    expect(html).toMatch(/aria-disabled="true"><input type="radio" name="perm-mode" disabled=""[^>]*\/><span><span class="perm-mode-name">Auto</);
  });

  it("a policy at Ask: both modes disabled, and a locked note that names the policy", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ policy: { maxMode: "ask", source: "policy.json" } })} />);
    expect(html).toContain("Ask, set by your organization&#x27;s policy (policy.json).");
    expect(html.match(/name="perm-mode" disabled=""/g)).toHaveLength(2);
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

describe("Calls the mode ran without asking, in the run summary", () => {
  const s = {
    runId: "r", conversationId: "c", status: "finished", actor: { kind: "model", id: "m", label: "m1" }, wallMs: 1400, startedAt: "", endedAt: "",
    turns: { count: 1, tokensIn: 1, tokensOut: 55, timeMs: 1400 }, tools: { calls: 2, failed: 0, denied: 0, stopped: 0, timeMs: 0, byTool: [] },
    approvals: { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 }, questions: { asked: 0, answered: 0, waitMs: 0 }, sources: [], timeline: [],
    delegations: [], orchestrations: [], checks: [], fallbacks: [], switches: [],
    autoApproved: [
      { callId: "t1", toolId: "files__write", server: "files", name: "write", args: { path: "notes/a.md" }, reason: "Auto: runs without asking.", status: "ok", undo: { changeSetId: "cs1", itemId: "chg1" } },
      { callId: "t2", toolId: "revit__set_parameter", server: "revit", name: "set_parameter", args: { id: 1 }, reason: "Accept edits: edits run without asking.", status: "ok" },
    ],
  } as unknown as RunSummary;

  it("one row with each call, its arguments, why, and Undo for file writes", () => {
    const html = renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} onUndo={async () => {}} exportable={false} />);
    expect(html).toContain("Ran without asking (2)");
    expect(html).toContain("files.write");
    expect(html).toContain("{&quot;path&quot;:&quot;notes/a.md&quot;}");
    expect(html).toContain("Accept edits: edits run without asking.");
    expect(html.match(/>Undo</g)).toHaveLength(1);
    // Without the Core (no onUndo) there is no Undo button.
    expect(renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} exportable={false} />)).not.toContain(">Undo<");
  });

  it("the line under the answer counts them", () => {
    expect(renderToStaticMarkup(<RunSummaryLine summary={s} onOpenRef={noop} />)).toContain("2 tools, Ran without asking (2)");
  });
});

describe("the thread", () => {
  it("keeps the latest mode change and the always-ask flag of a request", () => {
    const ev = (type: string, payload: unknown, seq: number) => ({ id: `e${seq}`, seq, type, conversationId: "c", runId: "r", from: { kind: "system", id: "core" }, ts: "", payload }) as never;
    let st = reduceThread(emptyThread, ev("tool.call", { callId: "t1", toolId: "x__y", server: "x", name: "y", args: {}, risk: "write" }, 1));
    st = reduceThread(st, ev("permission.requested", { requestId: "p1", callId: "t1", toolId: "x__y", server: "x", name: "y", args: {}, risk: "write", alwaysAsk: true }, 2));
    expect(st.tools.t1).toMatchObject({ status: "asking", alwaysAsk: true });
    // A change stored before 2026-12-14 keeps its old ids.
    st = reduceThread(st, ev("permission.mode", { mode: "ask", previous: "auto-approve", by: "breaker", reason: "x" }, 3));
    expect(st.modeChange).toMatchObject({ mode: "ask", by: "breaker", seq: 3 });
  });
});
