import type { AgentTeamInfo, TeamChatStatus, TeamMemberState, TeamMemberStatus } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import type { TeamNote } from "../core/thread";
import { CoreContext } from "../core/useCore";
import { PromptLinkBanner } from "./PromptLinkBanner";
import { ComposerMenu } from "./ComposerParts";
import { ChangeLeadDialog, ComposerLead, LeadMenuList, MemberChatHeaderView, MemberChip, NewChatMenu, PendingTeamChip, TeamBar, TeamBrokenBanner, TeamNoteRow, TeamPickList, changeLead, stopAndChangeLead } from "./TeamChatParts";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const noop = async () => {};
const member = (agentId: string, name: string, role: string, state: TeamMemberState = "idle", over: Partial<TeamMemberStatus> = {}): TeamMemberStatus => ({ agentId, name, role, isLead: false, state, ...over });
const status = (over: Partial<TeamChatStatus> = {}): TeamChatStatus => ({
  conversationId: "c1", title: "Doors", projectId: "p", teamId: "team-bim", teamName: "BIM coordination", leadAgentId: "native", state: "idle", waiting: 0, updatedAt: "2026-12-08T10:00:00Z",
  members: [member("native", "Assistant", "Coordinator", "idle", { isLead: true, conversationId: "c1" }), member("clash", "Clash", "Clash detection", "running", { conversationId: "c2", tool: { name: "revit__get_clashes" } }), member("naming", "Naming", "Standards")],
  ...over,
});
const bar = (s: TeamChatStatus, initial?: Parameters<typeof TeamBar>[0]["initial"]) => renderToStaticMarkup(
  <TeamBar status={s} onOpenChat={() => {}} onSetLead={noop} onStopAndSetLead={noop} onTakeOut={noop} onPickOther={noop} onOpenMap={() => {}} onOpenConnections={() => {}} {...(initial ? { initial } : {})} />,
);

describe("the team bar", () => {
  it("shows the team, its run state, 'Lead: <name>' as a menu button and a chip per member", () => {
    const html = bar(status({ state: "running", waiting: 2 }));
    const plain = text(html);
    expect(plain).toContain("BIM coordination");
    expect(plain).toContain("Working");
    expect(plain).toContain("Lead: Assistant");
    expect(html).toContain('aria-haspopup="menu"');
    expect(plain).toContain("2 waiting for you");
    expect(html.match(/tchat-chip /g)).toHaveLength(3);
    // The running member names its tool and opens its chat; the lead's chip is this chat.
    expect(plain).toContain("now: revit__get_clashes");
    expect(html).toContain('title="Open the chat of Clash"');
    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain("tchat-banner");
  });

  it("has no Open grid button or grid reference", () => {
    expect(bar(status()).toLowerCase()).not.toContain("grid");
  });

  it("a chip for each member state, with its label and colour class; a member without a chat cannot be opened", () => {
    const states: [TeamMemberState, string][] = [["idle", "Idle"], ["queued", "Queued"], ["running", "Working"], ["waiting_approval", "Waiting for approval"], ["waiting_question", "Waiting for an answer"], ["offline", "Offline"], ["missing", "Missing"]];
    for (const [state, label] of states) {
      const html = renderToStaticMarkup(<ul><MemberChip m={member("x", "Xavier", "Role", state, { conversationId: "c9" })} onOpen={() => {}} /></ul>);
      expect(html).toContain(`tchat-chip--${state}`);
      expect(text(html)).toContain(label);
      expect(html).toContain("<button");
    }
    const none = renderToStaticMarkup(<ul><MemberChip m={member("x", "Xavier", "Role")} onOpen={() => {}} /></ul>);
    expect(none).not.toContain("<button");
    expect(none).toContain("has no chat yet");
    const last = renderToStaticMarkup(<ul><MemberChip m={member("x", "Xavier", "Role", "idle", { conversationId: "c9", lastTool: { name: "files__read", at: "" } })} onOpen={() => {}} /></ul>);
    expect(text(last)).toContain("last: files__read");
  });

  it("never colours with red a thing that is not a status: chips use status tokens only", () => {
    const html = bar(status());
    expect(html).not.toMatch(/data-8|#[0-9a-f]{3,6}/i);
  });
});

describe("the Lead menu", () => {
  it("lists every member: the current lead is checked, one that is offline or missing is disabled with its state", () => {
    const s = status({ members: [...status().members, member("codex", "Codex", "Reader", "offline"), member("gone", "Gone", "Old", "missing")] });
    const html = renderToStaticMarkup(<LeadMenuList status={s} onPick={() => {}} />);
    const rows = html.split("<button").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain('aria-checked="true"');
    expect(rows[0]).toContain("disabled");
    expect(text(rows[0]!)).toContain("Current lead");
    expect(rows[1]).toContain('aria-checked="false"');
    expect(rows[1]).not.toContain("disabled");
    expect(rows[3]).toContain("disabled");
    expect(text(rows[3]!)).toContain("Offline");
    expect(rows[4]).toContain("disabled");
    expect(text(rows[4]!)).toContain("Missing");
  });
  it("opens from the bar", () => {
    expect(bar(status(), { menu: "lead" })).toContain('role="menuitemradio"');
  });
});

describe("the change-lead dialog", () => {
  const to = status().members[1]!;
  const dialog = (busy: boolean) => renderToStaticMarkup(<ChangeLeadDialog team={status()} to={to} busy={busy} onChange={noop} onStopAndChange={noop} onCancel={() => {}} />);
  it("asks 'Make <name> the lead of this chat?' with an optional note and Make lead", () => {
    const html = dialog(false);
    const plain = text(html);
    expect(plain).toContain("Make Clash the lead of this chat?");
    expect(plain).toContain("Assistant stays in the team as a member");
    expect(html).toContain("<textarea");
    expect(plain).toContain("Make lead");
    expect(plain).not.toContain("Stop and change lead");
  });
  it("while the lead works it offers 'Stop and change lead' instead", () => {
    const plain = text(dialog(true));
    expect(plain).toContain("Stop and change lead");
    expect(plain).toContain("Assistant is working in this chat");
    expect(plain).not.toContain("Make lead");
  });
  it("the bar opens it for the picked member, and is busy by the status state", () => {
    expect(text(bar(status({ state: "running", runId: "r1" }), { leadTo: "clash" }))).toContain("Stop and change lead");
    expect(text(bar(status({ state: "waiting_user" }), { leadTo: "clash" }))).toContain("Stop and change lead");
    expect(text(bar(status({ state: "idle" }), { leadTo: "clash" }))).toContain("Make lead");
  });
});

function fakeCore(statuses: TeamChatStatus["state"][]) {
  const calls: [string, unknown][] = [];
  let i = 0;
  const core = {
    call: async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === "teamChat.status") return [status({ state: statuses[Math.min(i++, statuses.length - 1)]! })];
      if (method === "teamChat.setLead") return { conversation: { id: "c1", team: { role: "lead", teamId: "t", leadAgentId: "clash" } }, handoffTokens: 10 };
      return {};
    },
  } as unknown as CoreClient;
  return { core, calls };
}

describe("changing the lead", () => {
  it("changeLead sends the note only when there is one", async () => {
    const f = fakeCore(["idle"]);
    await changeLead(f.core, { conversationId: "c1", agentId: "clash", note: "  check doors " });
    await changeLead(f.core, { conversationId: "c1", agentId: "clash", note: " " });
    expect(f.calls).toEqual([["teamChat.setLead", { conversationId: "c1", agentId: "clash", note: "check doors" }], ["teamChat.setLead", { conversationId: "c1", agentId: "clash" }]]);
  });
  it("Stop and change lead cancels the run, waits for its end, then sets the lead", async () => {
    const f = fakeCore(["running", "running", "idle"]);
    await stopAndChangeLead(f.core, { conversationId: "c1", agentId: "clash", runId: "r1", pause: async () => {}, notStopped: "late" });
    expect(f.calls.map((c) => c[0])).toEqual(["run.cancel", "teamChat.status", "teamChat.status", "teamChat.status", "teamChat.setLead"]);
    expect(f.calls[0]).toEqual(["run.cancel", { runId: "r1" }]);
  });
  it("gives up with the text when the run does not stop", async () => {
    const f = fakeCore(["running"]);
    await expect(stopAndChangeLead(f.core, { conversationId: "c1", agentId: "clash", runId: "r1", tries: 3, pause: async () => {}, notStopped: "late" })).rejects.toThrow("late");
    expect(f.calls.some((c) => c[0] === "teamChat.setLead")).toBe(false);
  });
});

describe("the broken-team banner", () => {
  const banner = (s: TeamChatStatus) => renderToStaticMarkup(<TeamBrokenBanner status={s} onChangeLead={() => {}} onOpenConnections={() => {}} onPickOther={() => {}} onTakeOut={() => {}} />);
  it("a lead that cannot run: the Core's reason, Change lead and Open Connections", () => {
    const html = banner(status({ state: "broken", problem: "Its lead Codex is not available (not installed)" }));
    const plain = text(html);
    expect(html).toContain('role="alert"');
    expect(plain).toContain("This team cannot run");
    expect(plain).toContain("Its lead Codex is not available (not installed)");
    expect(plain).toContain("Change lead");
    expect(plain).toContain("Open Connections");
    expect(plain).not.toContain("Pick another team");
  });
  it("a removed team: Pick another team and Take out of the team", () => {
    const plain = text(banner(status({ state: "broken", members: [] })));
    expect(plain).toContain("no longer exists");
    expect(plain).toContain("Pick another team");
    expect(plain).toContain("Take out of the team");
    expect(plain).not.toContain("Open Connections");
  });
  it("a removed team as the Core sends it (teamGone, the lead still listed)", () => {
    const plain = text(banner(status({ state: "broken", teamGone: true })));
    expect(plain).toContain("Pick another team");
    expect(plain).not.toContain("Open Connections");
  });
  it("shows inside the bar of a broken team", () => {
    expect(bar(status({ state: "broken", problem: "x" }))).toContain("tchat-banner");
  });
});

describe("a member's chat", () => {
  const team = { role: "member" as const, teamId: "team-bim", parentConversationId: "c1", memberAgentId: "clash" };
  it("says '<role> in <team>' with its state and a way back to the team chat", () => {
    const plain = text(renderToStaticMarkup(<MemberChatHeaderView team={team} status={status()} onBack={() => {}} />));
    expect(plain).toContain("Clash detection in BIM coordination");
    expect(plain).toContain("Working");
    expect(plain).toContain("Back to the team chat");
  });
  it("without the team chat's status it still names the team id", () => {
    expect(text(renderToStaticMarkup(<MemberChatHeaderView team={team} status={undefined} onBack={() => {}} />))).toContain("chat in team-bim");
  });
});

describe("team notes", () => {
  const row = (n: TeamNote) => text(renderToStaticMarkup(<TeamNoteRow n={n} />));
  it("renders attached, detached and lead changed", () => {
    expect(row({ kind: "attached", p: { teamId: "t", teamName: "BIM", leadAgentId: "native", members: [{ agentId: "native", name: "Assistant", role: "Coordinator" }], by: "user" } })).toContain("This chat now works with the team BIM. Lead: Assistant.");
    expect(row({ kind: "detached", p: { teamId: "t", teamName: "BIM" } })).toContain("This chat left the team BIM.");
    const changed = row({ kind: "lead_changed", p: { teamId: "t", fromAgentId: "a", fromLabel: "Assistant", toAgentId: "c", toLabel: "Codex", note: "doors", summary: "S", tokens: 1800 } });
    expect(changed).toContain("Lead changed: Assistant → Codex");
    expect(changed).toContain("Note: doors");
    expect(changed).toContain("What Codex got (1.8K tokens)");
  });
});

describe("pickers and the composer", () => {
  const team = (id: string, name: string, over: Partial<AgentTeamInfo> = {}): AgentTeamInfo => ({ id, name, description: "", leadAgentId: "native", maxParallel: 4, origin: "user", revision: 1, createdAt: "", updatedAt: "", usable: true, members: [{ agentId: "native", role: "Lead", brief: "", name: "Assistant", isLead: true, ready: true }], ...over });
  it("the team list shows lead and members, and disables a team that cannot run, with the Core's reason", () => {
    const html = renderToStaticMarkup(<TeamPickList teams={[team("a", "BIM"), team("b", "Broken", { usable: false, problem: "Its lead is missing" })]} onPick={() => {}} />);
    expect(text(html)).toContain("Lead: Assistant · 1 member");
    expect(text(html)).toContain("Cannot run: Its lead is missing");
    expect(html.match(/disabled/g)).toHaveLength(1);
    expect(text(renderToStaticMarkup(<TeamPickList teams={[]} onPick={() => {}} />))).toContain("No teams yet");
  });
  it("New chat ▾ has a Chat entry and a Team chat group; managed teams show the note", () => {
    const core = { call: async () => [] } as unknown as CoreClient;
    const html = renderToStaticMarkup(<CoreContext.Provider value={core}><NewChatMenu label="New chat" onNew={() => {}} onNewTeam={() => {}} initialOpen /></CoreContext.Provider>);
    expect(text(html)).toContain("Chat");
    expect(text(html)).toContain("Team chat");
    expect(html).toContain('aria-haspopup="menu"');
    const managed = renderToStaticMarkup(<CoreContext.Provider value={core}><NewChatMenu label="New chat" onNew={() => {}} onNewTeam={() => {}} managed initialOpen /></CoreContext.Provider>);
    expect(text(managed)).toContain("turned agent teams off");
  });
  it("New chat ▾ offers Plan with a team, off while teams are managed", () => {
    const core = { call: async () => [] } as unknown as CoreClient;
    const html = renderToStaticMarkup(<CoreContext.Provider value={core}><NewChatMenu label="New chat" onNew={() => {}} onNewTeam={() => {}} onNewPlan={() => {}} initialOpen /></CoreContext.Provider>);
    expect(text(html)).toContain("Plan with a team");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>\s*<i[^>]*codicon-checklist/);
    const managed = renderToStaticMarkup(<CoreContext.Provider value={core}><NewChatMenu label="New chat" onNew={() => {}} onNewTeam={() => {}} onNewPlan={() => {}} managed initialOpen /></CoreContext.Provider>);
    expect(managed).toMatch(/<button[^>]*disabled=""[^>]*>\s*<i[^>]*codicon-checklist/);
  });
  it("the @ menu groups Files, Agents and Teams with headings; Files alone has none", () => {
    const items = [
      { kind: "mention" as const, s: { kind: "file" as const, path: "a.md", name: "a.md", format: "text" as const } },
      { kind: "member" as const, s: { kind: "agent" as const, agentId: "clash", name: "Clash", role: "Clash detection", ready: true } },
      { kind: "member" as const, s: { kind: "agent" as const, agentId: "naming", name: "Naming", ready: false } },
    ];
    const html = renderToStaticMarkup(<ComposerMenu id="m" items={items} index={0} onPick={() => {}} onHover={() => {}} />);
    expect(html.match(/cmenu-group/g)).toHaveLength(2);
    expect(text(html)).toMatch(/Files.*a\.md.*Agents.*Clash.*Clash detection.*Naming.*Not available now/);
    const teams = renderToStaticMarkup(<ComposerMenu id="m" items={[{ kind: "team", s: { kind: "team", teamId: "t", name: "BIM", leadName: "Assistant", members: 3, usable: true } }]} index={0} onPick={() => {}} onHover={() => {}} />);
    expect(text(teams)).toContain("3 members");
    const filesOnly = renderToStaticMarkup(<ComposerMenu id="m" items={[items[0]!]} index={0} onPick={() => {}} onHover={() => {}} />);
    expect(filesOnly).not.toContain("cmenu-group");
  });
  it("the composer shows the lead in place of the agent picker, and the team a new chat will start with", () => {
    expect(text(renderToStaticMarkup(<ComposerLead status={status()} />))).toContain("Lead: Assistant");
    expect(text(renderToStaticMarkup(<PendingTeamChip name="BIM" onRemove={() => {}} />))).toContain("Team: BIM");
  });
});

describe("the link's team hint", () => {
  const teams = [{ id: "team-bim", name: "BIM coordination" }];
  const render = (team: string, picked?: string) => renderToStaticMarkup(
    <PromptLinkBanner banner={{ kind: "opened", team, notes: [] }} teamHint={{ teams, picked, onUse: () => {}, onUndo: () => {} }} onDismiss={() => {}} />,
  );
  it("offers 'Use this team' for a known team and attaches nothing by itself", () => {
    const plain = text(render("BIM coordination"));
    expect(plain).toContain("This link suggests the team BIM coordination.");
    expect(plain).toContain("Use this team");
  });
  it("after the button it says the chat starts with the team and offers Undo", () => {
    const plain = text(render("team-bim", "team-bim"));
    expect(plain).toContain("This chat starts with the team BIM coordination.");
    expect(plain).toContain("Undo");
    expect(plain).not.toContain("Use this team");
  });
  it("ignores an unknown team with a note and offers no button", () => {
    const plain = text(render("Nope"));
    expect(plain).toContain("in the link is not one of your teams");
    expect(plain).not.toContain("Use this team");
  });
});
