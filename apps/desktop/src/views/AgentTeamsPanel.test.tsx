import { AGENT_TEAM_TEMPLATES, NO_CAPS, type AgentDescriptor, type AgentTeamInfo, type AgentTeamMemberInfo, type ModelInfo, type ProviderAccount } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftOfTeam, emptyTeamDraft, newMember, reduceTeam } from "../core/agentTeamMap";
import type { CoreClient } from "../core/client";
import { teamStatusStoreFor } from "../core/teamStatus";
import type { TeamChatStatus, TeamMemberState, TeamMemberStatus } from "@t3lab/protocol";
import { readCacheFor } from "../core/coreData";
import { CoreContext } from "../core/useCore";
import { AgentTeamMap, cardInfo } from "./AgentTeamMap";
import { AddMemberPicker, AgentTeamsPanel, chatsOfTeam, openChat, shownChat, RemoveTeamDialog, TeamEditor, TemplateDialog, pickable, saveTeam, startTeamChat } from "./AgentTeamsPanel";
import { memberStateKey } from "./TeamChatParts";
import { AgentTeamMemberFields } from "./AgentTeamMemberForm";
import { setLanguagePref, t } from "../i18n";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const account: ProviderAccount = { id: "acc", kind: "mock", label: "Office server", credential: "none" };
const live: ModelInfo[] = [{ id: "live-1", displayName: "Live model one", contextWindow: 1, maxOutput: 1, caps: { ...NO_CAPS }, source: "api" }];

const agent = (id: string, over: Partial<AgentDescriptor> = {}): AgentDescriptor => ({ id, name: id.toUpperCase(), kind: "native", caps: { choosesModel: false, tools: true, images: false, reasoning: false }, status: "ready", ...over });
const agents: AgentDescriptor[] = [
  agent("native", { name: "Assistant", caps: { choosesModel: true, tools: true, images: true, reasoning: true } }),
  agent("preset-clash", { name: "Clash", source: "preset" }),
  agent("preset-naming", { name: "Naming", source: "preset" }),
  agent("gemini", { name: "Gemini CLI", kind: "acp", vendor: "Google", googleLogin: true, delegationLocked: "Gemini CLI signs in with a Google account and is never given work by another agent." }),
  agent("codex", { name: "Codex", kind: "acp", vendor: "OpenAI", status: "unavailable", detail: "not installed" }),
];

const member = (agentId: string, role: string, isLead = false): AgentTeamMemberInfo => ({ agentId, role, brief: "", name: agents.find((a) => a.id === agentId)?.name ?? agentId, isLead, ready: true });
const team = (over: Partial<AgentTeamInfo> = {}): AgentTeamInfo => ({
  id: "team-bim", name: "BIM coordination", description: "Checks the model", leadAgentId: "native", maxParallel: 4, origin: "user", revision: 1, createdAt: "", updatedAt: "", usable: true,
  members: [member("native", "Coordinator", true), member("preset-clash", "Clash"), member("preset-naming", "Naming and standards")],
  ...over,
});

function fakeCore(answers: Record<string, unknown | Error> = {}) {
  const calls: { method: string; params: unknown }[] = [];
  const core = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      const a = answers[method];
      return a instanceof Error ? Promise.reject(a) : Promise.resolve(a ?? []);
    },
  } as unknown as CoreClient;
  return { core, calls };
}

function renderPanel(teams: AgentTeamInfo[]) {
  const { core } = fakeCore();
  const cache = readCacheFor(core);
  cache.set("agentTeams.list", {}, teams);
  cache.set("agents.list", {}, agents);
  cache.set("providers.list", {}, [account]);
  return renderToStaticMarkup(<CoreContext.Provider value={core}><AgentTeamsPanel /></CoreContext.Provider>);
}

describe("Builder → Team: the list and the map", () => {
  it("lists the teams with their state and member count, and opens the first one's map", () => {
    const html = renderPanel([team(), team({ id: "team-b", name: "Second", usable: false, problem: "Clash is not ready", origin: "template", members: [member("native", "Lead", true), member("codex", "Reader")] })]);
    const plain = text(html);
    expect(plain).toContain("BIM coordination");
    expect(plain).toContain("Ready · 3 members");
    expect(plain).toContain("Cannot run · 2 members · From template");
    expect(plain).toContain("New team");
    expect(plain).toContain("From template…");
    // The map of the first team: a lead on top, members below, as lists.
    expect(html).toContain('role="list" aria-label="Lead"');
    expect(html).toContain('role="list" aria-label="Members"');
    expect(html.match(/role="listitem"/g)).toHaveLength(3);
    expect(plain).toContain("Assistant Coordinator");
    expect(plain).toContain("Clash Clash");
    expect(plain).toContain("3 of 12 members");
    expect(plain).toContain("Add member");
    expect(plain).toContain("New agent…");
    expect(plain).toContain("Alt + ← / →");
  });

  it("shows the empty state with the template entry when there is no team", () => {
    const plain = text(renderPanel([]));
    expect(plain).toContain("No team yet.");
    expect(plain).toContain("From template…");
    expect(plain).toContain("New team");
  });

  it("the lead card is marked, a member's card has Make lead, and a card's keys are named", () => {
    const d = draftOfTeam(team());
    const cards = Object.fromEntries(d.members.map((m) => [m.agentId, cardInfo(t, m.agentId, agents.find((a) => a.id === m.agentId), undefined)]));
    const html = renderToStaticMarkup(<AgentTeamMap draft={d} cards={cards} onSelect={noop} onAction={noop} />);
    expect(html.match(/data-lead="true"/g)).toHaveLength(1);
    expect(html.match(/>Make lead</g)).toHaveLength(2);
    expect(html).toContain('aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight L"');
    expect(html).toContain('draggable="true"');
    // The first member cannot move left, the last cannot move right.
    expect(html).toMatch(/aria-label="Move left" disabled=""/);
    expect(html).toMatch(/aria-label="Move right" disabled=""/);
    const readOnly = renderToStaticMarkup(<AgentTeamMap draft={d} cards={cards} readOnly onSelect={noop} onAction={noop} />);
    expect(readOnly).not.toContain("Make lead");
    expect(readOnly).not.toContain('draggable="true"');
  });

  it("an avatar is never red", () => {
    const d = draftOfTeam(team());
    const html = renderToStaticMarkup(<AgentTeamMap draft={d} cards={{ native: cardInfo(t, "native", agents[0], undefined) }} onSelect={noop} onAction={noop} />);
    const colours = [...html.matchAll(/--c:var\(--t3-data-(\d)\)/g)].map((m) => m[1]);
    expect(colours.length).toBeGreaterThan(0);
    expect(colours).not.toContain("8");
  });

  it("a Core error that names a member shows on its card", () => {
    const d = draftOfTeam(team());
    const html = renderToStaticMarkup(<AgentTeamMap draft={d} cards={{}} errors={{ "preset-clash": "Unknown agent: preset-clash" }} onSelect={noop} onAction={noop} />);
    expect(html).toContain('<p class="hint err ateam-card-error" role="alert">Unknown agent: preset-clash</p>');
  });

  it("a missing agent is shown as one; a problem the Core named is used when the agent list lacks it", () => {
    expect(cardInfo(t, "gone", undefined, undefined)).toMatchObject({ name: "gone", status: "Missing agent", tone: "warn" });
    expect(cardInfo(t, "gone", undefined, { ...member("gone", "R"), problem: "policy" })).toMatchObject({ status: "Turned off by your organization" });
    expect(cardInfo(t, "codex", agents[4], undefined)).toMatchObject({ status: "Not ready · not installed", tone: "warn" });
    expect(cardInfo(t, "gemini", agents[3], undefined)).toMatchObject({ status: "Google sign-in", tone: "warn" });
    expect(cardInfo(t, "native", agents[0], undefined)).toMatchObject({ status: "Ready", tone: "ok" });
  });
});

describe("Builder → Team: Add member", () => {
  it("lists the agents not yet in the team, ready first; a Google sign-in agent is disabled with its reason", () => {
    expect(pickable(agents, ["native"]).map((a) => a.id)).toEqual(["preset-clash", "preset-naming", "codex", "gemini"]);
    const html = renderToStaticMarkup(<AddMemberPicker agents={agents} inTeam={["native"]} onPick={noop} onClose={noop} />);
    const rows = [...html.matchAll(/<button type="button" class="ateam-pick-row"([^>]*)>.*?<\/button>/g)];
    expect(rows).toHaveLength(4);
    const gemini = rows.find((r) => r[0].includes("Gemini CLI"))!;
    expect(gemini[1]).toContain('disabled=""');
    expect(gemini[1]).toContain("never given work by another agent");
    expect(text(html)).toContain("Gemini CLI signs in with a Google account and is never given work by another agent.");
    // The others can be picked, an agent that is not ready too (a team may be built before an agent is installed).
    for (const r of rows.filter((x) => x !== gemini)) expect(r[1]).not.toContain("disabled");
    expect(text(html)).toContain("Not ready");
    // Without the Core's text the app's own is used.
    expect(text(renderToStaticMarkup(<AddMemberPicker agents={[agent("g", { name: "G", googleLogin: true })]} inTeam={[]} onPick={noop} onClose={noop} />))).toContain("Signs in with a Google account and cannot be in a team.");
    expect(text(renderToStaticMarkup(<AddMemberPicker agents={agents.slice(0, 1)} inTeam={["native"]} onPick={noop} onClose={noop} />))).toContain("Every agent is already in this team.");
  });

  it("the first member added is the lead, and the form asks for the role", () => {
    const d = reduceTeam(emptyTeamDraft(), { type: "add", member: newMember("preset-clash") });
    expect(d.leadAgentId).toBe("preset-clash");
    const html = renderToStaticMarkup(
      <AgentTeamMemberFields member={d.members[0]!} agent={agents[1]} accounts={[account]} accountId="" models={undefined} tools={[]} servers={[]} projects={[]} kbProjectId="" bases={undefined} onChange={noop} onAccount={noop} onKbProject={noop} />,
    );
    expect(html).toMatch(/<input class="t3-input" required="" maxLength="60" placeholder="Clash" aria-invalid="true" value=""\/>/);
    // A preset has its own model: no model picker; the Assistant has one, from the provider's list.
    expect(html).not.toContain("Provider");
    const native = renderToStaticMarkup(
      <AgentTeamMemberFields member={{ ...newMember("native", "Coordinator"), model: { accountId: "acc", model: "live-1" } }} agent={agents[0]} accounts={[account]} accountId="acc" models={live} tools={[]} servers={[]} projects={[]} kbProjectId="" bases={undefined} onChange={noop} onAccount={noop} onKbProject={noop} />,
    );
    expect(native).toContain('<option value="live-1" selected="">Live model one</option>');
    expect(text(native)).toContain("Narrow this member&#x27;s tools");
  });

  it("narrowed tools reuse the wizard's tools step", () => {
    const m = { ...newMember("preset-clash", "Clash"), tools: { mode: "only" as const, servers: ["revit"], tools: [], readOnly: true } };
    const html = renderToStaticMarkup(
      <AgentTeamMemberFields member={m} agent={agents[1]} accounts={[]} accountId="" models={undefined} tools={[{ id: "revit__get_elements", server: "revit", name: "get_elements", description: "", inputSchema: { type: "object" }, risk: "read" }]} servers={[{ id: "revit", label: "Revit", kind: "builtin", status: "ready", toolCount: 1 }]} projects={[]} kbProjectId="" bases={undefined} onChange={noop} onAccount={noop} onKbProject={noop} />,
    );
    expect(text(html)).toContain("All of Revit");
    expect(text(html)).toContain("1 of 1 tools allowed.");
  });
});

describe("Builder → Team: save, start chat, remove", () => {
  it("a save sends the whole team to agentTeams.save and returns what the Core answered", async () => {
    const saved = team({ revision: 2 });
    const { core, calls } = fakeCore({ "agentTeams.save": saved });
    const d = reduceTeam(draftOfTeam(team()), { type: "update", agentId: "preset-clash", patch: { brief: "Reads clash sets" } });
    await expect(saveTeam(core, { ...d, name: "  BIM coordination " })).resolves.toBe(saved);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      method: "agentTeams.save",
      params: {
        team: {
          id: "team-bim", name: "BIM coordination", description: "Checks the model", leadAgentId: "native", maxParallel: 4,
          members: [{ agentId: "native", role: "Coordinator", brief: "" }, { agentId: "preset-clash", role: "Clash", brief: "Reads clash sets" }, { agentId: "preset-naming", role: "Naming and standards", brief: "" }],
        },
      },
    });
  });

  it("a team with fewer than two members or a member without a role is not sent", async () => {
    const { core, calls } = fakeCore();
    const one = reduceTeam({ ...emptyTeamDraft(), name: "Solo" }, { type: "add", member: newMember("native", "Lead") });
    await expect(saveTeam(core, one)).rejects.toThrow("A team needs a lead and at least one member");
    const norole = reduceTeam(one, { type: "add", member: newMember("preset-clash", " ") });
    await expect(saveTeam(core, norole)).rejects.toThrow("Every member needs a role.");
    expect(calls).toHaveLength(0);
  });

  it("the Core's error text comes through as it is", async () => {
    const { core } = fakeCore({ "agentTeams.save": new Error("Gemini CLI signs in with a Google account and cannot be in a team."), "conversation.create": new Error("Not built yet") });
    await expect(saveTeam(core, draftOfTeam(team()))).rejects.toThrow("Gemini CLI signs in with a Google account and cannot be in a team.");
    await expect(startTeamChat(core, "team-bim")).rejects.toThrow("Not built yet");
  });

  it("Start chat calls conversation.create with the team id (and the project)", async () => {
    const { core, calls } = fakeCore({ "conversation.create": { id: "c1" } });
    await expect(startTeamChat(core, "team-bim", "p1")).resolves.toBe("c1");
    expect(calls[0]).toEqual({ method: "conversation.create", params: { teamId: "team-bim", projectId: "p1" } });
    await startTeamChat(core, "team-bim");
    expect(calls[1]!.params).toEqual({ teamId: "team-bim" });
  });

  function renderEditor(over: Partial<Parameters<typeof TeamEditor>[0]> = {}) {
    const { core } = fakeCore();
    return renderToStaticMarkup(
      <CoreContext.Provider value={core}>
        <TeamEditor info={team()} agents={agents} accounts={[account]} managed={false} flash={undefined} onSaved={noop} onRemoved={noop} onAgentsChanged={noop} {...over} />
      </CoreContext.Provider>,
    );
  }
  const button = (html: string, label: string) => new RegExp(`<button[^>]*?(disabled="")?[^>]*>(?:<i[^>]*></i> )?${label}</button>`).exec(html);

  it("an unchanged saved team has Save off and Start chat on; a new team has Start chat off", () => {
    const html = renderEditor();
    expect(html).toMatch(/<button type="button" class="t3-btn t3-btn--sm t3-btn--primary" disabled="">Save team<\/button>/);
    expect(html).toMatch(/<button type="button" class="t3-btn t3-btn--sm">Start chat<\/button>/);
    expect(text(html)).toContain("Remove team");
    const fresh = renderEditor({ info: undefined });
    expect(fresh).toMatch(/class="t3-btn t3-btn--sm" disabled="" title="Save the team first\.">Start chat/);
    expect(text(fresh)).toContain("Give the team a name.");
    expect(fresh).not.toContain("Remove team");
    expect(button(fresh, "Save team")).toBeTruthy();
  });

  it("a team the Core says cannot run shows why; an organization policy turns every edit off", () => {
    const html = renderEditor({ info: team({ usable: false, problem: "Assistant is not available" }) });
    expect(text(html)).toContain("Cannot run: Assistant is not available");
    const managed = renderEditor({ managed: true });
    expect(managed).toMatch(/class="t3-btn t3-btn--sm t3-btn--primary" disabled="">Save team/);
    expect(managed).toMatch(/class="t3-btn t3-btn--sm" disabled="">Start chat/);
    expect(managed).toMatch(/class="t3-btn t3-btn--sm" disabled=""[^>]*aria-expanded="false"><i class="codicon codicon-add" aria-hidden="true"><\/i> Add member/);
    expect(managed).not.toContain("Alt + ← / →");
    expect(managed).not.toContain("Make lead");
  });

  it("a flash line from the last action is shown", () => {
    expect(text(renderEditor({ flash: "Team saved." }))).toContain("Team saved.");
  });

  it("Remove asks first, says the presets stay and how many chats still name the team", () => {
    const html = renderToStaticMarkup(<RemoveTeamDialog name="BIM coordination" chats={2} onConfirm={noop} onCancel={noop} />);
    expect(html).toContain('role="alertdialog"');
    const plain = text(html);
    expect(plain).toContain("Remove the team “BIM coordination”?");
    expect(plain).toContain("the presets made for this team are not removed");
    expect(plain).toContain("2 team chats still name this team.");
    expect(text(renderToStaticMarkup(<RemoveTeamDialog name="X" chats={1} onConfirm={noop} onCancel={noop} />))).toContain("1 team chat still names this team.");
    expect(text(renderToStaticMarkup(<RemoveTeamDialog name="X" onConfirm={noop} onCancel={noop} />))).not.toContain("still name");
  });
});

describe("Builder → Team: the template dialog", () => {
  const props = { templates: [...AGENT_TEAM_TEMPLATES], templateId: "bim-coordination", accounts: [account], accountId: "", model: "", models: undefined, onTemplate: noop, onAccount: noop, onModel: noop, onMake: noop, onClose: noop };
  const make = (html: string) => /<button type="button" class="t3-btn t3-btn--sm t3-btn--primary"([^>]*)>(?:Make the team|Making…)<\/button>/.exec(html)?.[1] ?? "";

  it("explains the five agents, with the coordinator as lead, and asks for an account and a model", () => {
    const html = renderToStaticMarkup(<TemplateDialog {...props} />);
    const plain = text(html);
    expect(html).toContain('role="dialog"');
    expect(plain).toContain("BIM coordination");
    expect(plain).toContain("5 agents are made:");
    for (const n of ["Coordinator", "Clash", "Naming and standards", "Schedule QA", "Spec reader"]) expect(plain).toContain(n);
    expect(html.match(/ateam-lead-tag/g)).toHaveLength(1);
    expect(plain).toContain("Office server");
    expect(make(html)).toContain('disabled=""');
  });

  it("Make the team stays off until an account and a model of its live list are picked; the list is the provider's", () => {
    expect(make(renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" />))).toContain('disabled=""');
    const ready = renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" model="live-1" models={live} />);
    expect(make(ready)).not.toContain("disabled");
    expect(ready).toContain('<option value="live-1" selected="">Live model one</option>');
    expect(ready.match(/<option value="[^"]*live[^"]*"/g)).toHaveLength(1);
    expect(make(renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" model="live-1" models={live} busy />))).toContain('disabled=""');
  });

  it("shows the Core's error (a model that is not in the list) and a models error", () => {
    const html = renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" model="x" models={live} error={'The model "x" is not in the model list of this account. Pick one from the list.'} />);
    expect(html).toContain('<p class="hint err" role="alert">The model &quot;x&quot; is not in the model list of this account. Pick one from the list.</p>');
    expect(renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" modelsError="Cannot reach the provider" />)).toContain("Cannot reach the provider");
  });

  it("names no model in the code", () => {
    const html = renderToStaticMarkup(<TemplateDialog {...props} accountId="acc" models={[]} />);
    expect(html.match(/<option/g)!.length).toBeLessThanOrEqual(4);
    expect(text(renderToStaticMarkup(<TemplateDialog {...props} templates={[]} />))).toContain("No template available.");
  });
});

describe("Builder → Team in Vietnamese", () => {
  beforeEach(() => setLanguagePref("vi", { remember: false }));
  afterEach(() => setLanguagePref("en", { remember: false }));

  it("uses Nhóm agent, Trưởng nhóm and Thành viên", () => {
    const html = renderToStaticMarkup(<AddMemberPicker agents={agents} inTeam={[]} onPick={noop} onClose={noop} />);
    expect(text(html)).toContain("Chọn một agent cho nhóm");
    const d = draftOfTeam(team());
    const map = renderToStaticMarkup(<AgentTeamMap draft={d} cards={{}} onSelect={noop} onAction={noop} />);
    expect(map).toContain('aria-label="Trưởng nhóm"');
    expect(map).toContain('aria-label="Thành viên"');
    expect(map).toContain(">Đặt làm trưởng nhóm<");
    expect(text(renderToStaticMarkup(<RemoveTeamDialog name="X" chats={2} onConfirm={noop} onCancel={noop} />))).toContain("2 chat nhóm vẫn nhắc đến nhóm này.");
  });
});

describe("Builder → Team: live status on the map (N02e)", () => {
  const ms = (agentId: string, role: string, over: Partial<TeamMemberStatus> = {}): TeamMemberStatus => ({ agentId, name: agents.find((a) => a.id === agentId)?.name ?? agentId, role, isLead: false, state: "idle", ...over });
  const chat = (id: string, updatedAt: string, members: TeamMemberStatus[], over: Partial<TeamChatStatus> = {}): TeamChatStatus => ({
    conversationId: id, title: `Chat ${id}`, projectId: null, teamId: "team-bim", teamName: "BIM coordination", leadAgentId: "native", state: "idle", members, waiting: 0, updatedAt, ...over,
  });
  const lead = (over: Partial<TeamMemberStatus> = {}) => ms("native", "Coordinator", { isLead: true, conversationId: "c-new", ...over });

  /** The panel with the status list loaded through the store, as the app does. */
  async function renderLive(statuses: TeamChatStatus[]) {
    const { core } = fakeCore({ "teamChat.status": statuses });
    const cache = readCacheFor(core);
    cache.set("agentTeams.list", {}, [team()]);
    cache.set("agents.list", {}, agents);
    cache.set("providers.list", {}, [account]);
    await teamStatusStoreFor(core).load();
    return renderToStaticMarkup(<CoreContext.Provider value={core}><AgentTeamsPanel /></CoreContext.Provider>);
  }

  it("shows each member's state word and tool: now, last, none", async () => {
    const states: TeamMemberState[] = ["idle", "queued", "running", "waiting_approval", "waiting_question", "offline", "missing"];
    const html = await renderLive([chat("c-new", "2026-01-02T00:00:00Z", [
      lead({ state: "running", tool: { name: "bash" } }),
      ms("preset-clash", "Clash", { state: "idle", conversationId: "c-clash", lastTool: { name: "grep", at: "2026-01-02T00:00:00Z" } }),
      ms("preset-naming", "Naming", { state: "waiting_approval", conversationId: "c-naming" }),
    ])]);
    const plain = text(html);
    expect(html).toContain('data-state="running"');
    expect(html).toContain('data-state="idle"');
    expect(html).toContain('data-state="waiting_approval"');
    expect(plain).toContain("now: bash");
    expect(plain).toContain("last: grep");
    expect(html).toContain(">Waiting for approval<");
    // Every state has a word (the team bar's words are reused).
    for (const s of states) expect(t(memberStateKey(s))).toBeTruthy();
  });

  it("uses the newest team chat of this team and ignores chats of other teams", async () => {
    const html = await renderLive([
      chat("c-other", "2026-01-09T00:00:00Z", [lead({ state: "running", tool: { name: "other-team-tool" } })], { teamId: "team-x" }),
      chat("c-new", "2026-01-03T00:00:00Z", [lead({ state: "running", tool: { name: "new-tool" } })]),
      chat("c-old", "2026-01-01T00:00:00Z", [lead({ state: "running", tool: { name: "old-tool" } })]),
    ]);
    const plain = text(html);
    expect(plain).toContain("now: new-tool");
    expect(plain).not.toContain("old-tool");
    expect(plain).not.toContain("other-team-tool");
    expect(chatsOfTeam([chat("a", "1", []), chat("b", "2", [], { teamId: "z" })], "team-bim").map((c) => c.conversationId)).toEqual(["a"]);
    const two = [chat("a", "2", []), chat("b", "1", [])];
    expect(shownChat(two, undefined)?.conversationId).toBe("a");
    expect(shownChat(two, "b")?.conversationId).toBe("b");
    expect(shownChat(two, "gone")?.conversationId).toBe("a");
  });

  it("offers a chat picker only when the team has several chats", async () => {
    const one = await renderLive([chat("c-new", "2026-01-03T00:00:00Z", [lead()])]);
    expect(one).not.toContain("Live status from");
    const many = await renderLive([chat("c-new", "2026-01-03T00:00:00Z", [lead()]), chat("c-old", "2026-01-01T00:00:00Z", [lead()])]);
    expect(many).toContain("Live status from");
    expect(many).toContain('<option value="c-new" selected="">Chat c-new</option>');
    expect(many).toContain('<option value="c-old">Chat c-old</option>');
  });

  it("shows no live status and a hint to start a chat when the team has no team chat", async () => {
    const html = await renderLive([chat("c-other", "2026-01-09T00:00:00Z", [lead({ state: "running", tool: { name: "x" } })], { teamId: "team-x" })]);
    expect(html).not.toContain("data-state=");
    expect(text(html)).toContain("Start a chat with this team to see who is working and on what.");
    expect(text(await renderLive([chat("c-new", "1", [lead()])]))).not.toContain("Start a chat with this team");
  });

  it("a member with a chat has a button that names it; one without a chat has none; the edit keys stay", async () => {
    const html = await renderLive([chat("c-new", "2026-01-03T00:00:00Z", [lead(), ms("preset-clash", "Clash", { conversationId: "c-clash" }), ms("preset-naming", "Naming")])]);
    expect(html).toContain('title="Open the chat of Clash"');
    expect(html).toContain('title="Open the chat of Assistant"');
    expect(html).not.toContain('title="Open the chat of Naming');
    expect(html.match(/ateam-live-btn/g)).toHaveLength(2);
    expect(html).toContain('aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight L"');
    expect(html).toContain('draggable="true"');
  });

  it("a click opens that chat in the chat view", () => {
    const calls: string[] = [];
    openChat({ openChatAt: (id: string) => { calls.push(`open ${id}`); }, setView: (v: string) => { calls.push(`view ${v}`); } } as never, "c-clash");
    expect(calls).toEqual(["open c-clash", "view chat"]);
    expect(() => openChat(null, "x")).not.toThrow();
  });
});
