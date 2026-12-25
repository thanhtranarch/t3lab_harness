/**
 * Today → Team and This week (roadmap/ab-bim-assistant.md AB.2.7 and AB.2.8, cards BA37 and BA41).
 *
 * Team: one lane per person (open, in progress, needs reply, overdue, next due), in name order:
 * workload, never a score. "Waiting on": tasks given that are not accepted, declined or late, with a
 * nudge (a reminder in the app and a draft to copy) and the person's answer recorded by hand.
 *
 * This week: the Monday plan and the Friday wrap. The numbers come from the tasks; the report cites
 * them [1]..[n]. Copy for Teams and Draft email open drafts the user sends: nothing is sent here.
 */
import type { AssistantResults, AssistantTeamLane, AssistantWaitingItem } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { formatDate, useLang, useT, type MessageKey } from "../i18n";

/** A `YYYY-MM-DD` date as "Fri 18 Dec" (noon, so no time zone moves it). */
const day = (date: string, lang: string) => formatDate(`${date}T12:00:00`, lang as Parameters<typeof formatDate>[1], { weekday: "short", day: "numeric", month: "short" });

const WHY_KEY: Record<AssistantWaitingItem["why"], MessageKey> = { not_accepted: "asstTeam.whyNotAccepted", declined: "asstTeam.whyDeclined", overdue: "asstTeam.whyOverdue", follow_up: "asstTeam.whyFollowUp" };
const MOVE_KEY: Record<AssistantResults["assistant.week"]["wrap"]["moves"][number]["reason"], MessageKey> = {
  snoozed: "asstTeam.moveSnoozed", declined: "asstTeam.moveDeclined", waiting_reply: "asstTeam.moveWaiting", blocked: "asstTeam.moveBlocked", no_reason: "asstTeam.moveNoReason",
};

export interface TeamPanelProps {
  lanes: AssistantTeamLane[];
  waiting: AssistantWaitingItem[];
  busy?: string;
  onOpen: (cardId: string) => void;
  onNudge: (w: AssistantWaitingItem) => void;
  onAck: (w: AssistantWaitingItem, ack: "accepted" | "declined", reason?: string) => void;
}

/** Lanes per person and "Waiting on" (pure props). */
export function TeamPanel(p: TeamPanelProps) {
  const t = useT();
  const lang = useLang();
  const [declining, setDeclining] = useState<string>();
  const [reason, setReason] = useState("");
  return (
    <div className="today-team">
      {p.lanes.length === 0 ? <p className="t3-muted hint">{t("asstTeam.noLanes")}</p> : (
        <table className="t3-table today-lanes">
          <thead><tr><th>{t("asstTeam.person")}</th><th>{t("asstTeam.open")}</th><th>{t("asstTeam.inProgress")}</th><th>{t("asstTeam.needsReply")}</th><th>{t("asstTeam.overdue")}</th><th>{t("asstTeam.next")}</th></tr></thead>
          <tbody>
            {p.lanes.map((l) => (
              <tr key={l.person}>
                <th scope="row">{l.person}</th>
                <td className="t3-data">{l.open}</td><td className="t3-data">{l.inProgress}</td><td className="t3-data">{l.needsReply}</td><td className="t3-data">{l.overdue}</td>
                <td>{l.next ? <button type="button" className="t3-link" onClick={() => p.onOpen(l.next!.id)}>{l.next.title}</button> : ""}{l.next && <span className="t3-faint"> {day(l.next.due, lang)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="t3-faint hint">{t("asstTeam.workloadOnly")}</p>
      <h3 className="t3-label">{t("asstTeam.waitingOn")} <span className="t3-data t3-faint">{p.waiting.length}</span></h3>
      {p.waiting.length === 0 ? <p className="t3-muted hint">{t("asstTeam.noWaiting")}</p> : (
        <ul className="today-waiting">
          {p.waiting.map((w) => (
            <li key={w.cardId} className="today-waiting-row">
              <span className="today-waiting-text">
                <button type="button" className="t3-link" onClick={() => p.onOpen(w.cardId)}>{w.title}</button>
                <span className="t3-faint hint">{w.person}: {t(WHY_KEY[w.why])}{w.reason ? ` (${w.reason})` : ""}{w.nudgedAt ? `. ${t("asstTeam.nudged")}` : ""}</span>
              </span>
              {declining === w.cardId ? (
                <form className="today-inline" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) { p.onAck(w, "declined", reason.trim()); setDeclining(undefined); setReason(""); } }}>
                  <input className="t3-input" value={reason} aria-label={t("asstTeam.declineReason")} placeholder={t("asstTeam.declineReason")} onChange={(e) => setReason(e.target.value)} />
                  <button type="submit" className="t3-btn t3-btn--sm" disabled={!reason.trim()}>{t("asstTeam.save")}</button>
                </form>
              ) : (
                <span className="today-waiting-actions">
                  <button type="button" className="t3-btn t3-btn--sm" disabled={p.busy === w.cardId} onClick={() => p.onNudge(w)}>{t("asstTeam.nudge")}</button>
                  {w.why !== "declined" && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.busy === w.cardId} onClick={() => p.onAck(w, "accepted")}>{t("asstTeam.accepted")}</button>}
                  <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.busy === w.cardId} onClick={() => setDeclining(w.cardId)}>{t("asstTeam.declined")}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The Monday plan and the Friday wrap (pure props). */
export function WeekPanel({ data, onOpen, ready }: { data: AssistantResults["assistant.week"]; onOpen: (cardId: string) => void; ready?: { plan: boolean; wrap: boolean } }) {
  const t = useT();
  const lang = useLang();
  const [copied, setCopied] = useState<string>();
  const copy = (key: string, text: string) => void navigator.clipboard?.writeText(text).then(() => setCopied(key));
  const { plan, wrap } = data;
  const mail = `mailto:?subject=${encodeURIComponent(t("asstTeam.wrapSubject", { week: wrap.weekStart }))}&body=${encodeURIComponent(data.wrapText)}`;
  return (
    <div className="today-week">
      <section aria-label={t("asstTeam.plan")}>
        <h3 className="t3-label">{t("asstTeam.plan")} <span className="t3-faint">{day(plan.weekStart, lang)}</span>{ready?.plan && <span className="t3-faint"> {t("asstTeam.ready")}</span>}</h3>
        <p>{t("asstTeam.planCounts", { open: plan.counts.open, due: plan.counts.dueThisWeek, waiting: plan.counts.waitingOn, changes: plan.counts.modelChanges })}</p>
        {plan.mustFinish.length > 0 && (
          <>
            <p className="t3-label">{t("asstTeam.mustFinish")}</p>
            <ul className="today-week-list">{plan.mustFinish.map((m) => <li key={m.id}><button type="button" className="t3-link" onClick={() => onOpen(m.id)}>{m.title}</button> <span className="t3-faint">{m.why}</span></li>)}</ul>
          </>
        )}
        <ol className="today-week-strip" aria-label={t("asstTeam.weekStrip")}>
          {plan.days.map((d) => (
            <li key={d.date}>
              <span className="t3-label">{day(d.date, lang)}</span>
              <span className="t3-data">{t("asstTeam.load", { count: d.load })}</span>
              {d.items.map((x, i) => <span key={i} className="t3-faint hint">{x.title}</span>)}
            </li>
          ))}
        </ol>
        {plan.order.length > 0 && (
          <>
            <p className="t3-label">{t("asstTeam.order")}</p>
            <ol className="today-week-list">{plan.order.map((m) => <li key={m.id}><button type="button" className="t3-link" onClick={() => onOpen(m.id)}>{m.title}</button>{m.why && <span className="t3-faint"> {m.why}</span>}</li>)}</ol>
          </>
        )}
        <button type="button" className="t3-btn t3-btn--sm" onClick={() => copy("plan", data.planText)}>{t(copied === "plan" ? "asstTeam.copied" : "asstTeam.copyPlan")}</button>
      </section>
      <section aria-label={t("asstTeam.wrap")}>
        <h3 className="t3-label">{t("asstTeam.wrap")}{ready?.wrap && <span className="t3-faint"> {t("asstTeam.ready")}</span>}</h3>
        <p>{t("asstTeam.wrapCounts", { done: wrap.counts.doneOfPlanned, planned: wrap.counts.planned, all: wrap.counts.done, moved: wrap.counts.moved, fresh: wrap.counts.newTasks, rfis: wrap.counts.newRfis })}</p>
        <p className="today-week-days" aria-label={t("asstTeam.doneByDay")}>
          {wrap.doneByDay.map((d) => <span key={d.date} title={day(d.date, lang)}><span className="t3-label">{day(d.date, lang)}</span> <span className="t3-data">{d.count}</span></span>)}
        </p>
        {wrap.doneByPerson.length > 0 && <p className="t3-faint hint">{wrap.doneByPerson.map((x) => `${x.person} ${x.count}`).join(", ")}</p>}
        {wrap.moves.length > 0 && (
          <ul className="today-week-list">{wrap.moves.map((m) => <li key={m.id}><button type="button" className="t3-link" onClick={() => onOpen(m.id)}>{m.title}</button> <span className="t3-faint">{t(MOVE_KEY[m.reason], { what: m.why })}</span></li>)}</ul>
        )}
        <details>
          <summary className="t3-label">{t("asstTeam.report")}</summary>
          <pre className="today-week-report">{data.wrapText}</pre>
        </details>
        <div className="today-add-row">
          <button type="button" className="t3-btn t3-btn--sm" onClick={() => copy("wrap", data.wrapText)}>{t(copied === "wrap" ? "asstTeam.copied" : "asstTeam.copyTeams")}</button>
          <a className="t3-btn t3-btn--sm t3-btn--ghost" href={mail}>{t("asstTeam.draftEmail")}</a>
        </div>
        <p className="t3-faint hint">{t("asstTeam.nothingSent")}</p>
      </section>
    </div>
  );
}

/** The container under Today's Tasks: loads the team view and the week of the project. */
export function TodayTeamWeek({ projectId, zone, onOpen, teamOn = true, weekOn = true }: { projectId: string; zone?: string; onOpen: (cardId: string) => void; teamOn?: boolean; weekOn?: boolean }) {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const team = useCoreData("assistant.team", teamOn ? { projectId, lang, ...(zone ? { zone } : {}) } : undefined);
  const week = useCoreData("assistant.week", weekOn ? { projectId, lang } : undefined);
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const act = (w: AssistantWaitingItem, fn: () => Promise<unknown>, done?: string) => {
    setBusy(w.cardId);
    setNote(undefined);
    fn().then(() => { if (done) setNote({ text: done }); void team.refresh(); }, (e: unknown) => setNote({ text: e instanceof Error ? e.message : String(e), error: true })).finally(() => setBusy(undefined));
  };
  return (
    <>
      {teamOn && <details className="today-team-box t3-card">
        <summary className="t3-label">{t("asstTeam.title")}</summary>
        {note && <p className={`hint${note.error ? " err" : ""}`} role={note.error ? "alert" : "status"}>{note.text}</p>}
        {team.data ? (
          <TeamPanel
            lanes={team.data.lanes} waiting={team.data.waiting} {...(busy ? { busy } : {})} onOpen={onOpen}
            onNudge={(w) => act(w, async () => {
              const r = await core.call("assistant.nudge", { id: w.cardId, lang });
              await navigator.clipboard?.writeText(r.draft).catch(() => undefined);
            }, t("asstTeam.nudgedCopied"))}
            onAck={(w, ack, reason) => act(w, () => core.call("assistant.ack", { id: w.cardId, ack, ...(reason ? { reason } : {}) }))}
          />
        ) : team.error ? <p className="hint err">{team.error}</p> : <p className="t3-muted hint">{t("common.loading")}</p>}
      </details>}
      {weekOn && <details className="today-team-box t3-card">
        <summary className="t3-label">{t("asstTeam.week")}</summary>
        {week.data ? <WeekPanel data={week.data} onOpen={onOpen} /> : week.error ? <p className="hint err">{week.error}</p> : <p className="t3-muted hint">{t("common.loading")}</p>}
      </details>}
    </>
  );
}
