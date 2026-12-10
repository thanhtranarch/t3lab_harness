/**
 * Team chat on the desktop (agent teams, N02d; roadmap/n-agent-teams-plan.md NP.1.4, NP.2.2 to NP.2.5):
 * the team bar with one chip per member, the "Lead" menu, the change-lead dialog (with "Stop and
 * change lead"), the broken-team banner, the header of a member's chat, the note rows for the
 * team events, and the team pickers (New chat, /team). ChatView only mounts these.
 */
import type { AgentTeamInfo, Conversation, ConversationTeam, TeamChatStatus, TeamMemberState, TeamMemberStatus, TeamRunState } from "@t3lab/protocol";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CoreClient } from "../core/client";
import { fmtTokens } from "../core/context";
import type { TeamNote } from "../core/thread";
import { leadIsBusy, memberOf, useTeamChatStatus } from "../core/teamStatus";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { subagentAvatar } from "./subagentAvatar";
import { useIsoLayoutEffect } from "./ListDetail";

type Caller = Pick<CoreClient, "call">;

/* ── Actions (the Core's error text is shown as it came) ── */

/** teamChat.setLead; resolves with the changed chat. */
export async function changeLead(core: Caller, o: { conversationId: string; agentId: string; note?: string }): Promise<Conversation> {
  const r = await core.call("teamChat.setLead", { conversationId: o.conversationId, agentId: o.agentId, ...(o.note?.trim() ? { note: o.note.trim() } : {}) });
  return r.conversation;
}

/**
 * "Stop and change lead" (NP.2.4): run.cancel, wait for the run's end (the chat's status is no longer
 * running or waiting), then teamChat.setLead again. Gives up after `tries` asks, with a text to show.
 */
export async function stopAndChangeLead(
  core: Caller,
  o: { conversationId: string; agentId: string; note?: string; runId?: string | undefined; tries?: number; pause?: (ms: number) => Promise<void>; notStopped: string },
): Promise<Conversation> {
  const pause = o.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (o.runId) await core.call("run.cancel", { runId: o.runId });
  for (let i = 0; i < (o.tries ?? 40); i++) {
    const [s] = await core.call("teamChat.status", { conversationId: o.conversationId });
    if (!s || !leadIsBusy(s)) return changeLead(core, o);
    await pause(250);
  }
  throw new Error(o.notStopped);
}

/* ── Labels ── */

const MEMBER_STATE: Record<TeamMemberState, MessageKey> = {
  idle: "tchat.stateIdle",
  queued: "tchat.stateQueued",
  running: "tchat.stateRunning",
  waiting_approval: "tchat.stateApproval",
  waiting_question: "tchat.stateQuestion",
  offline: "tchat.stateOffline",
  missing: "tchat.stateMissing",
};
const RUN_STATE: Record<TeamRunState, MessageKey> = {
  idle: "tchat.runIdle",
  running: "tchat.runRunning",
  waiting_user: "tchat.runWaiting",
  failed: "tchat.runFailed",
  stopped: "tchat.runStopped",
  broken: "tchat.runBroken",
};
export const memberStateKey = (s: TeamMemberState): MessageKey => MEMBER_STATE[s];
export const runStateKey = (s: TeamRunState): MessageKey => RUN_STATE[s];
/** A member that cannot be given work or made the lead now. */
export const memberGone = (m: Pick<TeamMemberStatus, "state">): boolean => m.state === "offline" || m.state === "missing";
/** The team's lead row of a status. */
export const leadOf = (s: TeamChatStatus): TeamMemberStatus | undefined => s.members.find((m) => m.agentId === s.leadAgentId) ?? s.members.find((m) => m.isLead);

/** Close on Escape and on a press outside the element. */
function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open, onClose]);
  return ref;
}

/* ── The bar ── */

/** One chip per member: a status dot, name, role, state and the tool in use (or the last one). */
export function MemberChip({ m, onOpen }: { m: TeamMemberStatus; onOpen: (conversationId: string) => void }) {
  const t = useT();
  const meta = m.tool ? t("tchat.chipNow", { tool: m.tool.name }) : m.state === "idle" && m.lastTool ? t("tchat.chipLast", { tool: m.lastTool.name }) : "";
  const body = (
    <>
      <span className="tchat-chip-name">{m.name}</span>
      <span className="t3-faint tchat-chip-role">{m.role}</span>
      <span className="tchat-chip-state">{t(MEMBER_STATE[m.state])}</span>
      {meta && <span className="t3-data t3-faint tchat-chip-tool">{meta}</span>}
    </>
  );
  const cls = `t3-chip tchat-chip tchat-chip--${m.state}${m.isLead ? " tchat-chip--lead" : ""}`;
  const detail = m.detail ? ` ${m.detail}` : "";
  if (m.isLead) return <li><span className={cls} title={t("tchat.chipLead", { name: m.name }) + detail} aria-current="true">{body}</span></li>;
  if (!m.conversationId) return <li><span className={cls} title={t("tchat.chipNoChat", { name: m.name }) + detail}>{body}</span></li>;
  return <li><button type="button" className={`${cls} tchat-chip-btn`} title={t("tchat.chipOpen", { name: m.name }) + detail} onClick={() => onOpen(m.conversationId!)}>{body}</button></li>;
}

/** The members a lead can be picked from: the current lead is marked, a member that is offline or missing is disabled. */
export function LeadMenuList({ status, onPick }: { status: TeamChatStatus; onPick: (m: TeamMemberStatus) => void }) {
  const t = useT();
  return (
    <div className="crumb-pop tchat-pop" role="menu" aria-label={t("tchat.leadMenuTitle")}>
      {status.members.map((m) => {
        const current = m.agentId === status.leadAgentId;
        const off = memberGone(m);
        return (
          <button key={m.agentId} type="button" role="menuitemradio" aria-checked={current} className="crumb-item" disabled={current || off}
            title={off ? t("tchat.leadUnavailable", { name: m.name, state: t(MEMBER_STATE[m.state]) }) : undefined} onClick={() => onPick(m)}>
            <i className={`codicon ${current ? "codicon-check" : "codicon-blank"}`} aria-hidden="true" />
            <span className="crumb-item-name">{m.name}</span>
            <span className="t3-faint tchat-pop-role">{current ? t("tchat.leadCurrent") : off ? t(MEMBER_STATE[m.state]) : m.role}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The change-lead dialog: an optional note; while the lead works, "Stop and change lead" in place of "Make lead". */
export function ChangeLeadDialog({ team, to, busy, onChange, onStopAndChange, onCancel }: {
  team: TeamChatStatus;
  to: TeamMemberStatus;
  /** The lead is running or waiting for the user (from the status). */
  busy: boolean;
  onChange: (note: string) => Promise<void>;
  onStopAndChange: (note: string) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const from = leadOf(team);
  const [note, setNote] = useState("");
  const [working, setWorking] = useState<"change" | "stop">();
  const [error, setError] = useState<string>();
  const run = (kind: "change" | "stop") => {
    setWorking(kind);
    setError(undefined);
    (kind === "stop" ? onStopAndChange : onChange)(note).catch((e: Error) => setError(e.message)).finally(() => setWorking(undefined));
  };
  return (
    <section className="t3-card remember hub-dialog tchat-dialog" role="dialog" aria-label={t("tchat.leadDialog")} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <span className="t3-label">{t("tchat.leadDialogTitle", { name: to.name })}</span>
      <p className="t3-faint hint">{t("tchat.leadDialogBody", { name: to.name, old: from?.name ?? "" })}</p>
      <label className="t3-field">
        <span className="t3-label">{t("tchat.leadNote", { name: to.name })}</span>
        <textarea className="t3-textarea" rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("tchat.leadNotePh")} />
      </label>
      {busy && <p className="hint warn" role="status">{t("tchat.leadBusy", { name: from?.name ?? "" })}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {busy
          ? <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!!working} onClick={() => run("stop")}>{working === "stop" ? t("tchat.leadStopping") : t("tchat.leadStopAndChange")}</button>
          : <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!!working} onClick={() => run("change")}>{working === "change" ? t("tchat.leadChanging") : t("tchat.leadConfirm")}</button>}
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** A team that cannot run: its lead is missing, unavailable or managed (change the lead, open Connections), or the team is gone (pick another, take the chat out). */
export function TeamBrokenBanner({ status, onChangeLead, onOpenConnections, onPickOther, onTakeOut }: {
  status: TeamChatStatus;
  onChangeLead: () => void;
  onOpenConnections: () => void;
  onPickOther: () => void;
  onTakeOut: () => void;
}) {
  const t = useT();
  const gone = status.teamGone ?? status.members.length === 0;
  return (
    <div className="tchat-banner" role="alert">
      <i className="codicon codicon-warning" aria-hidden="true" />
      <div className="tchat-banner-text">
        <strong>{t("tchat.brokenTitle")}</strong>
        <p className="t3-muted">{gone ? t("tchat.brokenGone") : status.problem ?? ""}</p>
        <div className="perm-actions">
          {gone ? (
            <>
              <button type="button" className="t3-btn t3-btn--sm" onClick={onPickOther}>{t("tchat.brokenPickOther")}</button>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onTakeOut}>{t("tchat.brokenTakeOut")}</button>
            </>
          ) : (
            <>
              <button type="button" className="t3-btn t3-btn--sm" onClick={onChangeLead}>{t("tchat.brokenChangeLead")}</button>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onOpenConnections}>{t("tchat.brokenConnections")}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The saved teams to pick from; one that cannot run shows why and cannot be picked. */
export function TeamPickList({ teams, onPick, empty }: { teams: AgentTeamInfo[] | undefined; onPick: (team: AgentTeamInfo) => void; empty?: ReactNode }) {
  const t = useT();
  if (!teams) return <p className="t3-muted hint" role="status">{t("common.loading")}</p>;
  if (!teams.length) return <p className="t3-muted hint">{empty ?? t("tchat.noTeams")}</p>;
  return (
    <ul className="tchat-pick" role="list">
      {teams.map((x) => (
        <li key={x.id}>
          <button type="button" className="crumb-item tchat-pick-item" disabled={!x.usable} onClick={() => onPick(x)}>
            <i className="codicon codicon-organization" aria-hidden="true" />
            <span className="crumb-item-name">{x.name}</span>
            <span className="t3-faint tchat-pick-meta">{x.usable ? `${t("tchat.teamLeadLine", { name: x.members.find((m) => m.isLead)?.name ?? "" })} · ${t("tchat.teamMembers", { count: x.members.length })}` : t("tchat.teamCannotRun", { problem: x.problem ?? "" })}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** An inline card with the team list (`/team`, "Pick another team"). */
export function TeamPickDialog({ teams, title, onPick, onCancel }: { teams: AgentTeamInfo[] | undefined; title?: string; onPick: (team: AgentTeamInfo) => void; onCancel: () => void }) {
  const t = useT();
  return (
    <section className="t3-card hub-dialog tchat-dialog" role="dialog" aria-label={t("tchat.pickTeam")} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <div className="tchat-dialog-head">
        <span className="t3-label">{title ?? t("tchat.pickTeam")}</span>
        <span className="grow" />
        <button type="button" className="t3-icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={onCancel}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <TeamPickList teams={teams} onPick={onPick} />
    </section>
  );
}

/** The team bar: name and run state, "Lead: <name> ▾", a chip per member, the waiting count, the broken-team banner and the dialogs. */
export function TeamBar({ status, teams, onOpenChat, onSetLead, onStopAndSetLead, onTakeOut, onPickOther, onOpenMap, onOpenConnections, initial }: {
  status: TeamChatStatus;
  /** The saved teams, for "Pick another team". */
  teams?: AgentTeamInfo[] | undefined;
  onOpenChat: (conversationId: string) => void;
  onSetLead: (agentId: string, note: string) => Promise<void>;
  onStopAndSetLead: (agentId: string, note: string, runId: string | undefined) => Promise<void>;
  onTakeOut: () => Promise<void>;
  onPickOther: (teamId: string) => Promise<void>;
  onOpenMap?: () => void;
  onOpenConnections?: () => void;
  /** For tests: the menu or dialog open at first. */
  initial?: { menu?: "lead" | "bar"; leadTo?: string; picking?: boolean };
}) {
  const t = useT();
  const lead = leadOf(status);
  const [menu, setMenu] = useState<"lead" | "bar" | undefined>(initial?.menu);
  const [leadTo, setLeadTo] = useState<string | undefined>(initial?.leadTo);
  const [picking, setPicking] = useState(!!initial?.picking);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const close = () => setMenu(undefined);
  const ref = useDismiss(!!menu, close);
  const target = leadTo ? status.members.find((m) => m.agentId === leadTo) : undefined;
  const broken = status.state === "broken";
  const act = (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    f().catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };

  return (
    <section className="tchat-bar" aria-label={t("tchat.bar")} data-state={status.state}>
      <div className="tchat-row">
        <i className="codicon codicon-organization tchat-icon" aria-hidden="true" />
        <span className="tchat-name" title={t("tchat.teamName", { name: status.teamName })}>{status.teamName}</span>
        <span className={`t3-status tchat-run tchat-run--${status.state}`}>{t(RUN_STATE[status.state])}</span>
        <div className="crumb-menu" ref={ref}>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost tchat-lead-btn" aria-haspopup="menu" aria-expanded={menu === "lead"} title={t("tchat.leadButtonTitle")}
            onClick={() => setMenu((m) => (m === "lead" ? undefined : "lead"))}>
            {t("tchat.leadButton", { name: lead?.name ?? status.leadAgentId })}
            <i className="codicon codicon-chevron-down" aria-hidden="true" />
          </button>
          {menu === "lead" && <LeadMenuList status={status} onPick={(m) => { close(); setLeadTo(m.agentId); }} />}
        </div>
        <span className="grow" />
        {status.waiting > 0 && <span className="t3-tag tchat-waiting" style={{ ["--c" as string]: "var(--t3-warn)" }}>{t("tchat.waiting", { count: status.waiting })}</span>}
        {(onOpenMap || !broken) && (
          <div className="crumb-menu">
            <button type="button" className="t3-icon-btn" aria-haspopup="menu" aria-expanded={menu === "bar"} title={t("tchat.barMenu")} aria-label={t("tchat.barMenu")} onClick={() => setMenu((m) => (m === "bar" ? undefined : "bar"))}>
              <i className="codicon codicon-kebab-vertical" aria-hidden="true" />
            </button>
            {menu === "bar" && (
              <div className="crumb-pop tchat-pop tchat-pop--right" role="menu" aria-label={t("tchat.barMenu")}>
                {onOpenMap && <button type="button" role="menuitem" className="crumb-item" onClick={() => { close(); onOpenMap(); }}><i className="codicon codicon-type-hierarchy" aria-hidden="true" /><span className="crumb-item-name">{t("tchat.openMap")}</span></button>}
                <button type="button" role="menuitem" className="crumb-item" disabled={busy} onClick={() => { close(); act(onTakeOut); }}><i className="codicon codicon-debug-disconnect" aria-hidden="true" /><span className="crumb-item-name">{t("tchat.takeOut")}</span></button>
              </div>
            )}
          </div>
        )}
      </div>
      {status.members.length > 0 && (
        <ul className="tchat-chips" aria-label={t("tchat.membersLabel")}>
          {status.members.map((m) => <MemberChip key={m.agentId} m={m} onOpen={onOpenChat} />)}
        </ul>
      )}
      {broken && <TeamBrokenBanner status={status} onChangeLead={() => setMenu("lead")} onOpenConnections={() => onOpenConnections?.()} onPickOther={() => setPicking(true)} onTakeOut={() => act(onTakeOut)} />}
      {error && <p className="hint err" role="alert">{error}</p>}
      {target && (
        <ChangeLeadDialog team={status} to={target} busy={leadIsBusy(status)}
          onChange={async (note) => { await onSetLead(target.agentId, note); setLeadTo(undefined); }}
          onStopAndChange={async (note) => { await onStopAndSetLead(target.agentId, note, status.runId); setLeadTo(undefined); }}
          onCancel={() => setLeadTo(undefined)} />
      )}
      {picking && <TeamPickDialog teams={teams?.filter((x) => x.id !== status.teamId)} title={t("tchat.brokenPickOther")} onPick={(x) => { setPicking(false); act(() => onPickOther(x.id)); }} onCancel={() => setPicking(false)} />}
    </section>
  );
}

/** The bar of a chat wired to the Core: setLead, detach, attach, and the links to the map and Connections. */
export function TeamChatBar({ conversationId, onOpenChat, onConversation }: { conversationId: string; onOpenChat: (id: string) => void; onConversation: (c: Conversation) => void }) {
  const core = useCore();
  const t = useT();
  const app = useAppState();
  const status = useTeamChatStatus(conversationId);
  const [teams, setTeams] = useState<AgentTeamInfo[]>();
  useEffect(() => {
    if (status?.state !== "broken") return;
    core.call("agentTeams.list", {}).then(setTeams, () => setTeams([]));
  }, [core, status?.state]);
  if (!status) return <section className="tchat-bar" aria-label={t("tchat.bar")}><div className="tchat-row"><i className="codicon codicon-organization tchat-icon" aria-hidden="true" /><span className="t3-muted">{t("tchat.barLoading")}</span></div></section>;
  return (
    <TeamBar status={status} teams={teams} onOpenChat={onOpenChat}
      onSetLead={async (agentId, note) => onConversation(await changeLead(core, { conversationId, agentId, note }))}
      onStopAndSetLead={async (agentId, note, runId) => onConversation(await stopAndChangeLead(core, { conversationId, agentId, note, runId, notStopped: t("tchat.leadNotStopped") }))}
      onTakeOut={async () => onConversation(await core.call("teamChat.detach", { conversationId }))}
      onPickOther={async (teamId) => {
        await core.call("teamChat.detach", { conversationId });
        onConversation(await core.call("teamChat.attach", { conversationId, teamId }));
      }}
      onOpenMap={() => app.setView("agents")} onOpenConnections={() => app.setView("connections")} />
  );
}

/* ── Member chat header ── */

/** "<role> in <team>" with a way back to the team chat (the header of a member's durable chat). */
export function MemberChatHeaderView({ team, status, onBack }: { team: Extract<ConversationTeam, { role: "member" }>; status: TeamChatStatus | undefined; onBack: () => void }) {
  const t = useT();
  const m = memberOf(status, team.memberAgentId);
  const av = subagentAvatar({ label: m?.name ?? team.memberAgentId });
  return (
    <div className="parent-link tchat-member-head" role="note">
      <span className="tchat-avatar" style={{ ["--c" as string]: av.colour }} aria-hidden="true">{av.letter}</span>
      <span>{m && status ? t.rich("tchat.memberChat", { role: <b>{m.role}</b>, team: <b>{status.teamName}</b> }) : t("tchat.memberChatPlain", { team: status?.teamName ?? team.teamId })}</span>
      {m && <span className={`t3-chip tchat-chip tchat-chip--${m.state}`}><span className="tchat-chip-state">{t(MEMBER_STATE[m.state])}</span></span>}
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onBack}>{t("tchat.memberBack")}</button>
    </div>
  );
}

export function MemberChatHeader({ team, onOpenChat }: { team: Extract<ConversationTeam, { role: "member" }>; onOpenChat: (id: string) => void }) {
  const status = useTeamChatStatus(team.parentConversationId);
  return <MemberChatHeaderView team={team} status={status} onBack={() => onOpenChat(team.parentConversationId)} />;
}

/* ── Note rows (team.attached, team.detached, team.lead_changed) ── */

export function TeamNoteRow({ n }: { n: TeamNote }) {
  const t = useT();
  if (n.kind === "attached") {
    const lead = n.p.members.find((m) => m.agentId === n.p.leadAgentId)?.name ?? n.p.leadAgentId;
    return (
      <div className="turn compact-note handoff-note tchat-note" role="note">
        <p className="t3-muted"><i className="codicon codicon-organization" aria-hidden="true" /> {t(n.p.by === "planner" ? "tchat.noteAttachedByPlanner" : "tchat.noteAttached", { team: n.p.teamName, lead })}</p>
        {n.p.members.length > 0 && <p className="t3-faint hint">{t("tchat.noteMembers", { list: n.p.members.map((m) => `${m.name} (${m.role})`).join(", ") })}</p>}
      </div>
    );
  }
  if (n.kind === "detached") {
    return <div className="turn compact-note handoff-note tchat-note" role="note"><p className="t3-muted"><i className="codicon codicon-debug-disconnect" aria-hidden="true" /> {t("tchat.noteDetached", { team: n.p.teamName })}</p></div>;
  }
  const p = n.p;
  return (
    <div className="turn compact-note handoff-note tchat-note" role="note">
      <p className="t3-muted">
        <i className="codicon codicon-arrow-swap" aria-hidden="true" /> {t.rich("tchat.noteLeadChanged", { from: <b>{p.fromLabel}</b>, to: <b>{p.toLabel}</b> })}
        {p.note && <span> {t("tchat.noteWith", { note: p.note })}</span>}
      </p>
      <details>
        <summary className="t3-faint">{t("tchat.noteShowGot", { name: p.toLabel, tokens: fmtTokens(p.tokens) })}</summary>
        <pre className="compact-summary">{p.summary}</pre>
      </details>
    </div>
  );
}

/* ── Composer pieces ── */

/** In a team chat the agent picker is replaced by this label: the lead answers. */
export function ComposerLead({ status }: { status: Pick<TeamChatStatus, "members" | "leadAgentId"> }) {
  const t = useT();
  const name = status.members.find((m) => m.agentId === status.leadAgentId)?.name ?? status.leadAgentId;
  return <span className="t3-chip t3-chip--plain tchat-composer-lead" title={t("tchat.composerLeadTitle")}><i className="codicon codicon-organization" aria-hidden="true" /> {t("tchat.composerLead", { name })}</span>;
}

/** The team a new chat will start with (from "Use this team" of a prompt link), with a way to drop it. */
export function PendingTeamChip({ name, onRemove }: { name: string; onRemove: () => void }) {
  const t = useT();
  return (
    <span className="t3-chip t3-chip--plain tchat-pending">
      <i className="codicon codicon-organization" aria-hidden="true" /> {t("tchat.pendingTeam", { team: name })}
      <button type="button" className="att-chip-x" title={t("tchat.pendingTeamRemove", { team: name })} aria-label={t("tchat.pendingTeamRemove", { team: name })} onClick={onRemove}><i className="codicon codicon-close" aria-hidden="true" /></button>
    </span>
  );
}

/** "New chat ▾": a plain chat, or a team chat of a team picked from the list. */
export function NewChatMenu({ onNew, onNewTeam, onNewPlan, managed, label, initialOpen }: { onNew: () => void; onNewTeam: (teamId: string) => void; /** "Plan with a team" (N03c). */ onNewPlan?: () => void; managed?: boolean; label: string; initialOpen?: boolean; }) {
  const t = useT();
  const core = useCore();
  const [open, setOpen] = useState(!!initialOpen);
  const [teams, setTeams] = useState<AgentTeamInfo[]>();
  const ref = useDismiss(open, () => setOpen(false));
  /* The chat list is narrow and clips what overflows it, so the menu is placed on the window, under the buttons. */
  // It ends at the buttons' right edge when it fits to their left, else it moves right as far as needed.
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>();
  useIsoLayoutEffect(() => {
    if (!open) return setPos(undefined);
    const r = ref.current?.getBoundingClientRect();
    const w = pop.current?.offsetWidth;
    if (!r || !w) return;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    setPos({ top: r.bottom + 6, left });
  }, [open, ref]);
  useEffect(() => {
    if (!open) return;
    const onResize = () => setOpen(false);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);
  useEffect(() => {
    if (open && !managed) core.call("agentTeams.list", {}).then(setTeams, () => setTeams([]));
  }, [core, open, managed]);
  return (
    <div className="crumb-menu tchat-split" ref={ref}>
      <button type="button" className="t3-icon-btn" title={label} aria-label={label} onClick={onNew}><i className="codicon codicon-add" aria-hidden="true" /></button>
      <button type="button" className="t3-icon-btn tchat-split-more" aria-haspopup="menu" aria-expanded={open} title={t("tchat.newChatMenu")} aria-label={t("tchat.newChatMenu")} onClick={() => setOpen((o) => !o)}><i className="codicon codicon-chevron-down" aria-hidden="true" /></button>
      {open && (
        <div ref={pop} className="crumb-pop tchat-pop tchat-pop--fixed" role="menu" aria-label={t("tchat.newChatMenu")} style={pos ?? { visibility: "hidden" }}>
          <button type="button" role="menuitem" className="crumb-item" onClick={() => { setOpen(false); onNew(); }}><i className="codicon codicon-comment" aria-hidden="true" /><span className="crumb-item-name">{t("tchat.newPlainChat")}</span></button>
          {onNewPlan && (
            <button type="button" role="menuitem" className="crumb-item" disabled={managed} title={managed ? t("ateam.managed") : t("planner.newPlanTitle")} onClick={() => { setOpen(false); onNewPlan(); }}>
              <i className="codicon codicon-checklist" aria-hidden="true" /><span className="crumb-item-name">{t("planner.newPlan")}</span>
            </button>
          )}
          <div className="crumb-pop-sep" role="separator" />
          <div className="fmenu-head" title={t("tchat.newTeamChatTitle")}>{t("tchat.newTeamChat")}</div>
          {managed ? <p className="t3-muted hint tchat-pop-note">{t("ateam.managed")}</p> : <TeamPickList teams={teams} onPick={(x) => { setOpen(false); onNewTeam(x.id); }} />}
        </div>
      )}
    </div>
  );
}
