import type { TeamsStatus } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { loadLanguage, makeT } from "../i18n";
import { TeamsPanelView, TeamsPostDialogBody, refusalText, saveTeamsUrl } from "./TeamsPanel";

const fakeCore = { call: () => new Promise(() => {}) } as unknown as CoreClient;
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore}>{node}</CoreContext.Provider>);
const noop = () => {};
const status = (over: Partial<TeamsStatus> = {}): TeamsStatus => ({ webhooks: [], persistence: "keychain", allowed: true, hosts: [], ...over });
const URL = "https://x.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/abc?sig=SECRETSIG";
const view = (over: Partial<Parameters<typeof TeamsPanelView>[0]> = {}) =>
  render(<TeamsPanelView projects={[{ id: "p1", name: "Tower A" }]} status={status()} projectId="p1" url="" onProject={noop} onUrl={noop} onSave={noop} onRemove={noop} onTest={noop} onConfirmTest={noop} {...over} />);

describe("TeamsPanel", () => {
  it("the URL field is write-only: it shows set with the host, never the URL", () => {
    const html = view({ status: status({ webhooks: [{ projectId: "p1", host: "x.environment.api.powerplatform.com", setAt: "2026-12-07T00:00:00Z" }] }) });
    expect(html).toContain("Set");
    expect(html).toContain("x.environment.api.powerplatform.com");
    expect(html).toContain('type="password"');
    expect(html).toContain("Send test card");
    expect(html).not.toContain("sig=");
    expect(view()).toContain("Not set");
    expect(view()).not.toContain("Send test card");
  });

  it("the approval-cards switch shows with a URL, is off by default and can be on", () => {
    const entry = { projectId: "p1", host: "x.environment.api.powerplatform.com", setAt: "2026-12-07T00:00:00Z" };
    expect(view({ status: status({ webhooks: [entry] }), onApprovalCards: noop })).toMatch(/Post a card when an approval is waiting/);
    expect(view({ status: status({ webhooks: [entry] }), onApprovalCards: noop })).not.toMatch(/checked=""/);
    expect(view({ status: status({ webhooks: [{ ...entry, approvalCards: true }] }), onApprovalCards: noop })).toMatch(/checked=""/);
    expect(view({ onApprovalCards: noop })).not.toContain("approval is waiting");
  });

  it("the policy switch off disables the field; no projects says what to do", () => {
    expect(view({ status: status({ allowed: false }), url: "x" })).toMatch(/<input[^>]*disabled/);
    expect(view({ projects: [] })).toContain("Make a project first");
  });

  it("clear texts for refused URLs and posts", async () => {
    await loadLanguage("vi");
    const t = makeT("en");
    expect(refusalText(t, { reason: "policy" })).toMatch(/organization's policy/);
    expect(refusalText(t, { reason: "host_not_allowed" })).toMatch(/host is not allowed/);
    expect(refusalText(t, { reason: "no_url" })).toMatch(/No Teams channel is set/);
    expect(refusalText(t, { reason: "retired_connector" })).toMatch(/retired/);
    expect(refusalText(t, { reason: "rate_limited", retryAfterMs: 30_000 })).toContain("30 s");
    expect(refusalText(t, { reason: "http_error", status: 404 })).toContain("HTTP 404");
    expect(refusalText(makeT("vi"), { reason: "policy" })).toContain("Chính sách");
  });

  it("the confirm dialog shows the card text before anything is sent", () => {
    const html = render(<TeamsPostDialogBody preview={{ text: "Project issues\nOpen: 2", bytes: 2048, rows: 2, host: "x.logic.azure.com" }} onPost={noop} onClose={noop} />);
    expect(html).toContain("Project issues");
    expect(html).toContain("x.logic.azure.com");
    expect(html).toContain("Post card");
    expect(html).toContain("2.0 KB");
    const none = render(<TeamsPostDialogBody preview={{ text: "Project issues", bytes: 10, rows: 0 }} onPost={noop} onClose={noop} />);
    expect(none).toMatch(/No Teams channel is set/);
    expect(none).toMatch(/<button[^>]*disabled[^>]*>Post card/);
    expect(render(<TeamsPostDialogBody preview={{ text: "x", bytes: 10, rows: 0, host: "h" }} result={{ ok: true, host: "h", status: 202, bytes: 10 }} onPost={noop} onClose={noop} />)).toContain("Posted to Teams.");
  });

  it("saves the URL in the keychain only after the Core accepted it, and removes it on clear", async () => {
    const kc: string[] = [];
    const keychain = { set: async (n: string, v: string) => void kc.push(`set ${n} ${v.length}`), remove: async (n: string) => void kc.push(`remove ${n}`), exists: async () => true };
    let answer: unknown = { ok: false, reason: "host_not_allowed" };
    const core = { call: async () => answer } as unknown as CoreClient;
    expect(await saveTeamsUrl(core, "p1", "https://evil.example.com/x", keychain)).toEqual({ ok: false, reason: "host_not_allowed" });
    expect(kc).toEqual([]);
    answer = { ok: true, entry: { projectId: "p1", host: "x", setAt: "" }, keyRef: "T3_TEAMS_HOOK_P1" };
    await saveTeamsUrl(core, "p1", URL, keychain);
    answer = { ok: true, entry: null, keyRef: "T3_TEAMS_HOOK_P1" };
    await saveTeamsUrl(core, "p1", null, keychain);
    expect(kc).toEqual([`set T3_TEAMS_HOOK_P1 ${URL.length}`, "remove T3_TEAMS_HOOK_P1"]);
  });
});
