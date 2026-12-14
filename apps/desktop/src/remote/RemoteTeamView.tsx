/**
 * The phone's team view (agent teams, N04c; roadmap/n-agent-teams-plan.md NP.1.4, NP.2.10, decision QN15: no grid).
 * Header (team, state, Stop, "Lead"), a member switcher (the lead first, a status chip per member), and
 * ONE pane: the selected member's chat, shown by `RemoteChat`. A member's pane also shows the approval
 * cards that member asks (by `via.conversationId`). A phone with `send` may stop the run and change the
 * lead (a lead that works is refused: "Stop and change lead" is offered); it never makes or edits a team.
 */
import type { BusEvent, DeviceScope, PermissionDecision, PermissionRequestedPayload, QuestionAskedPayload, TeamChatStatus, TeamMemberStatus } from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import { leadIsBusy, useTeamChatStatus } from "../core/teamStatus";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { PermissionCard } from "../views/PermissionCard";
import { QuestionCard } from "../views/HubParts";
import { ChangeLeadDialog, changeLead, leadOf, memberStateKey, runStateKey, stopAndChangeLead } from "../views/TeamChatParts";
import { PhonePlan } from "../views/PlannerParts";
import { RemoteChat } from "./RemoteChat";
import { RemoteSheet } from "./RemoteParts";
import { T3Icon } from "../views/T3Icon";

/** The chat a member's pane shows: the team chat for the lead, the member's own chat once it exists. */
export const paneChatOf = (status: Pick<TeamChatStatus, "conversationId">, m: Pick<TeamMemberStatus, "isLead" | "conversationId">): string | undefined => (m.isLead ? status.conversationId : m.conversationId);

/** The member the pane shows: the picked one while it is still in the team, else the lead. */
export function selectedMember(status: TeamChatStatus, agentId: string | undefined): TeamMemberStatus | undefined {
  return status.members.find((m) => m.agentId === agentId) ?? leadOf(status) ?? status.members[0];
}

/** A run that can be stopped: it is working or waits for the user, and the status names its run. */
export const canStopTeam = (s: Pick<TeamChatStatus, "state" | "runId">): boolean => leadIsBusy(s) && !!s.runId;

/** Team name, its state, how many wait for the user; Stop and "Lead" for a device with `send`. */
export function TeamHeaderView({ status, canSend, stopping, error, onStop, onLead }: {
  status: TeamChatStatus;
  canSend: boolean;
  stopping?: boolean | undefined;
  error?: string | undefined;
  onStop: () => void;
  onLead: () => void;
}) {
  const t = useT();
  const lead = leadOf(status);
  return (
    <header className="remote-team-head" data-state={status.state}>
      <div className="remote-team-title">
        <T3Icon name="team" className="tchat-icon" />
        <span className="remote-team-name" title={t("tchat.teamName", { name: status.teamName })}>{status.teamName}</span>
        <span className={`t3-status tchat-run tchat-run--${status.state}`}>{t(runStateKey(status.state))}</span>
        {status.waiting > 0 && <span className="t3-tag tchat-waiting" style={{ ["--c" as string]: "var(--t3-warn)" }}>{t("tchat.waiting", { count: status.waiting })}</span>}
      </div>
      {canSend && (
        <div className="remote-team-actions">
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-haspopup="dialog" title={t("tchat.leadButtonTitle")} onClick={onLead}>
            {t("tchat.leadButton", { name: lead?.name ?? status.leadAgentId })} <i className="codicon codicon-chevron-down" aria-hidden="true" />
          </button>
          {canStopTeam(status) && (
            <button type="button" className="t3-btn t3-btn--sm" disabled={stopping} title={t("tchat.phoneStopTitle")} onClick={onStop}>
              <i className="codicon codicon-debug-stop" aria-hidden="true" /> {t("common.stop")}
            </button>
          )}
        </div>
      )}
      {error && <p className="hint err remote-team-error" role="alert">{error}</p>}
    </header>
  );
}

/** One chip per member, the lead first; a tap shows that member's chat. */
export function TeamSwitcherView({ status, selected, onSelect }: { status: TeamChatStatus; selected: string | undefined; onSelect: (agentId: string) => void }) {
  const t = useT();
  return (
    <div className="remote-team-switch" role="tablist" aria-label={t("tchat.phoneSwitcher")}>
      {status.members.map((m) => (
        <button key={m.agentId} type="button" role="tab" aria-selected={m.agentId === selected} data-state={m.state}
          className={`t3-chip tchat-chip tchat-chip--${m.state}${m.isLead ? " tchat-chip--lead" : ""} remote-team-tab`}
          title={m.detail ?? (m.conversationId || m.isLead ? undefined : t("tchat.chipNoChat", { name: m.name }))} onClick={() => onSelect(m.agentId)}>
          <span className="tchat-chip-name">{m.name}</span>
          <span className="tchat-chip-state">{t(memberStateKey(m.state))}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The approval cards a member asks, shown in its pane: the request is published in the team chat with
 * `via.conversationId` naming the member's chat. The first answer wins; the card leaves everywhere.
 */
export function PaneApprovalsView({ waiting, questions, canApprove, where, onDecide, onAnswer }: {
  /** "<role> in <team>". */
  where: string;
  waiting: BusEvent<PermissionRequestedPayload>[];
  questions: BusEvent<QuestionAskedPayload>[];
  canApprove: boolean;
  onDecide: (requestId: string, d: PermissionDecision, reason?: string) => void;
  onAnswer: (questionId: string, answer: string) => void;
}) {
  const t = useT();
  if (waiting.length + questions.length === 0) return null;
  const noApprove = <p className="t3-muted hint">{t("phone.noApprove")}</p>;
  return (
    <div className="remote-pane-approvals">
      {questions.map((e) => (
        <div key={e.payload.questionId} className="turn">
          {canApprove ? <QuestionCard question={{ questionId: e.payload.questionId, question: e.payload.question, options: e.payload.options ?? [], agentLabel: e.payload.agentLabel, ...(e.payload.via ? { via: e.payload.via.label } : {}), status: "open" }} onAnswer={(a) => onAnswer(e.payload.questionId, a)} /> : noApprove}
        </div>
      ))}
      {waiting.map((e) => (
        <div key={e.payload.requestId} className="turn">
          {canApprove ? <PermissionCard tool={e.payload} inProject={false} where={where} onDecide={(d, reason) => onDecide(e.payload.requestId, d, reason)} /> : noApprove}
        </div>
      ))}
    </div>
  );
}

/** The requests and questions a chat's members ask, by the chat they were asked in (`via.conversationId`). */
export const askedIn = <E extends { payload: { via?: { conversationId: string } | undefined } }>(list: E[], conversationId: string | undefined): E[] =>
  conversationId ? list.filter((e) => e.payload.via?.conversationId === conversationId) : [];

export interface RemoteTeamViewProps {
  conversationId: string;
  scopes: DeviceScope[];
  /** Open requests and questions of every chat (kept by the app for the Approvals tab). */
  waiting?: BusEvent<PermissionRequestedPayload>[];
  questions?: BusEvent<QuestionAskedPayload>[];
  onResolved?: (id: string) => void;
  /**
   * Slot for the plan proposal and progress cards (planner, N03). Rendered between the switcher and the
   * pane; nothing fills it in N04c.
   */
  planSlot?: ReactNode;
}

/** The team view of one team chat. */
export function RemoteTeamView({ conversationId, scopes, waiting = [], questions = [], onResolved, planSlot }: RemoteTeamViewProps) {
  const t = useT();
  const core = useCore();
  const status = useTeamChatStatus(conversationId);
  const [picked, setPicked] = useState<string>();
  const [sheet, setSheet] = useState(false);
  const [leadTo, setLeadTo] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const canSend = scopes.includes("send");
  const canApprove = scopes.includes("approve");

  if (!status) return <main className="remote-page"><p className="t3-muted" role="status">{t("tchat.barLoading")}</p></main>;
  const shown = selectedMember(status, picked);
  const paneChat = shown ? paneChatOf(status, shown) : undefined;
  const target = leadTo ? status.members.find((m) => m.agentId === leadTo) : undefined;
  const broken = status.state === "broken";
  const gone = status.teamGone ?? status.members.length === 0;

  const stop = () => {
    if (!status.runId) return;
    setStopping(true);
    setError(undefined);
    core.call("run.cancel", { runId: status.runId }).then(() => {}, (e: Error) => setError(e.message)).finally(() => setStopping(false));
  };
  const closeSheet = () => (setSheet(false), setLeadTo(undefined));
  const decide = (requestId: string, decision: PermissionDecision, reason?: string) => {
    core.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).then(() => onResolved?.(requestId), (e: Error) => setError(e.message));
  };
  const answer = (questionId: string, text: string) => {
    core.call("question.respond", { questionId, answer: text }).then(() => onResolved?.(questionId), (e: Error) => setError(e.message));
  };
  const whereLabel = shown ? t("tchat.memberChat", { role: shown.role, team: status.teamName }) : status.teamName;
  const memberWaiting = shown && !shown.isLead ? askedIn(waiting, paneChat) : [];
  const memberQuestions = shown && !shown.isLead ? askedIn(questions, paneChat) : [];

  return (
    <div className="remote-team">
      <TeamHeaderView status={status} canSend={canSend} stopping={stopping} error={error} onStop={stop} onLead={() => setSheet(true)} />
      {broken && (
        <div className="tchat-banner remote-team-broken" role="alert">
          <i className="codicon codicon-warning" aria-hidden="true" />
          <div className="tchat-banner-text">
            <strong>{t("tchat.brokenTitle")}</strong>
            <p className="t3-muted">{gone ? t("tchat.brokenGone") : status.problem ?? ""}</p>
            <p className="t3-faint">{t("tchat.phoneBrokenAtPc")}</p>
          </div>
        </div>
      )}
      <TeamSwitcherView status={status} selected={shown?.agentId} onSelect={setPicked} />
      {/* N03 (planner) puts the plan proposal and progress cards here. */}
      {planSlot && <div className="remote-team-plan" data-slot="plan">{planSlot}</div>}
      <div className="remote-team-pane" role="tabpanel" aria-label={shown?.name ?? ""}>
        {paneChat ? (
          <RemoteChat key={paneChat} conversationId={paneChat} scopes={scopes} inTeam
            approvalSlot={memberWaiting.length + memberQuestions.length > 0 ? <PaneApprovalsView waiting={memberWaiting} questions={memberQuestions} canApprove={canApprove} where={whereLabel} onDecide={decide} onAnswer={answer} /> : undefined} />
        ) : (
          <main className="remote-page">
            <p className="t3-muted">{t("tchat.phoneNoWork", { name: shown?.name ?? "" })}</p>
            {memberWaiting.length + memberQuestions.length > 0 && <PaneApprovalsView waiting={memberWaiting} questions={memberQuestions} canApprove={canApprove} where={whereLabel} onDecide={decide} onAnswer={answer} />}
          </main>
        )}
      </div>
      {sheet && canSend && (
        <RemoteSheet title={t("tchat.leadDialog")} onClose={closeSheet}>
          {target ? (
            <ChangeLeadDialog team={status} to={target} busy={leadIsBusy(status)}
              onChange={async (note) => { await changeLead(core, { conversationId, agentId: target.agentId, note }); closeSheet(); }}
              onStopAndChange={async (note) => { await stopAndChangeLead(core, { conversationId, agentId: target.agentId, note, runId: status.runId, notStopped: t("tchat.leadNotStopped") }); closeSheet(); }}
              onCancel={() => setLeadTo(undefined)} />
          ) : (
            <LeadPickView status={status} onPick={(m) => setLeadTo(m.agentId)} />
          )}
        </RemoteSheet>
      )}
    </div>
  );
}

/** The members a lead can be picked from: the current lead is marked, a member that is offline or missing cannot be picked. */
export function LeadPickView({ status, onPick }: { status: TeamChatStatus; onPick: (m: TeamMemberStatus) => void }) {
  const t = useT();
  return (
    <ul className="remote-list" aria-label={t("tchat.leadMenuTitle")}>
      {status.members.map((m) => {
        const current = m.agentId === status.leadAgentId;
        const off = m.state === "offline" || m.state === "missing";
        return (
          <li key={m.agentId}>
            <button type="button" className="remote-row" aria-current={current ? "true" : undefined} disabled={current || off} onClick={() => onPick(m)}
              title={off ? t("tchat.leadUnavailable", { name: m.name, state: t(memberStateKey(m.state)) }) : undefined}>
              <span className="remote-row-title">{m.name}</span>
              <span className="t3-faint remote-row-sub">{current ? t("tchat.leadCurrent") : off ? t(memberStateKey(m.state)) : m.role}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * What the Chats tab opens: the team view for a team chat, the plain chat for any other. A chat is a
 * team chat once its status is in the team store (`teamChat.status`).
 */
export function RemoteOpenChat({ conversationId, scopes, waiting, questions, onResolved, initialDraft }: RemoteTeamViewProps & { initialDraft?: string | undefined }) {
  const status = useTeamChatStatus(conversationId);
  const canSend = scopes.includes("send");
  // The plan cards (N03c): the progress of a plan in its team chat, or the proposal and progress in the planner chat.
  return status
    ? <RemoteTeamView conversationId={conversationId} scopes={scopes} planSlot={<PhonePlan conversationId={conversationId} canSend={canSend} />} {...(waiting ? { waiting } : {})} {...(questions ? { questions } : {})} {...(onResolved ? { onResolved } : {})} />
    : <RemoteChat key={conversationId} initialDraft={initialDraft} conversationId={conversationId} scopes={scopes} approvalSlot={<PhonePlan conversationId={conversationId} canSend={canSend} />} />;
}
