import type { MicrosoftPairRequest, MicrosoftStatus, OutlookState } from "@t3lab/protocol";
import { DEFAULT_OUTLOOK_SETTINGS, MS_EXTRA_SCOPES } from "@t3lab/protocol";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadLanguage } from "../i18n";
import { MS_ROW } from "./connSummary";
import { IT_PAGE_URL, itMessage, scopesToAsk, MicrosoftCard, MicrosoftWaiting, OutlookCard } from "./MicrosoftPanel";
import { MicrosoftPairCard } from "./MicrosoftPairing";

const GUID = "11111111-2222-3333-4444-555555555555";
const st = (over: Partial<MicrosoftStatus>): MicrosoftStatus => ({
  tenant: "organizations",
  redirectUri: "http://localhost",
  state: "no-client",
  grantedScopes: [],
  persistence: "keychain",
  phonePairing: false,
  calls: [],
  ...over,
});

describe("Connections → Microsoft 365 card", () => {
  it("not set up: asks for the client id and tenant, shows the redirect URI to register and the IT note; Connect waits for a client id", () => {
    const html = renderToStaticMarkup(<MicrosoftCard st={st({})} clientId="" tenant="organizations" />);
    expect(html).toContain("Application (client) ID");
    expect(html).toContain("Tenant");
    expect(html).toContain("http://localhost");
    expect(html).toContain("Microsoft Entra");
    expect(html).toContain("Not set up");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);
    expect(html).not.toContain("Sign out");
  });

  it("with a client id the Connect button can be pressed", () => {
    const html = renderToStaticMarkup(<MicrosoftCard st={st({ state: "signed-out", clientId: GUID })} clientId={GUID} tenant="organizations" />);
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);
    expect(html).toContain("keychain");
  });

  it("with the app this build ships: one Connect button and nothing to type", () => {
    const html = renderToStaticMarkup(<MicrosoftCard st={st({ state: "signed-out", clientId: GUID, builtIn: true })} clientId={GUID} tenant="organizations" />);
    expect(html).not.toContain("Application (client) ID");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("register the app");
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toContain('disabled=""');
    expect(html).toContain("Use my company&#x27;s app");
  });

  it("signing in: Cancel, and the link to Microsoft's page when no browser opened", () => {
    const html = renderToStaticMarkup(<MicrosoftCard st={st({ state: "signing-in", clientId: GUID })} clientId={GUID} tenant="organizations" link="https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?x=1" />);
    expect(html).toContain("Waiting for the browser");
    expect(html).toContain("Cancel sign-in");
    expect(html).toContain("open the Microsoft sign-in page");
  });

  it("signed in: the account, the granted scopes, Sign out, no client id fields; and the sign-out notice", () => {
    const html = renderToStaticMarkup(
      <MicrosoftCard
        st={st({ state: "signed-in", clientId: GUID, account: { name: "An Nguyen", username: "an@contoso.com", tenantId: "t", objectId: "o" }, grantedScopes: ["User.Read", "Mail.Read"] })}
        clientId={GUID}
        tenant="organizations"
      />,
    );
    expect(html).toContain("Signed in as An Nguyen (an@contoso.com)");
    expect(html).toContain("User.Read");
    expect(html).toContain("Mail.Read");
    expect(html).toContain("Sign out");
    expect(html).not.toContain("Application (client) ID");
    const out = renderToStaticMarkup(<MicrosoftCard st={st({ state: "signed-out", clientId: GUID, notice: "Signed out. Microsoft has no way to revoke" })} clientId={GUID} tenant="organizations" />);
    expect(out).toContain("Microsoft has no way to revoke");
  });

  it("each source says what it waits for, and Ready only when Microsoft granted it (CN02)", () => {
    const card = (over: Partial<MicrosoftStatus>) => renderToStaticMarkup(<MicrosoftCard st={st({ clientId: GUID, ...over })} clientId={GUID} tenant="organizations" />);
    const label = (html: string, name: string) => new RegExp(`${name} <span class="t3-status t3-status--(\\w+)">([^<]+)`).exec(html)?.slice(1);
    const out = card({ state: "signed-out" });
    expect(label(out, "Phone pairing")).toEqual(["ring", "Works after sign-in"]);
    for (const s of ["Outlook mail and calendar", "Pinned chats", "To Do and Planner", "Teams channels"]) expect(label(out, s)).toEqual(["ring", "Needs your IT once"]);
    const basic = card({ state: "signed-in", grantedScopes: ["User.Read", "Mail.Read"] });
    expect(label(basic, "Phone pairing")).toEqual(["ok", "Ready"]);
    // Mail without the calendar is not the whole source.
    expect(label(basic, "Outlook mail and calendar")).toEqual(["ring", "Needs your IT once"]);
    expect(basic).toMatch(/>Allow all sources<\/button>/);
    const all = card({ state: "signed-in", grantedScopes: ["User.Read", ...MS_EXTRA_SCOPES] });
    expect(all).not.toContain(">Needs your IT once<");
    expect(all).not.toContain("Allow all sources");
    expect(all).toContain(">Sign out</button>");
  });

  it("signed in while Microsoft is asked for the sources: Cancel, still signed in (CN02)", () => {
    const html = renderToStaticMarkup(<MicrosoftCard st={st({ state: "signed-in", waitingForAccess: true, clientId: GUID, grantedScopes: ["User.Read"] })} clientId={GUID} tenant="organizations" />);
    expect(html).toContain("Waiting for Microsoft in your browser");
    expect(html).toContain(">Cancel</button>");
    expect(html).not.toContain("Allow all sources");
  });

  it("the Connections row says the state in short words", () => {
    expect(MS_ROW["signed-in"]).toMatchObject({ status: "ok", key: "ms.rowSignedIn" });
    expect(MS_ROW["no-client"].status).toBe("ring");
    expect(MS_ROW["signing-in"].status).toBe("run");
  });
});

describe("Connections → Microsoft 365 before microsoft.status answers (UI02)", () => {
  it("shows a loading row, not an empty page", () => {
    const html = renderToStaticMarkup(<MicrosoftWaiting />);
    expect(html).toContain("Loading…");
    expect(html).not.toContain("Check again");
  });

  it("says why and offers Check again when the call failed or is slow", () => {
    const failed = renderToStaticMarkup(<MicrosoftWaiting error="Core closed the socket" />);
    expect(failed).toContain("Microsoft 365 did not answer");
    expect(failed).toContain("Core closed the socket");
    expect(failed).toContain(">Check again</button>");
    const slow = renderToStaticMarkup(<MicrosoftWaiting slow />);
    expect(slow).toContain("Microsoft 365 did not answer");
    expect(slow).toContain(">Check again</button>");
  });
});

describe("Connections → Outlook for this project", () => {
  const state = (over: Partial<OutlookState> = {}): OutlookState => ({ settings: { ...DEFAULT_OUTLOOK_SETTINGS, folders: [{ id: "inbox", name: "Inbox" }] }, signedIn: true, missingScopes: [], ...over });

  it("asks for a project, then for the sign-in, before any setting", () => {
    expect(renderToStaticMarkup(<OutlookCard projectName={undefined} signedIn state={undefined} draft={undefined} />)).toContain("Open a project");
    const html = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn={false} state={undefined} draft={undefined} />);
    expect(html).toContain("Sign in to Microsoft 365 above first");
    expect(html).not.toContain("Mail folders");
  });

  it("signed in: the switch, folders, filters, calendar, read-only note, and the missing scopes with Allow", () => {
    const s = state({ missingScopes: ["Mail.Read", "Calendars.Read"] });
    const html = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn state={s} draft={s.settings} />);
    expect(html).toContain("Read Outlook for Hospital A");
    expect(html).toContain("Inbox");
    expect(html).toContain("Only from these sender domains");
    expect(html).toContain("Only with this tag in the subject");
    expect(html).toContain("Meetings of the next 14 days");
    expect(html).toContain("nothing is ever sent or changed in Outlook");
    expect(html).toContain("Microsoft has not allowed Mail.Read, Calendars.Read yet");
    expect(html).toContain("Allow what is missing");
  });

  it("Teams (BA14, BA21): Allow buttons until granted; then the account's channels and chats to tick, a private channel marked", () => {
    const s = state();
    const before = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn state={s} draft={s.settings} />);
    expect(before).toContain("Teams channels");
    expect(before).toContain("Allow Teams channels");
    expect(before).toContain("Allow pinned chats");
    expect(before).toContain("at most once a day");
    const picked = { ...s.settings, channels: [{ teamId: "t1", channelId: "c1", name: "Hospital BIM / Coordination" }] };
    const html = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn state={s} draft={picked} granted={["ChannelMessage.Read.All", "Team.ReadBasic.All", "Channel.ReadBasic.All", "Chat.Read"]}
      channels={[{ teamId: "t1", channelId: "c1", team: "Hospital BIM", channel: "Coordination", membership: "standard" }, { teamId: "t1", channelId: "c2", team: "Hospital BIM", channel: "Leads", membership: "private" }]}
      chats={[{ id: "chat-1", name: "Minh, Hoa", type: "group" }]} />);
    expect(html).not.toContain("Allow Teams channels");
    expect(html).toMatch(/<input type="checkbox" checked=""\/> Hospital BIM \/ Coordination/);
    expect(html).toContain("Leads<span class=\"t3-faint\"> (private: may need its owner&#x27;s consent)");
    expect(html).toContain("Minh, Hoa");
    expect(scopesToAsk(["Chat.Read", "Mail.Read"])).toEqual(["Mail.Read", "Calendars.Read", "Chat.Read"]);
  });

  it("To Do and Planner (BA25): Allow until Tasks.Read is granted; then the lists and plans to tick", () => {
    const s = state();
    const before = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn state={s} draft={s.settings} />);
    expect(before).toContain("To Do and Planner");
    expect(before).toContain("Allow To Do and Planner");
    const picked = { ...s.settings, taskLists: [{ kind: "todo" as const, id: "l1", name: "Punch list" }] };
    const html = renderToStaticMarkup(<OutlookCard projectName="Hospital A" signedIn state={s} draft={picked} granted={["Tasks.Read"]}
      taskLists={[{ kind: "todo", id: "l1", name: "Punch list" }, { kind: "planner", id: "p1", name: "Hospital plan" }]} />);
    expect(html).not.toContain("Allow To Do and Planner");
    expect(html).toMatch(/<input type="checkbox" checked=""\/> Punch list <span class="t3-faint">\(To Do\)/);
    expect(html).toContain("Hospital plan <span class=\"t3-faint\">(Planner)");
    expect(scopesToAsk(["Tasks.Read"])).toEqual(["Tasks.Read"]);
  });
});

describe("Ask IT (CN03)", () => {
  const url = `https://login.microsoftonline.com/t/adminconsent?client_id=${GUID}`;
  const card = (over: Partial<MicrosoftStatus>) => renderToStaticMarkup(<MicrosoftCard st={st({ state: "signed-in", clientId: GUID, grantedScopes: ["User.Read"], ...over })} clientId={GUID} tenant="organizations" />);

  it("shows the waiting sources, the link, both messages and Check again; no second allow button", () => {
    const html = card({ askIt: { adminConsentUrl: url } });
    expect(html).toContain("Waiting: Outlook mail and calendar, Pinned chats, To Do and Planner, Teams channels");
    for (const b of ["Copy link for IT", "Copy message (English)", "Copy message (Tiếng Việt)", "Check again", "Sign out"]) expect(html).toContain(`>${b}</button>`);
    expect(html).not.toContain("Allow all sources");
    expect(card({})).not.toContain("Check again");
  });

  it("the ready message carries the link, in English and in Vietnamese", async () => {
    await Promise.all([loadLanguage("en"), loadLanguage("vi")]);
    expect(itMessage("en", url)).toContain("please approve T3Lab Harness");
    expect(itMessage("vi", url)).toContain("duyệt T3Lab Harness");
    for (const lang of ["en", "vi"] as const) expect(itMessage(lang, url)).toContain(url);
    // CN05: the message links to the page for IT, and that section exists.
    for (const lang of ["en", "vi"] as const) expect(itMessage(lang, url)).toContain(IT_PAGE_URL);
    const heading = /^## (5a\. .+)$/m.exec(readFileSync(new URL("../../../../docs/it-deployment.md", import.meta.url), "utf8"))![1]!;
    expect(IT_PAGE_URL.split("#")[1]).toBe(heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-"));
  });
});

describe("Settings → Devices → Pair with my Microsoft account", () => {
  const req: MicrosoftPairRequest = { pairId: "p".repeat(20), name: "iPhone", username: "an@contoso.com", route: "lan", expiresAt: "2026-01-01T00:00:00Z" };

  it("is off and disabled until the PC is signed in", () => {
    const html = renderToStaticMarkup(<MicrosoftPairCard signedIn={false} enabled pending={[]} />);
    expect(html).toContain("Allow pairing with my Microsoft account");
    expect(html).toMatch(/<input type="checkbox" disabled=""/);
    expect(html).not.toMatch(/checked=""/);
    expect(html).toContain("Sign in to Microsoft 365 in Connections first");
  });

  it("a waiting phone gets Allow and Deny, with its account", () => {
    const html = renderToStaticMarkup(<MicrosoftPairCard signedIn enabled pending={[req]} />);
    expect(html).toMatch(/checked=""/);
    expect(html).toContain("Allow iPhone (signed in as an@contoso.com)?");
    expect(html).toContain(">Allow</button>");
    expect(html).toContain(">Deny</button>");
  });
});
