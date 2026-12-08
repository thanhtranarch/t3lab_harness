/**
 * The phone's Teams list (agent teams, N04c; roadmap/n-agent-teams-plan.md NP.2.10): one row per team chat
 * with its state, lead and how many members work or wait for the user. The list is the shared team
 * store (`core/teamStatus.ts`: `teamChat.status` once, then the `team` push). A phone starts a team
 * chat of a team that exists; it never makes or edits a team (decision QN7: the PC edits).
 */
import type { AgentTeamInfo, DeviceScope, TeamChatStatus, TeamRunState } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useTeamStatus } from "../core/teamStatus";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { leadOf, runStateKey } from "../views/TeamChatParts";
import { RemoteSheet } from "./RemoteParts";

/** How many members work (or are queued) now. */
export const workingCount = (s: Pick<TeamChatStatus, "members">): number => s.members.filter((m) => m.state === "running" || m.state === "queued").length;

/** The state colour class of a team chat (the N02d `tchat-run--*` colours). */
const runClass = (state: TeamRunState) => `tchat-run tchat-run--${state}`;

/** One row: the chat's title, "<team>, lead: <name>", the run state, "<k> working, <n> waiting for you". */
export function TeamRowView({ s, current, onOpen }: { s: TeamChatStatus; current?: string | undefined; onOpen: (conversationId: string) => void }) {
  const t = useT();
  const working = workingCount(s);
  const counts = [working > 0 ? t("tchat.phoneWorking", { count: working }) : "", s.waiting > 0 ? t("tchat.waiting", { count: s.waiting }) : ""].filter(Boolean).join(", ");
  return (
    <li>
      <button type="button" className="remote-row remote-team-row" aria-current={s.conversationId === current ? "true" : undefined} data-state={s.state} onClick={() => onOpen(s.conversationId)}>
        <span className="remote-team-row-top">
          <span className="remote-row-title">{s.title}</span>
          <span className={`t3-status ${runClass(s.state)}`}>{t(runStateKey(s.state))}</span>
        </span>
        <span className="t3-faint remote-row-sub">{t("tchat.phoneRowLead", { team: s.teamName, lead: leadOf(s)?.name ?? s.leadAgentId })}</span>
        {counts && <span className="remote-team-row-counts">{counts}</span>}
      </button>
    </li>
  );
}

/** The list; `canStart` decides which empty text it shows. */
export function RemoteTeamsView({ list, current, canStart, onOpen }: { list: TeamChatStatus[]; current?: string | undefined; canStart: boolean; onOpen: (conversationId: string) => void }) {
  const t = useT();
  if (list.length === 0) return <p className="t3-muted">{canStart ? t("tchat.phoneNoTeamChatsSend") : t("tchat.phoneNoTeamChats")}</p>;
  return (
    <ul className="remote-list" aria-label={t("tchat.phoneTeams")}>
      {list.map((s) => <TeamRowView key={s.conversationId} s={s} current={current} onOpen={onOpen} />)}
    </ul>
  );
}

/** The team chats, live. `projectId`: only the chats of that project. */
export function RemoteTeams({ scopes, current, projectId, onOpen }: { scopes: DeviceScope[]; current?: string | undefined; projectId?: string | undefined; onOpen: (conversationId: string) => void }) {
  const all = useTeamStatus();
  const list = projectId ? all.filter((s) => s.projectId === projectId) : all;
  return <RemoteTeamsView list={list} current={current} canStart={scopes.includes("send")} onOpen={onOpen} />;
}

/** The teams to pick from: one that cannot run shows why and cannot be picked. Nothing here edits a team. */
export function TeamPickerView({ teams, busy, error, onPick }: { teams: AgentTeamInfo[] | undefined; busy?: string | undefined; error?: string | undefined; onPick: (team: AgentTeamInfo) => void }) {
  const t = useT();
  return (
    <div className="remote-team-pick">
      {error && <p className="hint err" role="alert">{error}</p>}
      {!teams ? <p className="t3-muted" role="status">{t("common.loading")}</p> : teams.length === 0 ? <p className="t3-muted">{t("tchat.phoneNoTeams")}</p> : (
        <ul className="remote-list" aria-label={t("tchat.pickTeam")}>
          {teams.map((x) => (
            <li key={x.id}>
              <button type="button" className="remote-row" disabled={!x.usable || !!busy} onClick={() => onPick(x)}>
                <span className="remote-row-title">{busy === x.id ? t("tchat.phoneStarting") : x.name}</span>
                <span className="t3-faint remote-row-sub">
                  {x.usable ? `${t("tchat.teamLeadLine", { name: x.members.find((m) => m.isLead)?.name ?? "" })}, ${t("tchat.teamMembers", { count: x.members.length })}` : t("tchat.teamCannotRun", { problem: x.problem ?? "" })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="t3-faint hint">{t("tchat.phoneTeamsAtPc")}</p>
    </div>
  );
}

/** New → Team chat: pick one of the saved teams; the chat is made in `projectId` with that team's lead answering. */
export function TeamChatPicker({ projectId, onOpen, onClose }: { projectId?: string | undefined; onOpen: (conversationId: string) => void; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const [teams, setTeams] = useState<AgentTeamInfo[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("agentTeams.list", {}).then(setTeams, (e: Error) => (setTeams([]), setError(e.message)));
  }, [core]);
  const start = async (team: AgentTeamInfo) => {
    setBusy(team.id);
    setError(undefined);
    try {
      const c = await core.call("conversation.create", { ...(projectId ? { projectId } : {}), teamId: team.id });
      onClose();
      onOpen(c.id);
    } catch (e) {
      setBusy(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <RemoteSheet title={t("tchat.phoneNewTeamChatTitle")} onClose={onClose}>
      <TeamPickerView teams={teams} busy={busy} error={error} onPick={(x) => void start(x)} />
    </RemoteSheet>
  );
}
