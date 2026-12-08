/**
 * "Plan with a team" on the desktop and the phone (roadmap/n-agent-teams-plan.md NP.2.8, NP.2.10,
 * task N03c): the mode banner, the proposal card (steps, proposed team, Accept, Accept with an
 * existing team, Revise), the progress card (step list, the controls the transition table allows),
 * and the wiring to `planner.*`. ChatView and the phone's team view only mount these. The pure
 * rules (which control is allowed, what a device may accept) are `core/planner.ts`.
 */
import type { AgentTeamInfo, PlanStep, PlanStepState, PlannerAction, PlannerMode, PlannerReason, PlannerSession, PlannerState } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { PHONE_CONTROLS, acceptParams, type AcceptChoice, PLANNER_CONTROLS, canAcceptPlan, controlAllowed, deviceAccept, fetchedIsCurrent, planCardKind, planEnded, sessionOfView, stepsDone, type PlannerView } from "../core/planner";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { Segmented } from "./Segmented";

const STATE_KEY: Record<PlannerState, MessageKey> = {
  drafting: "planner.state_drafting", proposed: "planner.state_proposed", starting: "planner.state_starting", running: "planner.state_running", pausing: "planner.state_pausing",
  paused: "planner.state_paused", failed: "planner.state_failed", done: "planner.state_done", stopped: "planner.state_stopped",
};
const STATE_TONE: Record<PlannerState, "ok" | "warn" | "err" | "run" | "ring"> = {
  drafting: "ring", proposed: "warn", starting: "run", running: "run", pausing: "run", paused: "warn", failed: "err", done: "ok", stopped: "ring",
};
const REASON_KEY: Record<PlannerReason, MessageKey> = {
  user: "planner.reason_user", step_mode: "planner.reason_step_mode", stopped_run: "planner.reason_stopped_run", restart: "planner.reason_restart",
  step_failed: "planner.reason_step_failed", budget: "planner.reason_budget", policy: "planner.reason_policy", team: "planner.reason_team",
};
const STEP_KEY: Record<PlanStepState, MessageKey> = { todo: "planner.step_todo", running: "planner.step_running", done: "planner.step_done", failed: "planner.step_failed", skipped: "planner.step_skipped" };
const STEP_ICON: Record<PlanStepState, string> = { todo: "circle-large-outline", running: "loading codicon-modifier-spin", done: "check", failed: "error", skipped: "debug-step-over" };
const CONTROL_KEY: Record<PlannerAction, MessageKey> = {
  pause: "planner.ctl_pause", resume: "planner.ctl_resume", next: "planner.ctl_next", retry: "planner.ctl_retry", skip: "planner.ctl_skip", stop: "planner.ctl_stop",
};
const CONTROL_ICON: Record<PlannerAction, string> = { pause: "debug-pause", resume: "debug-start", next: "debug-step-over", retry: "debug-restart", skip: "debug-step-over", stop: "debug-stop" };

/** The banner above a planner chat. */
export function PlanBanner() {
  const t = useT();
  return (
    <div className="plan-banner" role="note">
      <i className="codicon codicon-checklist" aria-hidden="true" />
      <div className="plan-banner-text">
        <strong>{t("planner.bannerTitle")}</strong>
        <p className="t3-muted">{t("planner.bannerText")}</p>
      </div>
    </div>
  );
}

/** The steps of a plan. `withState`: the state of each (the progress card); else the numbered proposal. */
export function PlanStepList({ steps, names, withState, compact }: { steps: PlanStep[]; names?: Record<string, string> | undefined; withState?: boolean; /** Titles and errors only (the phone). */ compact?: boolean }) {
  const t = useT();
  return (
    <ol className="plan-steps" aria-label={t("planner.stepsLabel")}>
      {steps.map((s, i) => (
        <li key={s.id} className="plan-step" data-state={withState ? s.state : undefined}>
          {withState
            ? <span className={`plan-step-mark plan-step-mark--${s.state}`} title={t(STEP_KEY[s.state])}><i className={`codicon codicon-${STEP_ICON[s.state]}`} aria-hidden="true" /><span className="sr-only">{t(STEP_KEY[s.state])}</span></span>
            : <span className="plan-step-n t3-data">{i + 1}</span>}
          <span className="plan-step-body">
            <span className="plan-step-title">{s.title}</span>
            {!compact && s.memberAgentId && <span className="plan-step-hint t3-faint">{t("planner.stepHint", { name: names?.[s.memberAgentId] ?? s.memberAgentId })}</span>}
            {withState && !compact && s.summary && <span className="plan-step-sum t3-muted">{s.summary}</span>}
            {withState && s.error && <span className="plan-step-err" role="alert">{s.error.message}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What the proposal's team looks like: a saved team by name, or a new one as its lead and members. */
export function PlanTeamView({ session, names }: { session: PlannerSession; names?: Record<string, string> | undefined }) {
  const t = useT();
  const team = session.team;
  if (!team) return null;
  if (team.kind === "existing") return <div className="plan-team"><p><i className="codicon codicon-organization" aria-hidden="true" /> <b>{t("planner.teamExisting", { name: team.teamName })}</b></p></div>;
  const nm = (id: string) => names?.[id] ?? id;
  return (
    <div className="plan-team">
      <p><i className="codicon codicon-organization" aria-hidden="true" /> <b>{t("planner.teamNew", { name: team.team.name })}</b></p>
      <ul className="plan-members" aria-label={t("planner.teamLabel")}>
        {team.team.members.map((m) => (
          <li key={m.agentId} className="t3-chip t3-chip--plain" data-lead={m.agentId === team.team.leadAgentId || undefined}>
            <b>{nm(m.agentId)}</b> <span className="t3-faint">{m.role}</span>{m.agentId === team.team.leadAgentId && <span className="t3-tag">{t("ateam.leadTag")}</span>}
          </li>
        ))}
      </ul>
      <p className="t3-faint hint">{t("planner.teamNewNote")}</p>
    </div>
  );
}

/** The proposal card on the desktop: Accept (the team as proposed), Accept with an existing team, Revise. */
export function PlanProposalCard({ session, teams, names, busy, error, onAccept, onRevise }: {
  session: PlannerSession;
  /** Saved teams for "Accept with existing team". */
  teams?: AgentTeamInfo[] | undefined;
  names?: Record<string, string> | undefined;
  busy?: boolean | undefined;
  error?: string | undefined;
  onAccept: (c: AcceptChoice) => void;
  onRevise: () => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<PlannerMode>(session.mode);
  const [budget, setBudget] = useState("");
  const usable = (teams ?? []).filter((x) => x.usable);
  const [pick, setPick] = useState("");
  const chosen = pick || usable[0]?.id || "";
  const canAccept = canAcceptPlan(session) && !busy;
  const tokens = Number.parseInt(budget, 10);
  const extra = Number.isFinite(tokens) && tokens > 0 ? { budgetTokens: tokens } : {};
  const proposed = session.team;
  return (
    <section className="plan-card plan-card--proposal t3-card" aria-label={t("planner.proposalTitle")} data-state={session.state}>
      <header className="plan-head">
        <i className="codicon codicon-checklist" aria-hidden="true" />
        <h3 className="plan-title">{session.title ?? t("planner.bannerTitle")}</h3>
        <span className="t3-status t3-status--warn">{t("planner.proposalTitle")}</span>
        <span className="t3-data t3-faint">{t("planner.revision", { n: session.revision })}</span>
      </header>
      {session.summary && <p className="plan-summary t3-muted">{session.summary}</p>}
      <PlanStepList steps={session.steps} names={names} />
      <PlanTeamView session={session} names={names} />
      <div className="plan-options">
        <Segmented label={t("planner.modeLabel")}>
          <button type="button" aria-pressed={mode === "auto"} title={t("planner.modeAutoTitle")} onClick={() => setMode("auto")}>{t("planner.modeAuto")}</button>
          <button type="button" aria-pressed={mode === "step"} title={t("planner.modeStepTitle")} onClick={() => setMode("step")}>{t("planner.modeStep")}</button>
        </Segmented>
        <label className="plan-budget">
          <span className="t3-label">{t("planner.budgetLabel")}</span>
          <input className="t3-input t3-data" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ""))} />
        </label>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="plan-actions">
        <button type="button" className="t3-btn t3-btn--primary" disabled={!canAccept || !proposed}
          onClick={() => proposed && onAccept({ team: proposed.kind === "existing" ? { kind: "existing", teamId: proposed.teamId } : { kind: "new", team: proposed.team }, mode, ...extra })}>
          <i className="codicon codicon-check" aria-hidden="true" /> {busy ? t("planner.accepting") : t("planner.accept")}
        </button>
        <span className="plan-with">
          <select className="t3-select" aria-label={t("planner.acceptWithPick")} value={chosen} disabled={usable.length === 0 || !!busy} onChange={(e) => setPick(e.target.value)}>
            {usable.length === 0 && <option value="">{t("planner.acceptWithNone")}</option>}
            {usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button type="button" className="t3-btn" disabled={!canAccept || !chosen} onClick={() => onAccept({ team: { kind: "existing", teamId: chosen }, mode, ...extra })}>{t("planner.acceptWith")}</button>
        </span>
        <span className="grow" />
        <button type="button" className="t3-btn t3-btn--ghost" title={t("planner.reviseHint")} onClick={onRevise}>
          <i className="codicon codicon-edit" aria-hidden="true" /> {t("planner.revise")}
        </button>
      </div>
    </section>
  );
}

/** The proposal on the phone: steps and team; Accept only for the saved team the proposal names. */
export function PlanProposalPhone({ session, canSend = true, busy, error, onAccept }: { session: PlannerSession; canSend?: boolean; busy?: boolean | undefined; error?: string | undefined; onAccept: (team: { kind: "existing"; teamId: string }) => void }) {
  const t = useT();
  const allowed = deviceAccept(session);
  const canAccept = (x: PlannerSession, send: boolean) => send && canAcceptPlan(x);
  return (
    <section className="plan-card plan-card--proposal plan-card--phone t3-card" aria-label={t("planner.proposalTitle")} data-state={session.state}>
      <header className="plan-head">
        <i className="codicon codicon-checklist" aria-hidden="true" />
        <h3 className="plan-title">{session.title ?? t("planner.bannerTitle")}</h3>
      </header>
      <PlanStepList steps={session.steps} />
      <PlanTeamView session={session} />
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="plan-actions">
        {allowed
          ? <button type="button" className="t3-btn t3-btn--primary" disabled={!canAccept(session, canSend) || !!busy} onClick={() => onAccept(allowed)}>{busy ? t("planner.accepting") : t("planner.accept")}</button>
          : <p className="t3-muted hint">{t("planner.changeTeamAtPc")}</p>}
      </div>
    </section>
  );
}

/** The progress card: the step list with states and the controls. A control the transition table refuses is disabled. */
export function PlanProgressCard({ session, phone, locked, busy, error, onControl, onOpenTeamChat, onPlanAgain }: {
  session: PlannerSession;
  phone?: boolean | undefined;
  /** No control may be used (a device without the send scope). */
  locked?: boolean | undefined;
  busy?: PlannerAction | undefined;
  error?: string | undefined;
  onControl: (a: PlannerAction) => void;
  onOpenTeamChat?: ((conversationId: string) => void) | undefined;
  onPlanAgain?: (() => void) | undefined;
}) {
  const t = useT();
  const total = session.steps.length;
  const done = stepsDone(session);
  const ended = planEnded(session);
  const controls = phone ? PHONE_CONTROLS : PLANNER_CONTROLS;
  const reasonKey = session.reason && (session.state === "paused" || session.state === "failed") ? REASON_KEY[session.reason] : undefined;
  const controlsBlock = !ended && (
        <div className="plan-actions" role="group" aria-label={t("planner.progressTitle")}>
          {controls.map((a) => (
            <button key={a} type="button" className={`t3-btn t3-btn--sm${a === "stop" ? " t3-btn--danger" : ""}`} data-action={a} disabled={!controlAllowed(session, a) || !!busy || !!locked} onClick={() => onControl(a)}>
              <i className={`codicon codicon-${CONTROL_ICON[a]}`} aria-hidden="true" /> {t(CONTROL_KEY[a])}
            </button>
          ))}
        </div>
      );
  return (
    <section className={`plan-card plan-card--progress t3-card${phone ? " plan-card--phone" : ""}`} aria-label={t("planner.progressTitle")} data-state={session.state}>
      <header className="plan-head">
        <i className="codicon codicon-checklist" aria-hidden="true" />
        <h3 className="plan-title">{session.title ?? t("planner.progressTitle")}</h3>
        <span className={`t3-status t3-status--${STATE_TONE[session.state]} plan-state`}>{t(STATE_KEY[session.state])}</span>
      </header>
      <div className="plan-meter" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={t("planner.progressCount", { done, total })}>
        <span className="plan-meter-fill" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
      </div>
      <p className="t3-data t3-muted plan-count">{t("planner.progressCount", { done, total })}</p>
      {reasonKey && <p className="t3-muted hint plan-reason">{t(reasonKey)}</p>}
      {phone && controlsBlock}
      <PlanStepList steps={session.steps} withState compact={!!phone} />
      {!phone && controlsBlock}
      {session.budgetTokens ? <p className="t3-faint hint t3-data">{t("planner.budgetLine", { spent: session.spentTokens, budget: session.budgetTokens })}</p> : null}
      {session.state === "done" && <p className="t3-muted hint">{t("planner.doneNote")}</p>}
      {session.state === "stopped" && <p className="t3-muted hint">{t("planner.stoppedNote")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="plan-actions plan-actions--links">
        {session.teamConversationId && onOpenTeamChat && (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenTeamChat(session.teamConversationId!)}>
            <i className="codicon codicon-organization" aria-hidden="true" /> {t("planner.openTeamChat")}
          </button>
        )}
        {ended && onPlanAgain && (
          <button type="button" className="t3-btn t3-btn--sm" onClick={onPlanAgain}>
            <i className="codicon codicon-refresh" aria-hidden="true" /> {t("planner.planAgain")}
          </button>
        )}
      </div>
    </section>
  );
}

/* ── Wiring ── */

/** The text under a failed call, as the Core said it. */
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * One planner session, live: `planner.get` once, and again whenever the planner events of the chat
 * change (`view.ticks`) or an approvals push names the session. Until the Core answers, and while its
 * answer is older than the events, the session is drawn from the events.
 */
export function usePlannerSession(o: { conversationId: string; sessionId?: string | undefined; view?: PlannerView | undefined; watch?: boolean }): { session: PlannerSession | undefined; refresh: () => void } {
  const core = useCore();
  const [fetched, setFetched] = useState<PlannerSession>();
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  const sid = o.sessionId ?? o.view?.sessionId;
  useEffect(() => {
    let live = true;
    core.call("planner.get", sid ? { sessionId: sid } : { conversationId: o.conversationId }).then((s) => live && setFetched(s), () => live && setFetched(undefined));
    return () => { live = false; };
  }, [core, sid, o.conversationId, o.view?.ticks, n]);
  useEffect(() => {
    if (!o.watch) return;
    let off: (() => void) | undefined;
    let gone = false;
    void core.watchApprovals((e) => {
      if ((e.type === "planner.state" || e.type === "planner.accepted" || e.type === "planner.proposed") && (!sid || (e.payload as { sessionId?: string }).sessionId === sid)) refresh();
    }).then((x) => (gone ? x() : (off = x)), () => {});
    return () => { gone = true; off?.(); };
  }, [core, o.watch, sid, refresh]);
  const fresh = fetchedIsCurrent(fetched, o.view);
  const session = fresh ? fetched : o.view ? sessionOfView(o.view, o.conversationId) : fetched;
  return { session, refresh };
}

/** The `agentTeams.list` of the proposal's agents: names for the hints. */
function useTeamNames(session: PlannerSession | undefined, teams: AgentTeamInfo[] | undefined): Record<string, string> {
  const names: Record<string, string> = {};
  for (const x of teams ?? []) for (const m of x.members) names[m.agentId] = m.name;
  void session;
  return names;
}

/**
 * The cards of a planner chat on the desktop: the proposal while it waits, the progress after Accept.
 * `onRevise` puts the focus in the composer (the user writes what to change); `onPlanAgain` starts a
 * new session in the same chat.
 */
export function PlannerPanel({ conversationId, view, onOpenChat, onRevise, onPlanAgain }: {
  conversationId: string;
  view?: PlannerView | undefined;
  onOpenChat: (conversationId: string) => void;
  onRevise: () => void;
  onPlanAgain: () => void;
}) {
  const core = useCore();
  const { session, refresh } = usePlannerSession({ conversationId, view });
  const [teams, setTeams] = useState<AgentTeamInfo[]>();
  const [busy, setBusy] = useState(false);
  const [ctl, setCtl] = useState<PlannerAction>();
  const [error, setError] = useState<string>();
  const kind = session ? planCardKind(session) : "none";
  const proposed = kind === "proposal";
  useEffect(() => {
    if (proposed) core.call("agentTeams.list", {}).then(setTeams, () => setTeams([]));
  }, [core, proposed]);
  const names = useTeamNames(session, teams);
  if (!session || kind === "none") return null;
  const accept = async (c: AcceptChoice) => {
    setBusy(true);
    setError(undefined);
    try {
      await core.call("planner.accept", acceptParams(session, c));
      refresh();
    } catch (e) {
      setError(errText(e));
      refresh();
    } finally {
      setBusy(false);
    }
  };
  const control = async (a: PlannerAction) => {
    setCtl(a);
    setError(undefined);
    try {
      await core.call("planner.control", { sessionId: session.id, action: a });
      refresh();
    } catch (e) {
      setError(errText(e));
      refresh();
    } finally {
      setCtl(undefined);
    }
  };
  return kind === "proposal"
    ? <PlanProposalCard session={session} teams={teams} names={names} busy={busy} error={error} onAccept={(c) => void accept(c)} onRevise={onRevise} />
    : <PlanProgressCard session={session} busy={ctl} error={error} onControl={(a) => void control(a)} onOpenTeamChat={onOpenChat} onPlanAgain={onPlanAgain} />;
}

/** The planner session whose accepted plan runs in this team chat: the lock of the composer follows its state. */
export function usePlanLock(conversationId: string | undefined, sessionId: string | undefined): PlannerSession | undefined {
  const { session } = usePlannerSession({ conversationId: conversationId ?? "", sessionId, watch: !!sessionId });
  return sessionId ? session : undefined;
}

/**
 * The same cards on the phone and the tablet (NP.2.10): in a team chat's view, or the planner chat. It
 * finds the session whose team chat or planner chat this is; a device accepts only the saved team the
 * proposal names.
 */
export function PhonePlan({ conversationId, canSend, onOpenChat }: { conversationId: string; canSend: boolean; onOpenChat?: ((conversationId: string) => void) | undefined }) {
  const core = useCore();
  const [session, setSession] = useState<PlannerSession>();
  const [busy, setBusy] = useState(false);
  const [ctl, setCtl] = useState<PlannerAction>();
  const [error, setError] = useState<string>();
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    let live = true;
    core.call("planner.list", {}).then((all) => {
      if (!live) return;
      const mine = all.filter((s) => s.conversationId === conversationId || s.teamConversationId === conversationId);
      // The newest session of this chat that is still going; else the newest.
      setSession(mine.find((s) => s.state !== "done" && s.state !== "stopped") ?? mine[0]);
    }, () => live && setSession(undefined));
    return () => { live = false; };
  }, [core, conversationId, n]);
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    void core.watchApprovals((e) => {
      if (e.type === "planner.state" || e.type === "planner.accepted" || e.type === "planner.proposed") refresh();
    }).then((x) => (gone ? x() : (off = x)), () => {});
    return () => { gone = true; off?.(); };
  }, [core, refresh]);
  // Steps change without a state change: look again while the plan runs.
  useEffect(() => {
    if (!session || !(session.state === "running" || session.state === "pausing" || session.state === "starting")) return;
    timer.current = setTimeout(refresh, 4000);
    return () => clearTimeout(timer.current);
  }, [session, refresh]);
  if (!session || planCardKind(session) === "none") return null;
  const guard = async (fn: () => Promise<unknown>, set: () => void, unset: () => void) => {
    set();
    setError(undefined);
    try { await fn(); } catch (e) { setError(errText(e)); } finally { unset(); refresh(); }
  };
  if (session.state === "proposed") {
    return <PlanProposalPhone session={session} canSend={canSend} busy={busy} error={error} onAccept={(team) => void guard(() => core.call("planner.accept", acceptParams(session, { team })), () => setBusy(true), () => setBusy(false))} />;
  }
  return (
    <PlanProgressCard session={session} phone locked={!canSend} busy={ctl} error={error} onOpenTeamChat={onOpenChat}
      onControl={(a) => {
        void guard(() => core.call("planner.control", { sessionId: session.id, action: a }), () => setCtl(a), () => setCtl(undefined));
      }} />
  );
}
