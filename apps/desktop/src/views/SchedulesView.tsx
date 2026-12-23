import {
  NATIVE_AGENT_ID,
  SCHEDULE_HOSTS,
  SCHEDULE_LIMITS,
  policyAllowsSchedules,
  policyAllowsTeamsAutoPost,
  type AgentDescriptor,
  type CheckDef,
  type ModelInfo,
  type ProviderAccount,
  type Question,
  type QuestionRespondResult,
  type Schedule,
  type ScheduleInput,
  type ScheduleRun,
  isLocalWhere,
} from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { loadScheduleModel, saveScheduleModel } from "../core/chatPrefs";
import { takePendingSchedule } from "../core/navLink";
import { usePolicy } from "../core/policy";
import { fmtDuration } from "../core/runView";
import { useCore } from "../core/useCore";
import { useViewActive } from "../core/viewActive";
import { useT } from "../i18n";
import { hostNames } from "./hostNames";
import { Segmented } from "./Segmented";
import { ViewBody, ViewHeader, ViewShell, ViewTabs } from "./ViewShell";
import {
  LIVE_DEBOUNCE_MS,
  MUTE_DAYS,
  RUN_STATE,
  SAFETY_REFRESH_MS,
  closedLine,
  copyOf,
  dayName,
  draftOf,
  emptyDraft,
  groupQuestions,
  inputOf,
  liveEffect,
  runResult,
  scheduleAgents,
  selectionFor,
  shortTime,
  titleOf,
  whenLine,
  type QuestionGroup,
  type ScheduleDraft,
  type SelectionCall,
} from "./schedulesModel";
import { T3Icon } from "./T3Icon";
import { Info } from "./Sections";
import { ChooseProject, Missing } from "./Fixes";

/**
 * Scheduled checks (roadmap/j-scheduled-checks.md, J07): the "Needs you" list of questions that
 * scheduled runs filed, and the editor of the current project's schedules with Run now and the
 * recent runs. The pure parts (…View) take everything as props so every state can be rendered in a
 * test; SchedulesView holds the state and talks to the Core.
 */

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- Editor

export interface ScheduleEditorProps {
  draft: ScheduleDraft;
  /** The project's checks; undefined while loading. */
  checks?: CheckDef[];
  /** agents.list as it came; the editor lists only those a schedule may name. */
  agents: AgentDescriptor[];
  accounts: ProviderAccount[];
  /** The chosen account's models from the provider; undefined while loading, null when it could not be reached. */
  models?: ModelInfo[] | null;
  invalid?: keyof ScheduleDraft;
  error?: string;
  busy?: boolean;
  /** The IT policy turns posts without a click off: the Teams switch is disabled. */
  teamsAutoOff?: boolean;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  onSave: () => void;
  onCancel?: () => void;
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`sched-field${wide ? " sched-field--wide" : ""}`}>
      <span className="t3-label">{label}</span>
      {children}
    </label>
  );
}

export function ScheduleEditorView(p: ScheduleEditorProps) {
  const t = useT();
  const d = p.draft;
  const allowed = scheduleAgents(p.agents);
  const agent = p.agents.find((a) => a.id === d.agentId);
  const agentListed = allowed.some((a) => a.id === d.agentId);
  const choosesModel = agent?.caps.choosesModel ?? d.agentId === NATIVE_AGENT_ID;
  const bad = (f: keyof ScheduleDraft) => p.invalid === f || undefined;
  const set = p.onChange;
  const toggleDay = (n: number) => set({ days: d.days.includes(n) ? d.days.filter((x) => x !== n) : [...d.days, n].sort((a, b) => a - b) });
  const toggleCheck = (id: string) => set({ checkIds: d.checkIds.includes(id) ? d.checkIds.filter((x) => x !== id) : [...d.checkIds, id] });
  const knownModel = p.models?.some((m) => m.id === d.model);
  return (
    <form className="sched-form" aria-label={d.id ? t("sched.editTitle") : t("sched.newTitle")} onSubmit={(e) => (e.preventDefault(), p.onSave())}>
      <section className="sched-group" aria-labelledby="sched-g-when">
        <h3 className="t3-label sched-group-head" id="sched-g-when">{t("sched.gWhen")}</h3>
        <div className="sched-row">
          <Field label={t("sched.title")} wide>
            <input className="t3-input" value={titleOf(d, p.checks)} maxLength={200} placeholder={t("sched.titlePh")} aria-invalid={bad("title")} onChange={(e) => set({ title: e.target.value, titleAuto: false })} />
          </Field>
        </div>
        <Segmented label={t("sched.gWhen")}>
          <button type="button" aria-pressed={d.whenKind === "daily"} onClick={() => set({ whenKind: "daily" })}>{t("sched.daily")}</button>
          <button type="button" aria-pressed={d.whenKind === "every"} onClick={() => set({ whenKind: "every" })}>{t("sched.every")}</button>
        </Segmented>
        {d.whenKind === "daily" ? (
          <div className="sched-row">
            <Field label={t("sched.time")}>
              <input className="t3-input t3-data sched-time" type="time" value={d.time} aria-invalid={bad("time")} onChange={(e) => set({ time: e.target.value })} />
            </Field>
            <div className="sched-field" role="group" aria-label={t("sched.days")} aria-invalid={bad("days")}>
              <span className="t3-label">{t("sched.days")}</span>
              <span className="sched-days">
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <button key={n} type="button" className="sched-day" aria-pressed={d.days.includes(n)} onClick={() => toggleDay(n)}>{dayName(n)}</button>
                ))}
              </span>
            </div>
          </div>
        ) : (
          <div className="sched-row">
            <Field label={t("sched.hours")}>
              <input className="t3-input t3-data sched-num" type="number" min={1} max={24} value={d.hours} aria-invalid={bad("hours")} onChange={(e) => set({ hours: e.target.value })} />
            </Field>
            <p className="t3-muted hint sched-inline-hint">{t("sched.hoursHint")}</p>
          </div>
        )}
        <Field label={t("sched.catchUp")}>
          <select className="t3-input" value={d.catchUp} onChange={(e) => set({ catchUp: e.target.value as ScheduleDraft["catchUp"] })}>
            <option value="once">{t("sched.catchUpOnce")}</option>
            <option value="skip">{t("sched.catchUpSkip")}</option>
          </select>
        </Field>
        <label className="sched-check" title={p.teamsAutoOff ? t("sched.teamsPostPolicyOff") : t("sched.teamsPostHint")}>
          <input type="checkbox" checked={d.teamsPost && !p.teamsAutoOff} disabled={p.teamsAutoOff} onChange={(e) => set({ teamsPost: e.target.checked })} />
          <span>{t("sched.teamsPost")}</span>
        </label>
      </section>

      <section className="sched-group" aria-labelledby="sched-g-what">
        <h3 className="t3-label sched-group-head" id="sched-g-what">{t("sched.gTarget")}</h3>
        <div className="sched-row">
          <Field label={t("sched.target")}>
            <select className="t3-input" value={d.targetKind === "folder" ? "folder" : d.host} onChange={(e) => (e.target.value === "folder" ? set({ targetKind: "folder" }) : set({ targetKind: "model", host: e.target.value as ScheduleDraft["host"] }))}>
              <option value="folder">{t("sched.targetFolder")}</option>
              {SCHEDULE_HOSTS.map((h) => <option key={h} value={h}>{t("sched.targetModel", { app: hostNames(h).app })}</option>)}
            </select>
          </Field>
          {d.targetKind === "model" && (
            <Field label={t("sched.document")} wide>
              <input className="t3-input" value={d.document} maxLength={500} placeholder={t("sched.documentPh")} onChange={(e) => set({ document: e.target.value })} />
            </Field>
          )}
        </div>
        <p className="t3-muted hint">{d.targetKind === "folder" ? t("sched.folderHint") : t("sched.modelHint", { app: hostNames(d.host).app })}</p>
        <Field label={t("sched.checks")}>
          <select className="t3-input" value={d.checksMode} aria-invalid={bad("checksMode")} onChange={(e) => set({ checksMode: e.target.value as ScheduleDraft["checksMode"] })}>
            <option value="all">{t("sched.checksAll")}</option>
            <option value="some">{t("sched.checksSome")}</option>
            <option value="none">{t("sched.checksNone")}</option>
          </select>
        </Field>
        {d.checksMode === "some" && (
          <div className="sched-checks" role="group" aria-label={t("sched.checks")} aria-invalid={bad("checkIds")}>
            {p.checks === undefined && <span className="t3-muted hint">{t("common.loading")}</span>}
            {p.checks?.length === 0 && <Missing text={t("sched.noChecks")}><ChooseProject label={t("fix.openProject")} /></Missing>}
            {p.checks?.map((c) => (
              <label key={c.id} className="batch-check">
                <input type="checkbox" checked={d.checkIds.includes(c.id)} onChange={() => toggleCheck(c.id)} /> {c.name}
                {!c.enabled && <span className="t3-faint"> {t("sched.checkOff")}</span>}
              </label>
            ))}
          </div>
        )}
      </section>

      <section className="sched-group" aria-labelledby="sched-g-agent">
        <div className="sched-group-head sched-switch-row">
          <h3 className="t3-label" id="sched-g-agent">{t("sched.gAgent")}</h3>
          <button type="button" className="t3-switch" role="switch" aria-checked={d.agentOn} aria-label={t("sched.agentStep")} onClick={() => set({ agentOn: !d.agentOn })} />
        </div>
        <Info text={t("sched.agentHint")} />
        {d.agentOn && (
          <>
            <div className="sched-row">
              <Field label={t("common.agent")}>
                <select className="t3-input" value={d.agentId} aria-invalid={bad("agentId")} onChange={(e) => set({ agentId: e.target.value, accountId: "", model: "" })}>
                  {!agentListed && d.agentId && <option value={d.agentId}>{t("sched.agentNotAllowed", { name: agent?.name ?? d.agentId })}</option>}
                  {allowed.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              {choosesModel && (
                <>
                  <Field label={t("common.provider")}>
                    <select className="t3-input" value={d.accountId} aria-invalid={bad("model")} onChange={(e) => set({ accountId: e.target.value, model: "" })}>
                      <option value="">{t("sched.pickProvider")}</option>
                      {p.accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  </Field>
                  <Field label={t("common.model")}>
                    <select className="t3-input" value={d.model} disabled={!d.accountId} aria-invalid={bad("model")} onChange={(e) => set({ model: e.target.value })}>
                      <option value="">{!d.accountId ? t("sched.pickProviderFirst") : p.models === undefined ? t("chat.loadingModels") : p.models === null ? t("chat.notReachable") : t("sched.pickModel")}</option>
                      {d.model && p.models !== undefined && !knownModel && <option value={d.model}>{t("sched.modelNotListed", { model: d.model })}</option>}
                      {p.models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                    </select>
                  </Field>
                </>
              )}
            </div>
            {!agentListed && d.agentId && <p className="hint warn" role="note">{t("sched.agentRefused")}</p>}
            <Info text={t("sched.agentRule")} />
            <Field label={t("sched.prompt")} wide>
              <textarea className="t3-input sched-prompt" rows={3} value={d.prompt} maxLength={20_000} placeholder={t("sched.promptPh")} aria-invalid={bad("prompt")} onChange={(e) => set({ prompt: e.target.value })} />
            </Field>
            <p className="t3-faint hint">{t("sched.readOnlyNote")}</p>
          </>
        )}
      </section>

      <section className="sched-group" aria-labelledby="sched-g-limits">
        <h3 className="t3-label sched-group-head" id="sched-g-limits">{t("sched.gLimits")}</h3>
        <div className="sched-row">
          <Field label={t("sched.maxTokens")}>
            <input className="t3-input t3-data sched-num" type="number" min={1} value={d.maxTokens} aria-invalid={bad("maxTokens")} onChange={(e) => set({ maxTokens: e.target.value })} />
          </Field>
          <Field label={t("sched.maxMinutes")}>
            <input className="t3-input t3-data sched-num" type="number" min={1} max={1440} value={d.maxMinutes} aria-invalid={bad("maxMinutes")} onChange={(e) => set({ maxMinutes: e.target.value })} />
          </Field>
          <Field label={t("sched.maxCost")}>
            <input className="t3-input t3-data sched-num" type="number" min={0} step="0.01" value={d.maxCost} placeholder={t("sched.maxCostPh")} aria-invalid={bad("maxCost")} onChange={(e) => set({ maxCost: e.target.value })} />
          </Field>
          <Field label={t("sched.maxQuestions")}>
            <input className="t3-input t3-data sched-num" type="number" min={1} max={SCHEDULE_LIMITS.questionsPerRun} value={d.maxQuestionsPerRun} aria-invalid={bad("maxQuestionsPerRun")} onChange={(e) => set({ maxQuestionsPerRun: e.target.value })} />
          </Field>
        </div>
      </section>

      <p className="hint sched-runs-only" role="note">
        <i className="codicon codicon-info" aria-hidden="true" /> {t("sched.onlyWhileRuns")}
      </p>
      {p.error && <p className="hint err" role="alert">{p.error}</p>}
      <div className="perm-actions">
        <button type="submit" className="t3-btn t3-btn--primary" disabled={p.busy}>{d.id ? t("sched.saveChanges") : t("sched.create")}</button>
        {p.onCancel && <button type="button" className="t3-btn" onClick={p.onCancel}>{t("common.cancel")}</button>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- Runs

export function ScheduleRunsView({ runs, now }: { runs?: ScheduleRun[]; now?: Date }) {
  const t = useT();
  if (runs === undefined) return <p className="t3-muted hint">{t("common.loading")}</p>;
  if (!runs.length) return <p className="t3-muted hint">{t("sched.noRuns")}</p>;
  return (
    <table className="t3-table sched-runs" aria-label={t("sched.recentRuns")}>
      <thead>
        <tr><th>{t("sched.colDue")}</th><th>{t("common.status")}</th><th>{t("sched.colResult")}</th><th className="n">{t("sched.colTime")}</th></tr>
      </thead>
      <tbody>
        {runs.map((r) => {
          const [cls, key] = RUN_STATE[r.state];
          const ms = r.usage?.ms ?? (r.startedAt && r.endedAt ? Date.parse(r.endedAt) - Date.parse(r.startedAt) : undefined);
          return (
            <tr key={r.id}>
              <td className="t3-data">{shortTime(r.dueAt, now)}</td>
              <td><span className={`t3-status ${cls}`}>{t(key)}</span></td>
              <td className="sched-run-result">{runResult(r)}</td>
              <td className="n t3-data">{ms !== undefined && ms >= 0 ? fmtDuration(ms) : ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- Needs you

/** What a question card shows below its choices after an action. */
export interface QuestionUi {
  note?: string;
  busy?: boolean;
  error?: string;
  /** The follow-up run an answer started (or why it could not). */
  followUp?: QuestionRespondResult["followUp"];
  muteDays?: number;
}

export interface QuestionCardProps {
  q: Question;
  ui?: QuestionUi;
  now?: Date;
  /** Answering, mute and dismiss are off (a device without the approve scope, or a closed question). */
  readOnly?: boolean;
  /** Ids of the tools the Core lists (tools.list): "Select in <host>" shows only for a host whose select tool is there. Unknown: shown. */
  tools?: ReadonlySet<string>;
  on?: {
    note?: (text: string) => void;
    answer?: (choiceId: string) => void;
    mute?: (days: number) => void;
    muteDays?: (days: number) => void;
    dismiss?: () => void;
    openChat?: (conversationId: string, runId?: string) => void;
    select?: (sel: SelectionCall) => void;
  };
}

export function QuestionCard({ q, ui = {}, now, readOnly, tools, on = {} }: QuestionCardProps) {
  const t = useT();
  const open = q.state === "open";
  const sel = selectionFor(q, tools);
  const days = ui.muteDays ?? 7;
  return (
    <article className={`t3-card sched-q${open ? "" : " sched-q--closed"}`} aria-label={q.text.split("\n")[0]}>
      <p className="sched-q-text">{q.text}</p>
      <div className="sched-q-meta t3-faint">
        <span>{t("sched.askedAt", { time: shortTime(q.createdAt, now) })}</span>
        {q.seen > 1 && <span>{t("sched.seenN", { count: q.seen })}</span>}
        {q.objects?.ids.length ? <span>{t("sched.nObjects", { count: q.objects.ids.length, app: hostNames(q.objects.host as never)?.app ?? q.objects.host })}{q.objects.document ? ` ${t("sched.inDoc", { doc: q.objects.document })}` : ""}</span> : null}
        {open && <span>{t("sched.expiresAt", { time: shortTime(q.expiresAt, now) })}</span>}
      </div>
      {open ? (
        <>
          <div className="sched-q-choices" role="group" aria-label={t("sched.choices")}>
            {q.choices.map((c) => (
              <button key={c.id} type="button" className="t3-btn t3-btn--sm" disabled={readOnly || ui.busy} title={c.followUp ? t("sched.choiceStartsChat") : c.mute ? t("sched.choiceMutes", { count: c.mute.days }) : t("sched.choiceRecords")} onClick={() => on.answer?.(c.id)}>
                {c.followUp && <T3Icon name="chat" />} {c.label}
              </button>
            ))}
          </div>
          <label className="sched-q-note">
            <span className="sr-only">{t("sched.note")}</span>
            <input className="t3-input" value={ui.note ?? ""} maxLength={4000} placeholder={t("sched.notePh")} disabled={readOnly || ui.busy} onChange={(e) => on.note?.(e.target.value)} />
          </label>
          <div className="sched-q-tools">
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => on.openChat?.(q.source.conversationId, q.source.runId)}>
              <T3Icon name="chat" /> {t("sched.openChat")}
            </button>
            {sel && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={ui.busy} onClick={() => on.select?.(sel)}>
                <i className="codicon codicon-target" aria-hidden="true" /> {t("sched.selectIn", { app: sel.app })}
              </button>
            )}
            <span className="grow" />
            <span className="sched-mute">
              <select className="t3-input sched-mute-days" aria-label={t("sched.muteFor")} value={days} disabled={readOnly || ui.busy} onChange={(e) => on.muteDays?.(Number(e.target.value))}>
                {MUTE_DAYS.map((n) => <option key={n} value={n}>{t("sched.nDays", { count: n })}</option>)}
              </select>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={readOnly || ui.busy} onClick={() => on.mute?.(days)}>{t("sched.mute")}</button>
            </span>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={readOnly || ui.busy} onClick={() => on.dismiss?.()}>{t("sched.dismiss")}</button>
          </div>
        </>
      ) : (
        <p className={`sched-q-closed t3-status ${q.state === "answered" ? "t3-status--ok" : "t3-status--ring"}`}>{closedLine(q, now)}</p>
      )}
      {!open && q.answer?.note && <p className="t3-muted hint">{t("sched.noteWas", { note: q.answer.note })}</p>}
      {ui.followUp && (
        <p className={`hint${ui.followUp.error ? " err" : ""}`} role="status">
          {ui.followUp.error ? t("sched.followUpFailed", { error: ui.followUp.error }) : t("sched.followUpStarted")}{" "}
          {!ui.followUp.error && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => on.openChat?.(ui.followUp!.conversationId, ui.followUp!.runId)}>{t("sched.openChat")}</button>}
        </p>
      )}
      {ui.error && <p className="hint err" role="alert">{ui.error}</p>}
    </article>
  );
}

export interface NeedsYouProps {
  groups: QuestionGroup[];
  /** "open" shows open questions; "closed" answered, expired, muted and dismissed ones. */
  show: "open" | "closed";
  counts: { open: number; closed: number };
  ui?: Record<string, QuestionUi>;
  /** Project names by id, for groups of another project than the current. */
  projects?: Record<string, string>;
  currentProjectId?: string;
  now?: Date;
  /** Tool ids from tools.list (see QuestionCardProps.tools). */
  tools?: ReadonlySet<string>;
  loading?: boolean;
  onShow: (s: "open" | "closed") => void;
  card?: (q: Question) => QuestionCardProps["on"];
  /** Notes of the view (policy, errors), first in the body. */
  notice?: ReactNode;
}

export function NeedsYouView(p: NeedsYouProps) {
  const t = useT();
  return (
    <>
      <ViewHeader
        title={t("sched.needsYou")}
        lead={t("sched.needsLead")}
      />
      <ViewTabs>
        <Segmented label={t("sched.needsYou")}>
          <button type="button" aria-pressed={p.show === "open"} onClick={() => p.onShow("open")}>{t("sched.showOpen")} <span className="t3-data">{p.counts.open}</span></button>
          <button type="button" aria-pressed={p.show === "closed"} onClick={() => p.onShow("closed")}>{t("sched.showClosed")} <span className="t3-data">{p.counts.closed}</span></button>
        </Segmented>
      </ViewTabs>
      <ViewBody className="sched-needs">
      {p.notice}
      {p.loading && <p className="t3-muted hint">{t("common.loading")}</p>}
      {!p.loading && p.groups.length === 0 && <p className="t3-muted">{p.show === "open" ? t("sched.noOpen") : t("sched.noClosed")}</p>}
      {p.groups.map((g) => (
        <section key={g.scheduleId} className="sched-q-group" aria-label={g.title}>
          <h2 className="t3-label sched-q-group-head">
            {g.title}
            {g.projectId && g.projectId !== p.currentProjectId && p.projects?.[g.projectId] ? <span className="t3-faint sched-q-project"> {t("sched.inProject", { name: p.projects[g.projectId]! })}</span> : null}
          </h2>
          {g.questions.map((q) => <QuestionCard key={q.id} q={q} ui={p.ui?.[q.id]} now={p.now} {...(p.tools ? { tools: p.tools } : {})} on={p.card?.(q)} />)}
        </section>
      ))}
      </ViewBody>
    </>
  );
}

// ---------------------------------------------------------------- Side list

export interface ScheduleListProps {
  schedules: Schedule[];
  selected: string;
  openCount: number;
  onSelect: (id: string) => void;
}

export function ScheduleList({ schedules, selected, openCount, onSelect }: ScheduleListProps) {
  const t = useT();
  return (
    <>
      <div className="side-head">
        <span className="t3-label">{t("sched.side")}</span>
        <button className="t3-icon-btn" title={t("sched.newTitle")} aria-label={t("sched.newTitle")} aria-pressed={selected === "new"} onClick={() => onSelect("new")}>
          <i className="codicon codicon-add" aria-hidden="true" />
        </button>
      </div>
      <div className="side-body">
        <button className="item sched-item" aria-current={selected === "needs"} onClick={() => onSelect("needs")}>
          <span className="item-title sched-item-title">
            <span>{t("sched.needsYou")}</span>
            {openCount > 0 && <b className="sched-count t3-data" aria-label={t("sched.nOpen", { count: openCount })}>{openCount}</b>}
          </span>
        </button>
        <span className="t3-label side-section">{t("sched.thisProject")}</span>
        {schedules.length === 0 && <div className="side-empty"><Missing text={t("sched.none")}><button type="button" className="t3-btn t3-btn--sm" onClick={() => onSelect("new")}>{t("sched.newTitle")}</button></Missing></div>}
        {schedules.map((s) => (
          <button key={s.id} className="item sched-item" aria-current={s.id === selected} onClick={() => onSelect(s.id)}>
            <span className="item-title">{s.title}</span>
            <span className="batch-item-sub">
              <span className={`t3-status ${s.enabled ? "t3-status--ok" : "t3-status--ring"}`}>{s.enabled ? t("common.on") : t("common.off")}</span>
              <span className="t3-faint">{whenLine(s.when)}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Container

/** The fields `schedules.set` takes, from a stored schedule (to switch it on or off). */
const inputFromSchedule = (s: Schedule, patch: Partial<ScheduleInput> = {}): ScheduleInput => {
  const { createdBy: _c, createdAt: _a, updatedAt: _u, conversationId: _v, ...rest } = s;
  return { ...rest, ...patch };
};

export function SchedulesView() {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const policy = usePolicy();
  const active = useViewActive();
  const projectId = app.projectId;
  const policyOff = policy ? !policyAllowsSchedules(policy.policy) : false;

  const [all, setAll] = useState<Schedule[]>();
  const [questions, setQuestions] = useState<Question[]>();
  const [selected, setSelected] = useState<string>("needs");
  const [show, setShow] = useState<"open" | "closed">("open");
  const [qui, setQui] = useState<Record<string, QuestionUi>>({});
  const [error, setError] = useState<string>();
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [checks, setChecks] = useState<CheckDef[]>();
  const [draft, setDraft] = useState<ScheduleDraft>(emptyDraft);
  const [models, setModels] = useState<ModelInfo[] | null>();
  const [form, setForm] = useState<{ invalid?: keyof ScheduleDraft; error?: string; busy?: boolean; saved?: boolean }>({});
  const [runs, setRuns] = useState<ScheduleRun[]>();
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [toolIds, setToolIds] = useState<ReadonlySet<string>>();

  const loadLists = useCallback(async () => {
    try {
      const [s, q] = await Promise.all([core.call("schedules.list", {}), core.call("questions.list", {})]);
      setAll(s);
      setQuestions(q);
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
      setAll((x) => x ?? []);
      setQuestions((x) => x ?? []);
    }
  }, [core]);

  // Core events keep the view current (schedule runs, questions asked, answered, muted, dismissed,
  // expired). The refs let the one subscription read the latest state. A slow refresh stays as a
  // safety net for events that could be missed (a dropped connection, the view in the background).
  const known = useRef<ReadonlySet<string>>(new Set());
  const currentId = useRef<string>();
  const loadRunsRef = useRef<(id: string) => Promise<void>>(async () => {});

  useEffect(() => {
    if (!active) return;
    void loadLists();
    const timer = setInterval(() => void loadLists(), SAFETY_REFRESH_MS);
    let wantLists = false;
    const wantRuns = new Set<string>();
    let flush: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      flush ??= setTimeout(() => {
        flush = undefined;
        if (wantLists) void loadLists();
        wantLists = false;
        for (const id of wantRuns) if (id === currentId.current) void loadRunsRef.current(id);
        wantRuns.clear();
      }, LIVE_DEBOUNCE_MS);
    };
    let off: (() => void) | undefined;
    let gone = false;
    void core
      .watchApprovals((e) => {
        const fx = liveEffect(e, known.current);
        if (!fx.lists && !fx.runs) return;
        wantLists ||= fx.lists;
        if (fx.runs) wantRuns.add(fx.runs);
        schedule();
      })
      .then((o) => (gone ? o() : (off = o)))
      .catch(() => {});
    // After a dropped connection events may have been lost: look again once it is back.
    const offState = core.onState((st) => {
      if (st === "open") {
        void loadLists();
        if (currentId.current) void loadRunsRef.current(currentId.current);
      }
    });
    return () => {
      gone = true;
      off?.();
      offState();
      clearInterval(timer);
      if (flush) clearTimeout(flush);
    };
  }, [active, core, loadLists]);

  // The tools the Core lists decide which hosts get "Select in <host>".
  useEffect(() => {
    let live = true;
    void core.call("tools.list", {}).then((ts) => live && setToolIds(new Set(ts.map((x) => x.id))), () => {});
    return () => { live = false; };
  }, [core]);

  useEffect(() => {
    let live = true;
    void core.call("agents.list", {}).then((a) => live && setAgents(a), () => {});
    void core.call("providers.list", {}).then((a) => live && setAccounts(a), () => {});
    return () => { live = false; };
  }, [core]);

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    setChecks(undefined);
    void core.call("checks.get", { projectId }).then((c) => live && setChecks(c.checks), () => live && setChecks([]));
    return () => { live = false; };
  }, [core, projectId]);

  // Models come from the provider at run time; nothing is asked until an account is picked.
  useEffect(() => {
    if (!draft.accountId) return setModels(undefined);
    let live = true;
    setModels(undefined);
    void core.call("provider.models", { accountId: draft.accountId }).then((m) => live && setModels(m), () => live && setModels(null));
    return () => { live = false; };
  }, [core, draft.accountId]);

  // The agent step starts with the account and model picked last on this PC (the step itself stays
  // off until the user turns it on). Never a cloud account in a "local only" project, and never a
  // model the provider no longer lists. `filled` is what was put in from memory, so another project
  // gets its own answer.
  const filled = useRef<{ accountId: string; model: string }>();
  const stepAgent = agents.find((a) => a.id === draft.agentId);
  const stepChooses = stepAgent?.caps.choosesModel ?? draft.agentId === NATIVE_AGENT_ID;
  useEffect(() => {
    const was = filled.current;
    filled.current = undefined;
    const fromMemory = (d: ScheduleDraft) => !!was && d.accountId === was.accountId && d.model === was.model;
    if (was) setDraft((d) => (fromMemory(d) ? { ...d, accountId: "", model: "" } : d));
    const last = loadScheduleModel();
    const account = last && accounts.find((a) => a.id === last.accountId);
    if (!projectId || !draft.agentOn || !stepChooses || (draft.accountId && !fromMemory(draft)) || !last || !account) return;
    let live = true;
    const cloud = account.kind !== "mock" && !isLocalWhere(account.where);
    void (async () => {
      // When the Core cannot say, the project counts as "local only".
      if (cloud && (await core.call("fallback.get", {}).then((f) => (f.localOnly ?? []).includes(projectId), () => true))) return;
      const listed = await core.call("provider.models", { accountId: last.accountId }).then((m) => m.some((x) => x.id === last.model), () => false);
      if (!live || !listed) return;
      filled.current = last;
      setDraft((d) => (d.agentOn && !d.accountId ? { ...d, ...last } : d));
    })();
    return () => { live = false; };
    // Only when the step is turned on, or the project or agent changes: not when the user clears the fields.
  }, [core, projectId, draft.agentOn, draft.agentId, stepChooses, accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useMemo(() => (all ?? []).filter((s) => s.projectId === projectId), [all, projectId]);
  const current = mine.find((s) => s.id === selected);
  // A link from a Teams card names a scheduled check: switch to its project, then open it.
  const [want, setWant] = useState<string>();
  useEffect(() => {
    if (!active || !all) return;
    const id = takePendingSchedule();
    const s = id ? all.find((x) => x.id === id) : undefined;
    if (!s) return;
    if (s.projectId !== projectId) app.setProjectId(s.projectId);
    setWant(s.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, all]);
  useEffect(() => {
    const s = want ? mine.find((x) => x.id === want) : undefined;
    if (!s) return;
    setWant(undefined);
    setSelected(s.id);
    setDraft(draftOf(s));
    setRuns(undefined);
  }, [want, mine]);
  // A schedule of another project (after a project switch) falls back to the list.
  useEffect(() => {
    if (selected !== "needs" && selected !== "new" && all && !current) setSelected("needs");
  }, [selected, all, current]);

  /** The project a copy was made in: its checks and agent step belong there. */
  const copiedIn = useRef<string>();
  const duplicate = (s: Schedule) => {
    filled.current = undefined;
    setSelected("new");
    setNote({ text: t("sched.copyNote") });
    setConfirmDelete(false);
    setForm({});
    setDraft(copyOf(s));
    setRuns(undefined);
    copiedIn.current = s.projectId;
  };
  const select = (id: string) => {
    copiedIn.current = undefined;
    filled.current = undefined;
    setSelected(id);
    setNote(undefined);
    setConfirmDelete(false);
    setForm({});
    const s = mine.find((x) => x.id === id);
    setDraft(s ? draftOf(s) : emptyDraft());
    setRuns(undefined);
  };

  useEffect(() => {
    if (copiedIn.current && copiedIn.current !== projectId) select("needs");
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadRuns = useCallback(async (id: string) => {
    try {
      setRuns(await core.call("schedules.runs", { id, limit: 20 }));
    } catch (e) {
      setRuns([]);
      setNote({ text: messageOf(e), error: true });
    }
  }, [core]);
  useEffect(() => {
    if (current) void loadRuns(current.id);
  }, [current?.id, loadRuns]); // eslint-disable-line react-hooks/exhaustive-deps
  // The run history of the open schedule follows its schedule.run events (see above).
  const runningNow = runs?.some((r) => r.state === "running");
  loadRunsRef.current = loadRuns;
  currentId.current = current?.id;

  const agent = agents.find((a) => a.id === draft.agentId);
  const save = async () => {
    const r = inputOf(draft, projectId, { choosesModel: agent?.caps.choosesModel ?? draft.agentId === NATIVE_AGENT_ID, ...(checks ? { checks } : {}) });
    if (!r.ok) return setForm({ invalid: r.field, error: t(r.message) });
    setForm({ busy: true });
    try {
      const saved = await core.call("schedules.set", r.input);
      setAll((xs) => [saved, ...(xs ?? []).filter((x) => x.id !== saved.id)]);
      copiedIn.current = undefined;
      setSelected(saved.id);
      setDraft(draftOf(saved));
      setForm({ saved: true });
      setNote({ text: t("sched.savedNote") });
    } catch (e) {
      setForm({ error: messageOf(e) });
    }
  };
  const toggle = async (s: Schedule) => {
    setNote(undefined);
    try {
      const saved = await core.call("schedules.set", inputFromSchedule(s, { enabled: !s.enabled }));
      setAll((xs) => (xs ?? []).map((x) => (x.id === saved.id ? saved : x)));
      setDraft((d) => ({ ...d, enabled: saved.enabled }));
    } catch (e) {
      setNote({ text: messageOf(e), error: true });
    }
  };
  const runNow = async (s: Schedule) => {
    setNote(undefined);
    try {
      const r = await core.call("schedules.runNow", { id: s.id });
      setNote(r.state === "skipped" ? { text: t("sched.runSkipped", { reason: runResult(r) }), error: true } : { text: t("sched.runStarted") });
      await loadRuns(s.id);
      void loadLists();
    } catch (e) {
      setNote({ text: messageOf(e), error: true });
    }
  };
  const remove = async (s: Schedule) => {
    try {
      await core.call("schedules.delete", { id: s.id });
      setAll((xs) => (xs ?? []).filter((x) => x.id !== s.id));
      select("needs");
    } catch (e) {
      setNote({ text: messageOf(e), error: true });
    }
  };

  // Needs you
  const patchQ = (id: string, patch: Partial<QuestionUi>) => setQui((m) => ({ ...m, [id]: { ...m[id], ...patch } }));
  const replaceQ = (q: Question) => setQuestions((qs) => (qs ?? []).map((x) => (x.id === q.id ? q : x)));
  const act = async (q: Question, fn: () => Promise<Question | undefined>, extra: (r: Question | undefined) => Partial<QuestionUi> = () => ({})) => {
    patchQ(q.id, { busy: true, error: undefined });
    try {
      const out = await fn();
      if (out) replaceQ(out);
      patchQ(q.id, { busy: false, ...extra(out) });
    } catch (e) {
      patchQ(q.id, { busy: false, error: messageOf(e) });
    }
  };
  const openChat = (s: Schedule | undefined, conversationId: string, runId?: string) => {
    if (s && s.projectId !== projectId) app.setProjectId(s.projectId);
    app.openChatAt(conversationId, runId);
  };
  const cardOn = (q: Question): QuestionCardProps["on"] => {
    const s = all?.find((x) => x.id === q.source.scheduleId);
    return {
      note: (text) => patchQ(q.id, { note: text }),
      muteDays: (days) => patchQ(q.id, { muteDays: days }),
      answer: (choiceId) => {
        let followUp: QuestionRespondResult["followUp"];
        void act(q, async () => {
          const note = qui[q.id]?.note?.trim();
          const r = await core.call("question.respond", { questionId: q.id, choiceId, ...(note ? { note } : {}) });
          followUp = r.followUp;
          return r.question;
        }, () => (followUp ? { followUp } : {}));
      },
      mute: (days) => void act(q, () => core.call("questions.mute", { id: q.id, days })),
      dismiss: () => void act(q, () => core.call("questions.dismiss", { id: q.id })),
      openChat: (conversationId, runId) => openChat(s, conversationId, runId),
      select: (sel) => void act(q, async () => {
        const r = await core.call("tools.call", { toolId: sel.toolId, args: sel.args, projectId: s?.projectId ?? projectId, client: "schedules" });
        if (r.isError) throw new Error(r.text);
        return undefined;
      }),
    };
  };

  known.current = new Set((questions ?? []).map((x) => x.id));
  const openQs = (questions ?? []).filter((q) => q.state === "open");
  const closedQs = (questions ?? []).filter((q) => q.state !== "open");
  // A question answered just now stays where it is (with its result) until the list is reloaded.
  const shown = show === "open" ? (questions ?? []).filter((q) => q.state === "open" || (qui[q.id]?.busy === false && !qui[q.id]?.error)) : closedQs;
  const projectNames = Object.fromEntries(app.projects.map((p) => [p.id, p.name]));
  const notices = (
    <>
      {policyOff && <p className="hint warn sched-policy" role="note">{t("sched.policyOff")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );

  return (
    <ViewShell
      view="schedules"
      label={t("sched.side")}
      className="sched-main"
      side={<ScheduleList schedules={mine} selected={selected} openCount={openQs.length} onSelect={select} />}
    >
        {selected === "needs" ? (
          <NeedsYouView
            groups={groupQuestions(shown, all ?? [])} show={show} counts={{ open: openQs.length, closed: closedQs.length }} ui={qui}
            projects={projectNames} currentProjectId={projectId} {...(toolIds ? { tools: toolIds } : {})} loading={questions === undefined} onShow={setShow} card={cardOn}
            notice={notices}
          />
        ) : (
          <>
            <ViewHeader
              title={current ? current.title : t("sched.newTitle")}
              sub={current ? whenLine(current.when) : undefined}
              actions={current && (
                <>
                  <span className="sched-switch-row">
                    <button type="button" className="t3-switch" role="switch" aria-checked={current.enabled} aria-label={t("sched.enabledFor", { name: current.title })} onClick={() => void toggle(current)} />
                    <span className={`t3-status ${current.enabled ? "t3-status--ok" : "t3-status--ring"}`}>{current.enabled ? t("common.on") : t("common.off")}</span>
                  </span>
                  <button type="button" className="t3-btn" disabled={policyOff || runningNow} title={policyOff ? t("sched.policyOff") : undefined} onClick={() => void runNow(current)}>
                    <i className="codicon codicon-play" aria-hidden="true" /> {t("sched.runNow")}
                  </button>
                  <button type="button" className="t3-btn t3-btn--ghost" onClick={() => duplicate(current)}>
                    <i className="codicon codicon-copy" aria-hidden="true" /> {t("sched.duplicate")}
                  </button>
                  {confirmDelete ? (
                    <span className="perm-actions" role="group" aria-label={t("sched.deleteAsk")}>
                      <span className="t3-muted">{t("sched.deleteAsk")}</span>
                      <button type="button" className="t3-btn t3-btn--danger t3-btn--sm" onClick={() => void remove(current)}>{t("common.delete")}</button>
                      <button type="button" className="t3-btn t3-btn--sm" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</button>
                    </span>
                  ) : (
                    <button type="button" className="t3-btn t3-btn--ghost" title={t("common.delete")} onClick={() => setConfirmDelete(true)}>
                      <i className="codicon codicon-trash" aria-hidden="true" /> {t("common.delete")}
                    </button>
                  )}
                </>
              )}
            />
            <ViewBody className="sched-detail">
            {notices}
            {note && <p className={`hint${note.error ? " err" : ""}`} role={note.error ? "alert" : "status"}>{note.text}</p>}
            {current && (
              <section className="sched-runs-wrap" aria-labelledby="sched-runs-h">
                <h2 className="t3-label" id="sched-runs-h">{t("sched.recentRuns")}</h2>
                <ScheduleRunsView runs={runs} />
              </section>
            )}
            {projectId ? (
              <ScheduleEditorView
                key={current?.id ?? "new"} draft={draft} checks={checks} agents={agents} accounts={accounts} models={models}
                invalid={form.invalid} error={form.error} busy={form.busy} teamsAutoOff={policy ? !policyAllowsTeamsAutoPost(policy.policy) : false}
                onChange={(patch) => {
                  // A model the user picks is remembered for the next schedule on this PC.
                  if (patch.model && draft.accountId) saveScheduleModel({ accountId: draft.accountId, model: patch.model });
                  setDraft((d) => ({ ...d, ...patch }));
                  setForm({});
                }}
                onSave={() => void save()}
                {...(current ? {} : { onCancel: () => select("needs") })}
              />
            ) : (
              <Missing text={t("sched.noProject")}><ChooseProject /></Missing>
            )}
            </ViewBody>
          </>
        )}
    </ViewShell>
  );
}
