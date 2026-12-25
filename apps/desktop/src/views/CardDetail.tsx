/**
 * One card's detail in Today (roadmap/ab-bim-assistant.md AB.10, cards BA08, TK12–TK14): what
 * happened, why it is here, the steps, the timeline, the resources and the buttons its state allows.
 * With the matching actions the person can also edit the title, the due date and the steps, set the
 * zone and discipline, pin and move the card, snooze or assign it and add a note.
 *
 * Card text comes from mail, chat and files: React shows it as text, nothing in it is followed.
 */
import type { AssistantCard, AssistantStep, AssistantTaskCard, AssistantZone } from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import { useRoleLock } from "../core/roles";
import { canDo, canStart, closedAtSource, DEFAULT_DISCIPLINES, disciplineCode, isOpenCard, isTask, zonePath } from "../core/today";
import { LINK_KIND, resolveStepLink, type KnownIds } from "../core/todayStart";
import { formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { CardReply } from "./CardReply";
import { LockText } from "./RoleChip";
import { DismissReasons, DueTag, shortWhen, sourceName, StateLabel, whyLines, type Moves } from "./TaskCard";
import { AssignForm, SnoozeMenu, TaskNotes } from "./TodayBasics";
import type { TodayActions, TodayPageProps } from "./TodayView";
import { ViewBody, ViewHeader } from "./ViewShell";

const BY_KEY: Record<string, MessageKey> = { rule: "today.byRule", local: "today.byLocal", cloud: "today.byCloud", user: "today.byUser" };

/** A step's link: a known skill, recipe or check by name (with where to open it), a file path, or an unknown id as plain text. */
function StepLink({ step, known, actions }: { step: AssistantStep; known: KnownIds | undefined; actions: TodayActions }) {
  const t = useT();
  const link = resolveStepLink(step, known);
  if (!link) return null;
  if (!link.known) return <span className="today-step-link t3-faint" data-known="false">{t("today.linkUnknown", { id: link.id })}</span>;
  const kind = t(LINK_KIND[link.kind]);
  if (link.kind === "file") return <span className="today-step-link"><span className="t3-tag">{kind}</span> <span className="t3-data">{link.id}</span></span>;
  const open = link.kind === "skill" ? actions.openSkills : link.kind === "check" ? actions.openChecks : undefined;
  const label = link.kind === "skill" ? t("today.openSkills") : t("today.openChecks");
  return (
    <span className="today-step-link" data-known="true">
      <span className="t3-tag">{kind}</span> <span>{link.name}</span>
      {open && (
        <button type="button" className="t3-icon-btn" title={label} aria-label={label} onClick={open}>
          <i className="codicon codicon-link-external" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Where a link goes, shown beside its label: the label is source text and may name another place. */
const linkHost = (link: string) => (URL.canParse(link) ? new URL(link).host : link);

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="today-sect" aria-label={title}>
      <h2 className="t3-label today-sect-head">{title}</h2>
      {children}
    </section>
  );
}

/** The title being edited. */
function TitleForm({ title, busy, onSave, onClose }: { title: string; busy?: boolean; onSave: (title: string) => void; onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState(title);
  return (
    <form className="today-inline today-edit-title" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSave(value.trim()); }}>
      <input className="t3-input" value={value} maxLength={80} autoFocus aria-label={t("today.titleLabel")} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !value.trim()}>{t("common.save")}</button>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
    </form>
  );
}

/** The due tag; a click opens the date input. */
function DueEdit({ card, today, busy, onSave }: { card: AssistantTaskCard; today: string; busy?: boolean; onSave: (due: string | null) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(card.due?.date ?? "");
  if (!open)
    return (
      <button type="button" className={card.due ? "today-due-btn" : "t3-btn t3-btn--sm t3-btn--ghost"} disabled={busy} title={t("today.dueLabel")} onClick={() => { setDate(card.due?.date ?? ""); setOpen(true); }}>
        {card.due ? <DueTag card={card} today={today} /> : t("today.addDate")}
      </button>
    );
  return (
    <form className="today-inline" onSubmit={(e) => { e.preventDefault(); if (date) { onSave(date); setOpen(false); } }}>
      <input className="t3-input t3-data" type="date" value={date} autoFocus aria-label={t("today.dueLabel")} onChange={(e) => setDate(e.target.value)} />
      <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !date}>{t("common.save")}</button>
      {card.due && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => { onSave(null); setOpen(false); }}>{t("today.removeDate")}</button>}
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
    </form>
  );
}

/** The zone and discipline of a card as choices (TK13); "Auto" gives the guess back to the rules. */
function SortFix({ card, byId, disciplines, busy, correct }: {
  card: AssistantCard;
  byId: ReadonlyMap<string, AssistantZone>;
  disciplines: readonly string[] | undefined;
  busy?: boolean;
  correct: NonNullable<TodayActions["correct"]>;
}) {
  const t = useT();
  const [offer, setOffer] = useState<{ words: string; zoneId: string }>();
  const list: readonly string[] = disciplines?.length ? disciplines : DEFAULT_DISCIPLINES;
  const current = card.discipline?.value;
  const options = current && !list.includes(current) ? [current, ...list] : list;
  return (
    <>
      <select
        className="t3-select" aria-label={t("today.zone")} title={t("today.zone")} disabled={busy} value={card.zone?.value ?? ""}
        onChange={(e) => {
          const zoneId = e.target.value;
          setOffer(undefined);
          void correct(card, { zoneId: zoneId || null }).then((words) => { if (words && zoneId) setOffer({ words, zoneId }); });
        }}
      >
        <option value="">{t(card.zone ? "today.auto" : "today.unsorted")}</option>
        {[...byId.keys()].map((id) => <option key={id} value={id}>{zonePath(byId, id)}</option>)}
      </select>
      <select className="t3-select" aria-label={t("today.disciplines")} title={t("today.disciplines")} disabled={busy} value={current ?? ""} onChange={(e) => void correct(card, { discipline: e.target.value || null })}>
        <option value="">{t(current ? "today.auto" : "today.noDiscipline")}</option>
        {options.map((d) => <option key={d} value={d}>{disciplineCode(d)}</option>)}
      </select>
      {offer && (
        <span className="today-inline" role="group" aria-label={t("today.aliasAsk", { words: offer.words })}>
          <span className="t3-muted">{t("today.aliasAsk", { words: offer.words })}</span>
          <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => { setOffer(undefined); void correct(card, { zoneId: offer.zoneId, alias: offer.words }); }}>{t("today.yes")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOffer(undefined)}>{t("today.no")}</button>
        </span>
      )}
    </>
  );
}

/** The person's own line for the timeline (TK14). */
function NoteForm({ busy, onAdd }: { busy?: boolean; onAdd: (text: string) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  return (
    <form className="today-inline today-note" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onAdd(text.trim()); setText(""); } }}>
      <input className="t3-input" value={text} maxLength={200} placeholder={t("today.note")} aria-label={t("today.note")} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !text.trim()}>{t("today.add")}</button>
    </form>
  );
}

export function CardDetail(p: TodayPageProps & { card: AssistantCard; byId: ReadonlyMap<string, AssistantZone>; moves: Moves }) {
  const t = useT();
  const lang = useLang();
  const [dismissing, setDismissing] = useState(false);
  const [panel, setPanel] = useState<"snooze" | "assign">();
  const [retitling, setRetitling] = useState(false);
  const workLock = useRoleLock("workCards");
  const assignLock = useRoleLock("assignCards");
  const { card, actions, moves } = p;
  const task = isTask(card) ? card : undefined;
  const open = task && isOpenCard(task) ? task : undefined;
  const busy = p.busy === card.id;
  const locked = busy || !!workLock;
  const guess = card.zone ?? card.discipline;
  const fix = actions.correct;
  const zoneName = card.zone ? zonePath(p.byId, card.zone.value) : undefined;
  const meta = (
    <span className="today-detail-meta">
      {!fix && card.discipline && <span className="t3-tag">{disciplineCode(card.discipline.value)}</span>}
      {!fix && zoneName && <span>{zoneName}</span>}
      {task && !actions.edit && <DueTag card={task} today={p.today} />}
      <StateLabel card={card} />
    </span>
  );
  return (
    <>
      <ViewHeader
        title={card.title}
        sub={meta}
        actions={(
          <>
            {task && actions.edit && (
              <button type="button" className="t3-icon-btn" disabled={locked} aria-expanded={retitling} title={t("today.editTitle")} onClick={() => setRetitling((v) => !v)}>
                <i className="codicon codicon-edit" aria-hidden="true" /><span className="sr-only">{t("today.editTitle")}</span>
              </button>
            )}
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={actions.back}>
              <i className="codicon codicon-arrow-left" aria-hidden="true" /> {t("today.back")}
            </button>
          </>
        )}
      />
      <ViewBody className="today today-detail">
        {p.notice && <p className={`hint${p.notice.error ? " err" : ""}`} role={p.notice.error ? "alert" : "status"}>{p.notice.text}</p>}
        {task && retitling && actions.edit && <TitleForm title={task.title} busy={locked} onSave={(title) => { setRetitling(false); actions.edit!(task, { title }); }} onClose={() => setRetitling(false)} />}
        {(fix || (task && (actions.edit || task.assignee || task.snoozedUntil))) && (
          <div className="today-fix">
            {fix && <SortFix card={card} byId={p.byId} disciplines={p.disciplines} busy={locked} correct={fix} />}
            {task && actions.edit && <DueEdit card={task} today={p.today} busy={locked} onSave={(due) => actions.edit!(task, { due })} />}
            {task && <TaskNotes card={task} />}
          </div>
        )}
        {closedAtSource(card) && <p className="t3-muted today-sorted">{t("today.closedAtSource")}</p>}
        {card.summary.length > 0 && (
          <DetailSection title={t("today.summary")}>
            {card.summary.map((l, i) => <p key={i} className="today-summary">{l.text}</p>)}
          </DetailSection>
        )}
        {!!card.rankWhy?.length && isOpenCard(card) && (
          <DetailSection title={t("today.whyHere")}>
            <ul className="today-why-list">{whyLines(t, lang, card).map((w, i) => <li key={i} className="t3-chip t3-chip--plain">{w}</li>)}</ul>
          </DetailSection>
        )}
        {task && task.steps.length > 0 && (
          <DetailSection title={t("today.steps")}>
            <ol className="today-steps">
              {task.steps.map((s) => (
                <li key={s.id} data-done={s.done ? "" : undefined}>
                  {actions.edit
                    ? <input type="checkbox" checked={!!s.done} disabled={locked} aria-label={s.text} onChange={(e) => actions.edit!(task, { step: { id: s.id, done: e.target.checked } })} />
                    : <i className={`codicon ${s.done ? "codicon-pass-filled" : "codicon-circle-large-outline"} t3-faint`} aria-hidden="true" />}
                  <span className="today-step-text">{s.text}</span>
                  <StepLink step={s} known={p.known} actions={actions} />
                </li>
              ))}
            </ol>
          </DetailSection>
        )}
        <DetailSection title={t("today.timeline")}>
          {card.timeline.length ? (
            <table className="t3-table today-timeline">
              <tbody>
                {card.timeline.map((l) => (
                  <tr key={l.signalId}>
                    <td className="today-tl-src">{sourceName(t, l.source)}</td>
                    <td className="today-tl-who t3-muted">{l.author ?? ""}</td>
                    <td className="n"><time dateTime={l.time} title={formatDateTime(l.time, lang)}>{shortWhen(l.time, lang, p.today)}</time></td>
                    <td className="today-tl-text">{l.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="t3-muted">{t("today.noTimeline")}</p>}
          {task && actions.note && <NoteForm busy={locked} onAdd={(text) => actions.note!(task, text)} />}
          <CardReply key={card.id} card={card} {...(p.onCardChanged ? { onChanged: p.onCardChanged } : {})} />
        </DetailSection>
        {card.resources.length > 0 && (
          <DetailSection title={t("today.resources")}>
            <ul className="today-resources">
              {card.resources.map((r, i) => (
                /^https:\/\//i.test(r.link)
                  ? <li key={i}><a href={r.link} target="_blank" rel="noopener noreferrer">{r.label}</a> <span className="t3-data t3-faint">{linkHost(r.link)}</span></li>
                  : <li key={i}><span>{r.label}</span> <span className="t3-data t3-faint">{r.link}</span></li>
              ))}
            </ul>
          </DetailSection>
        )}
        {task && p.helpers?.(task)}
        {guess && <p className="t3-muted today-sorted">{t("today.sortedBy", { by: t(BY_KEY[guess.by] ?? "today.byRule"), reason: guess.reason })}</p>}
        <p className="t3-faint today-data-note">{t("today.sourceData")}</p>
        <div className="today-detail-actions">
          {open && actions.pin && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={locked} aria-pressed={!!open.pinned} onClick={() => actions.pin!(open, !open.pinned)}>{t(open.pinned ? "today.unpin" : "today.pin")}</button>
          )}
          {open && actions.move && moves.up && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={locked} onClick={() => actions.move!(open, -1)}>{t("today.moveUp")}</button>}
          {open && actions.move && moves.down && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={locked} onClick={() => actions.move!(open, 1)}>{t("today.moveDown")}</button>}
          {open && actions.snooze && <button type="button" className="t3-btn t3-btn--sm" disabled={locked} aria-expanded={panel === "snooze"} onClick={() => setPanel((x) => (x === "snooze" ? undefined : "snooze"))}>{t("today.snooze")}</button>}
          {open && actions.assign && <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !!assignLock} aria-expanded={panel === "assign"} onClick={() => setPanel((x) => (x === "assign" ? undefined : "assign"))}>{t("today.assign")}</button>}
          {task && canDo(task, "dismiss") && (
            <button type="button" className="t3-btn t3-btn--sm" disabled={busy} aria-expanded={dismissing} title={t("today.dismissTitle")} onClick={() => setDismissing((d) => !d)}>{t("today.dismiss")}</button>
          )}
          {task && canDo(task, "accept") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} title={t("today.acceptTitle")} onClick={() => actions.act(task, "accept")}>{t("today.accept")}</button>}
          {task && canDo(task, "done") && task.links?.issueId && p.onResolveIssue && (
            <label className="today-inline-label"><input type="checkbox" checked={!!p.resolveIssue} disabled={busy} onChange={(e) => p.onResolveIssue!(e.target.checked)} /> {t("today.alsoResolve")}</label>
          )}
          {task && canDo(task, "done") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.act(task, "done")}>{t("today.done")}</button>}
          {task && canDo(task, "reopen") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.act(task, "reopen")}>{t("today.reopen")}</button>}
          {!task && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.read(card, isOpenCard(card))}>{t(isOpenCard(card) ? "today.markRead" : "today.markUnread")}</button>}
          {task && canStart(task) && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} title={t("today.startTitle")} onClick={() => actions.start(task)}>
              <i className="codicon codicon-play" aria-hidden="true" /> {t("today.start")}
            </button>
          )}
          {task && <LockText lock={workLock ?? (open && actions.assign ? assignLock : undefined)} />}
        </div>
        {open && panel === "snooze" && actions.snooze && <SnoozeMenu card={open} busy={busy} onSnooze={(x) => { setPanel(undefined); actions.snooze!(open, x); }} onClose={() => setPanel(undefined)} />}
        {open && panel === "assign" && actions.assign && <AssignForm card={open} people={actions.people ?? []} busy={busy} onAssign={(n, f) => { setPanel(undefined); actions.assign!(open, n, f); }} onClose={() => setPanel(undefined)} />}
        {task && dismissing && <DismissReasons busy={busy} onPick={(r) => { setDismissing(false); actions.act(task, "dismiss", r); }} onCancel={() => setDismissing(false)} />}
      </ViewBody>
    </>
  );
}
