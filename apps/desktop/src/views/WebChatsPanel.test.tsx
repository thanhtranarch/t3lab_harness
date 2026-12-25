import { WEB_GEMINI_REDIRECT_PATTERNS, WebConnectorSettingsSchema, type ItPolicyState, type WebClient, type WebAuditEntry, type WebConnectorStatus, type WebGrant, type WebPendingRequest } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { setLanguagePref } from "../i18n";
import { PermissionCard } from "./PermissionCard";
import { AddressBlock, AllowBlock, AuditTable, ConnectionsTable, CopyBlock, GeminiBlock, IpFilterBlock, PendingRequests, RequestCard, SwitchBlock, ToolsBlock, WEB_TABS, WEB_TAB_LABEL, nextConnectionName, webActions } from "./WebChatsPanel";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const never = () => new Promise<never>(noop);

function status(over: Partial<WebConnectorStatus> = {}, settings: Partial<WebConnectorStatus["settings"]> = {}): WebConnectorStatus {
  return {
    settings: { ...WebConnectorSettingsSchema.parse({}), ...settings },
    allowed: true,
    state: "off",
    listening: false,
    funnel: { available: true, command: "tailscale funnel --bg http://127.0.0.1:47383" },
    grants: [],
    clients: [],
    pending: [],
    tools: [],
    omitted: [],
    ipFilter: { enabled: false, source: "https://openai.com/chatgpt-connectors.json", state: "off", prefixes: 0, refused: 0 },
    ...over,
  };
}

const grant = (over: Partial<WebGrant> = {}): WebGrant => ({ id: "g1", name: "Web chat 1", clientId: "c1", redirectHost: "claude.ai", mode: "read-only", createdAt: "2026-12-08T08:00:00.000Z", callsToday: 12, charsToday: 34_567, ...over });
const request: WebPendingRequest = { id: "r1", code: "K7PX2M", clientName: "Some <b>client</b>", redirectHost: "claude.ai", createdAt: "2026-12-08T08:00:00.000Z", expiresAt: "2026-12-08T08:05:00.000Z" };
const managed: ItPolicyState = { policy: { webConnector: "off", contact: "it@example.com" }, source: "machine", managed: true };
const switchOf = (html: string) => html.match(/<button[^>]*role="switch"[^>]*>/)![0];

afterEach(() => setLanguagePref("en", { remember: false }));

describe("Desktop remote panel (Connections → Desktop remote)", () => {
  it("the switch is disabled until the notice is ticked; once on it can always be turned off", () => {
    const off = renderToStaticMarkup(<SwitchBlock s={status()} policy={undefined} ticked={false} onTick={noop} onToggle={noop} />);
    expect(switchOf(off)).toContain('disabled=""');
    expect(switchOf(off)).toContain('aria-checked="false"');
    expect(text(off)).toContain("The results are sent to that company's servers and kept in that chat.");
    expect(text(off)).toContain("I understand that project data leaves this PC.");
    expect(text(off)).toContain("Tick the box above to turn it on.");

    const ticked = renderToStaticMarkup(<SwitchBlock s={status()} policy={undefined} ticked onTick={noop} onToggle={noop} />);
    expect(switchOf(ticked)).not.toContain("disabled");

    const on = renderToStaticMarkup(<SwitchBlock s={status({ state: "needs-address" }, { enabled: true })} policy={undefined} ticked={false} onTick={noop} onToggle={noop} />);
    expect(switchOf(on)).not.toContain("disabled");
    expect(switchOf(on)).toContain('aria-checked="true"');
    expect(text(on)).toContain("Needs an address");
  });

  it("the notice: whole and open before the switch while off; once on, one line that opens the same notice", () => {
    const off = renderToStaticMarkup(<SwitchBlock s={status()} policy={undefined} ticked={false} onTick={noop} onToggle={noop} />);
    expect(off).not.toContain("<details");
    expect(off.indexOf('role="note"')).toBeLessThan(off.indexOf('role="switch"'));

    const on = renderToStaticMarkup(<SwitchBlock s={status({ state: "ready" }, { enabled: true })} policy={undefined} ticked={false} onTick={noop} onToggle={noop} />);
    const fold = on.slice(on.indexOf("<details"));
    expect(text(fold.slice(0, fold.indexOf("</summary>")))).toContain("Notice you accepted: The results are sent to that company's servers and kept in that chat.");
    // Folded, not dropped: the full text and the ticked box are still there.
    expect(fold).not.toMatch(/<details[^>]* open/);
    expect(text(fold)).toContain("T3Lab does not control what happens to it there.");
    expect(fold).toMatch(/<input type="checkbox" disabled="" checked=""\/>/);
  });

  it("the tabs: Setup, Sessions, Tools, More; a waiting sign-in has its card outside the steps, and step 3 points to it", () => {
    expect(WEB_TABS.map((x) => en.web[WEB_TAB_LABEL[x].slice(4) as keyof typeof en.web])).toEqual(["Setup", "Sessions", "Tools", "More"]);
    const s = status({ state: "ready", acceptNewUntil: "2026-12-08T08:15:00.000Z", pending: [request], grants: [grant()] }, { enabled: true });
    const cards = renderToStaticMarkup(<PendingRequests s={s} onAllow={noop} onDeny={noop} />);
    expect(cards).toContain(">K7PX2M<");
    expect(cards).toContain('value="Web chat 2"');
    expect(text(cards)).toContain("Press Allow only if your browser shows this code: K7PX2M");
    const step = renderToStaticMarkup(<AllowBlock s={s} cards={false} onAcceptNew={noop} onAllow={noop} onDeny={noop} />);
    expect(step).not.toContain("K7PX2M");
    expect(text(step)).toContain("A website is waiting: see the card at the top of this page.");
    expect(renderToStaticMarkup(<PendingRequests s={status()} onAllow={noop} onDeny={noop} />)).toBe("");
  });

  it("shows the policy note when the organization turns it off, and the switch stays disabled even when ticked", () => {
    const html = renderToStaticMarkup(<SwitchBlock s={status({ allowed: false, state: "policy-off" })} policy={managed} ticked onTick={noop} onToggle={noop} />);
    expect(html).toContain('class="policy-note t3-card"');
    expect(text(html)).toContain("Desktop remote is turned off by your organization's policy.");
    expect(text(html)).toContain("Turned off by policy");
    expect(switchOf(html)).toContain('disabled=""');
    // Not managed: no note.
    expect(renderToStaticMarkup(<SwitchBlock s={status()} policy={managed} ticked={false} onTick={noop} onToggle={noop} />)).not.toContain("policy-note");
  });

  it("Revoke and every other action call the webConnector RPCs", async () => {
    const calls: [string, unknown][] = [];
    const act = webActions(((m: string, p: unknown) => {
      calls.push([m, p]);
      return Promise.resolve({});
    }) as Parameters<typeof webActions>[0]);
    await act.revoke("g1");
    await act.revokeAll();
    await act.setEnabled(true, true);
    await act.allow("r1", "Web chat 1", "read-only");
    await act.deny("r2");
    await act.acceptNew(true);
    await act.setAddress("custom", "https://harness.example.com");
    await act.setAddress("funnel");
    await act.createGeminiClient("Gemini");
    await act.deleteClient("t3m_1");
    await act.setIpFilter(true);
    await act.refreshIpFilter();
    await act.setGrantMode("g1", "ask");
    expect(calls).toEqual([
      ["webConnector.revoke", { grantId: "g1" }],
      ["webConnector.revokeAll", {}],
      ["webConnector.setEnabled", { enabled: true, noticeAccepted: true }],
      ["webConnector.allow", { requestId: "r1", name: "Web chat 1", mode: "read-only" }],
      ["webConnector.deny", { requestId: "r2" }],
      ["webConnector.acceptNew", { on: true }],
      ["webConnector.setAddress", { route: "custom", publicUrl: "https://harness.example.com" }],
      ["webConnector.setAddress", { route: "funnel" }],
      ["webConnector.createClient", { name: "Gemini", preset: "gemini" }],
      ["webConnector.deleteClient", { clientId: "t3m_1" }],
      ["webConnector.setIpFilter", { enabled: true }],
      ["webConnector.refreshIpFilter", {}],
      ["webConnector.setGrantMode", { grantId: "g1", mode: "ask" }],
    ]);
  });

  it("an active connection's row has a Read-only / Ask control; Ask is disabled when it is capped; a revoked one shows text", () => {
    const calls: unknown[] = [];
    const onMode = (g: { id: string }, m: string) => calls.push([g.id, m]);
    const open = renderToStaticMarkup(<ConnectionsTable grants={[grant({ mode: "ask" })]} askOk onMode={onMode} onRevoke={noop} onRevokeAll={noop} />);
    expect(open).toContain('aria-label="Mode of Web chat 1"');
    expect(open.match(/aria-pressed="true"[^>]*>Ask</)).not.toBeNull();
    expect(text(open)).toContain("Lowering to Read-only denies");
    expect(open).not.toContain('disabled=""><');
    const capped = renderToStaticMarkup(<ConnectionsTable grants={[grant({ mode: "read-only" })]} askOk={false} onMode={onMode} onRevoke={noop} onRevokeAll={noop} />);
    expect(capped).toMatch(/disabled=""[^>]*>Ask</);
    expect(text(capped)).toContain("set the mode under Tools to Ask first");
    const revoked = renderToStaticMarkup(<ConnectionsTable grants={[grant({ revokedAt: "2026-12-07T00:00:00.000Z" })]} askOk onMode={onMode} onRevoke={noop} onRevokeAll={noop} />);
    expect(revoked).not.toContain("Mode of");
  });

  it("lists connections with today's numbers and a Revoke button for active ones only", () => {
    const html = renderToStaticMarkup(<ConnectionsTable grants={[grant(), grant({ id: "g2", name: "Old", revokedAt: "2026-12-07T00:00:00.000Z" })]} onRevoke={noop} onRevokeAll={noop} />);
    const plain = text(html);
    expect(plain).toContain("Web chat 1");
    expect(plain).toContain("34,567");
    expect(html).toContain('title="34,567 characters sent today"');
    expect(html.match(/>Revoke</g)).toHaveLength(1);
    expect(plain).toContain("Revoked");
    expect(plain).not.toContain("Revoke all"); // only one active connection
    const two = renderToStaticMarkup(<ConnectionsTable grants={[grant(), grant({ id: "g2", name: "Web chat 2" })]} onRevoke={noop} onRevokeAll={noop} />);
    expect(text(two)).toContain("Revoke all");
    expect(text(renderToStaticMarkup(<ConnectionsTable grants={[]} onRevoke={noop} onRevokeAll={noop} />))).toContain("No website is connected yet.");
  });

  it("a waiting sign-in shows the code, the redirect host and the client name as text, with Allow and Deny", () => {
    const html = renderToStaticMarkup(<RequestCard r={request} defaultName="Web chat 2" onAllow={noop} onDeny={noop} />);
    expect(html).toContain(">K7PX2M<");
    expect(text(html)).toContain("Press Allow only if your browser shows this code: K7PX2M");
    expect(html).toContain("claude.ai");
    expect(html).toContain("Some &lt;b&gt;client&lt;/b&gt;"); // untrusted text, escaped
    expect(html).toContain('value="Web chat 2"');
    expect(html).toContain(">Allow<");
    expect(html).toContain(">Deny<");
  });

  it("names a new connection after the ones already there", () => {
    const label = (n: number) => `Web chat ${n}`;
    expect(nextConnectionName([], label)).toBe("Web chat 1");
    expect(nextConnectionName([grant()], label)).toBe("Web chat 2");
    expect(nextConnectionName([grant({ name: "Web chat 2" })], label)).toBe("Web chat 1");
    expect(nextConnectionName([grant()], label, 1)).toBe("Web chat 3");
  });

  it("accept-new and the cards: the switch needs the connector on", () => {
    const off = renderToStaticMarkup(<AllowBlock s={status()} onAcceptNew={noop} onAllow={noop} onDeny={noop} />);
    expect(switchOf(off)).toContain('disabled=""');
    const on = renderToStaticMarkup(<AllowBlock s={status({ state: "ready", acceptNewUntil: "2026-12-08T08:15:00.000Z", pending: [request] }, { enabled: true })} onAcceptNew={noop} onAllow={noop} onDeny={noop} />);
    expect(switchOf(on)).toContain('aria-checked="true"');
    expect(on).toContain(">K7PX2M<");
    expect(text(on)).toContain("Accept new connections for 15 minutes");
  });

  it("the address block shows the Funnel command, or the field for an address the user has", () => {
    const act = { setAddress: never, funnel: never, test: never };
    const funnel = renderToStaticMarkup(<AddressBlock s={status({}, { enabled: true })} act={act} onStatus={noop} onError={noop} />);
    expect(funnel).toContain("tailscale funnel --bg http://127.0.0.1:47383");
    expect(text(funnel)).toContain("Start Funnel");
    const missing = renderToStaticMarkup(<AddressBlock s={status({ funnel: { available: false, command: "x" } })} act={act} onStatus={noop} onError={noop} />);
    expect(text(missing)).toContain("Public https address");
    const tested = renderToStaticMarkup(<AddressBlock s={status({ selfTest: { result: "wrong-address", at: "2026-12-08T08:00:00.000Z" } }, { route: "custom", publicUrl: "https://h.example.com" })} act={act} onStatus={noop} onError={noop} />);
    expect(text(tested)).toContain("Wrong address");
    expect(tested).toContain('value="https://h.example.com"');
  });

  it("the Gemini part: setup steps with 'menus may change', the connector address, and the clients made here", () => {
    const act = { createGeminiClient: never, deleteClient: never };
    const clients: WebClient[] = [
      { id: "t3m_new", kind: "manual", name: "Gemini", redirectUris: [...WEB_GEMINI_REDIRECT_PATTERNS], createdAt: "2026-12-08T08:00:00.000Z" },
      { id: "t3m_used", kind: "manual", name: "Gemini 2", redirectUris: ["https://oauth-redirect.googleusercontent.com/r/abc"], createdAt: "2026-12-08T08:00:00.000Z" },
    ];
    const html = renderToStaticMarkup(<GeminiBlock s={status({ connectorUrl: "https://pc.tail1.ts.net/mcp", clients })} act={act} onChanged={noop} onError={noop} />);
    const plain = text(html);
    expect(plain).toContain("Gemini (custom apps)");
    expect(plain).toContain("Settings → Connected Apps → Custom apps → Add a custom app");
    expect(plain).toContain("Gemini's menus may change.");
    expect(plain).toContain("This does not sign you in to Google");
    expect(html.match(/<li>/g)).toHaveLength(5);
    expect(html).toContain("https://pc.tail1.ts.net/mcp");
    expect(plain).toContain("Make a client ID and secret");
    expect(plain).toContain("t3m_new");
    expect(plain).toContain("Google, until the first Allow");
    expect(plain).toContain("oauth-redirect.googleusercontent.com");
    expect(html.match(/>Remove</g)).toHaveLength(2);
    expect(html).not.toContain("<img");
    expect(text(renderToStaticMarkup(<GeminiBlock s={status()} act={act} onChanged={noop} onError={noop} />))).toContain("No client made yet.");
  });

  it("vendor names appear only in the help list, as plain text", () => {
    const html = renderToStaticMarkup(<CopyBlock url="https://pc.tail1.ts.net/mcp" />);
    expect(html).toContain("https://pc.tail1.ts.net/mcp");
    const items = [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain("claude.ai");
    expect(items[1]).toContain("ChatGPT");
    expect(items[2]).toContain("Claude Duet");
    expect(html.replace(/<li>[^<]*<\/li>/g, "")).not.toMatch(/claude|chatgpt|openai|anthropic|gemini/i);
    expect(html).not.toContain("<img");
    for (const [k, v] of Object.entries(en.web)) {
      if (k === "helpClaude" || k === "helpChatgpt" || k === "helpDuet") continue;
      // The OpenAI address filter (W15) must say whose list it is and that it blocks Claude too.
      if (k.startsWith("ip")) {
        expect(JSON.stringify(v), k).not.toMatch(/anthropic|gemini/i);
        continue;
      }
      // The Gemini part (W13) names Gemini and Google only, never another vendor.
      if (k.startsWith("gemini")) {
        expect(JSON.stringify(v), k).not.toMatch(/claude|chatgpt|openai|anthropic/i);
        continue;
      }
      expect(JSON.stringify(v), k).not.toMatch(/claude|chatgpt|openai|anthropic|gemini/i);
    }
  });

  it("the OpenAI address filter: off by default, a switch, the list's size and age, the error, Refresh, and that it blocks Claude too", () => {
    const act = { setIpFilter: never, refreshIpFilter: never };
    const off = renderToStaticMarkup(<IpFilterBlock s={status()} act={act} onStatus={noop} onError={noop} />);
    expect(text(off)).toContain("OpenAI address filter (optional, off)");
    expect(switchOf(off)).toContain('aria-checked="false"');
    expect(switchOf(off)).not.toContain("disabled");
    expect(text(off)).toContain("Off");
    expect(text(off)).toContain("0 address ranges");
    expect(text(off)).toContain("Not fetched yet");
    expect(text(off)).toContain("This also blocks Claude and other websites there.");
    expect(off).toMatch(/<button[^>]*>Refresh list<\/button>/);
    expect(off).not.toContain('role="status"');

    const on = renderToStaticMarkup(
      <IpFilterBlock
        s={status({ ipFilter: { enabled: true, source: "https://openai.com/chatgpt-connectors.json", state: "active", prefixes: 1, fetchedAt: "2026-12-08T08:00:00.000Z", refused: 3, error: "The last fetch failed: HTTP 503. The copy of 08:00 is used." } })}
        act={act} onStatus={noop} onError={noop}
      />,
    );
    expect(switchOf(on)).toContain('aria-checked="true"');
    expect(text(on)).toContain("Filtering");
    expect(text(on)).toContain("1 address range");
    expect(text(on)).toContain("Fetched ");
    expect(text(on)).toContain("3 calls refused since the Core started");
    expect(on).toContain('role="status"');
    expect(text(on)).toContain("HTTP 503");

    const none = renderToStaticMarkup(<IpFilterBlock s={status({ ipFilter: { enabled: true, source: "x", state: "refusing-all", prefixes: 0, refused: 0 } })} act={act} onStatus={noop} onError={noop} />);
    expect(none).toContain("t3-status--err");
    expect(text(none)).toContain("No usable list: every call is refused");

    const managed = renderToStaticMarkup(<IpFilterBlock s={status({ allowed: false })} act={act} onStatus={noop} onError={noop} />);
    expect(switchOf(managed)).toContain('disabled=""');
  });

  it("the tools block: project, the sets with Changes (only in Ask), the mode and the 40-tool note", () => {
    const html = renderToStaticMarkup(<ToolsBlock s={status({ modeCap: "ask", tools: [{ id: "knowledge__search", risk: "read" }], omitted: ["files__find"] })} projects={[{ id: "p1", name: "Riverside", instructions: "", rootFolder: null, createdAt: "" }]} onSave={noop} />);
    const plain = text(html);
    for (const s of ["Knowledge", "Drawings and PDF", "Excel", "Issues and clashes", "Project files", "Revit (read)", "Changes only in mode Ask, staged in a change set"]) expect(plain).toContain(s);
    expect(html.match(/type="checkbox" checked=""/g)).toHaveLength(4);
    // In Read-only the Changes box cannot be ticked.
    expect(html).toMatch(/<input type="checkbox" disabled=""\/>/);
    expect(html).toContain('aria-pressed="true">Read-only<');
    expect(html).toMatch(/aria-pressed="false">Ask</);
    expect(html).not.toMatch(/disabled="" aria-pressed="false">Ask|aria-pressed="false" disabled="">Ask/);
    expect(plain).toContain("Read-only: the website can read, never change");
    expect(plain).toContain("1 tool is offered now.");
    expect(plain).toContain("Left out by the 40-tool limit: files__find");
    expect(html).toContain(">Riverside<");
  });

  it("mode Ask: the Changes box works, and Ask is disabled with a note when the default mode or the policy keeps it read-only", () => {
    const ask = renderToStaticMarkup(<ToolsBlock s={status({ modeCap: "ask" }, { mode: "ask", toolSets: ["knowledge", "writes"] })} projects={[]} onSave={noop} />);
    expect(ask).toContain('aria-pressed="true">Ask<');
    expect(text(ask)).toContain("Ask: every change waits for your approval here, then goes to a change set");
    expect(ask).not.toMatch(/<input type="checkbox" disabled=""/);
    expect(ask.match(/type="checkbox" checked=""/g)).toHaveLength(2);

    const capped = renderToStaticMarkup(<ToolsBlock s={status({ modeCap: "read-only" }, { mode: "ask" })} projects={[]} onSave={noop} />);
    expect(capped).toMatch(/<button type="button" aria-pressed="false" disabled="">Ask</);
    expect(capped).toContain('aria-pressed="true">Read-only<');
    expect(text(capped)).toContain("Ask is not available: your default mode or your organization's policy keeps Desktop remote read-only.");
  });

  it("the sign-in card offers Ask only when allowed, and starts in Read-only", () => {
    const off = renderToStaticMarkup(<RequestCard r={request} defaultName="Web chat 2" onAllow={noop} onDeny={noop} />);
    expect(off).toMatch(/<button type="button" aria-pressed="false" disabled="">Ask</);
    expect(text(off)).toContain("To allow Ask, set the mode under Tools to Ask first.");
    const on = renderToStaticMarkup(<RequestCard r={request} defaultName="Web chat 2" askOk onAllow={noop} onDeny={noop} />);
    expect(on).toContain('aria-pressed="true">Read-only<');
    expect(on).toMatch(/<button type="button" aria-pressed="false">Ask</);
    expect(text(on)).not.toContain("set the mode under Tools");
    // The AllowBlock passes askOk only with the connector in Ask and the cap allowing it.
    const block = (mode: "ask" | "read-only", cap: "ask" | "read-only") =>
      renderToStaticMarkup(<AllowBlock s={status({ state: "ready", modeCap: cap, acceptNewUntil: "2026-12-08T08:15:00.000Z", pending: [request] }, { enabled: true, mode })} onAcceptNew={noop} onAllow={noop} onDeny={noop} />);
    expect(block("ask", "ask")).toMatch(/aria-pressed="false">Ask</);
    expect(block("read-only", "ask")).toMatch(/aria-pressed="false" disabled="">Ask</);
    expect(block("ask", "read-only")).toMatch(/aria-pressed="false" disabled="">Ask</);
  });

  it("the approval card of a website's write names the connection and offers only Allow once and Deny", async () => {
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: { path: "notes.txt", text: "x" }, risk: "write", web: { connection: "Web chat 1" } }} onDecide={noop} />);
    const plain = text(html);
    expect(plain).toContain("From a website: Web chat 1");
    expect(plain).toContain("Allow once");
    expect(plain).toContain("Deny");
    expect(plain).not.toContain("Allow for this chat");
    expect(plain).not.toContain("Always allow in this project");
    expect(html).toContain("notes.txt");
    await setLanguagePref("vi", { remember: false });
    expect(text(renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: {}, risk: "write", web: { connection: "Web chat 1" } }} onDecide={noop} />))).toContain("Từ một trang web: Web chat 1");
  });

  it("the recent calls never show arguments, only kind, tool, outcome and size", () => {
    const rows: WebAuditEntry[] = [{ id: 1, ts: "2026-12-08T08:00:00.000Z", grantId: "g1", grantName: "Web chat 1", kind: "tools/call", tool: "knowledge__search", risk: "read", outcome: "ok", chars: 1200, address: "160.79.104.10" }];
    const plain = text(renderToStaticMarkup(<AuditTable rows={rows} />));
    expect(plain).toContain("tools/call knowledge__search ok 1,200 160.79.104.10");
    expect(text(renderToStaticMarkup(<AuditTable rows={[]} />))).toContain("No calls yet.");
  });

  it("every web.* key exists in English and Vietnamese, with the same placeholders", () => {
    const ph = (v: unknown) => [...new Set([...JSON.stringify(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join();
    const enKeys = Object.keys(en.web);
    expect(Object.keys(vi.web).sort()).toEqual([...enKeys].sort());
    for (const k of enKeys) expect(ph((vi.web as Record<string, unknown>)[k]), k).toBe(ph((en.web as Record<string, unknown>)[k]));
    expect(vi.web.title).toBe("Truy cập từ xa");
    expect(en.web.title).toBe("Desktop remote");
  });

  it("renders in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<SwitchBlock s={status()} policy={undefined} ticked={false} onTick={noop} onToggle={noop} />);
    for (const s of ["Cho trang web dùng công cụ của máy này", "Tôi hiểu dữ liệu dự án sẽ rời khỏi máy này.", "Tắt"]) expect(html).toContain(s);
    const conn = renderToStaticMarkup(<ConnectionsTable grants={[grant()]} onRevoke={noop} onRevokeAll={noop} />);
    // UI11: the wide table scrolls in its own box, so Revoke stays reachable at 960 px.
    expect(conn).toContain('<div class="web-table"><table class="t3-table">');
    expect(conn).toContain(">Thu hồi<");
    expect(conn).toContain("Chỉ đọc");
  });
});
