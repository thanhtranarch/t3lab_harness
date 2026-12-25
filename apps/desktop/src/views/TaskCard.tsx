/**
 * One Today card (roadmap/ab-bim-assistant.md AB.6 and AB.10, card BA08): a task (discipline tag,
 * title, due, state, the first reason of "Why here", its sources, Start task, Accept, Done and Dismiss) or an
 * update (Mark read). Pure props, so the tests render it without a Core.
 *
 * The title, the reasons and the source names come from mail, chat and files: React shows them as
 * text, nothing in them is followed or opened.
 */
import type { AssistantCard, AssistantCardAction, AssistantCardState, AssistantDismissReason, AssistantRankReason, AssistantSnoozePreset, AssistantTaskCard } from "@t3lab/protocol";
import { ASSISTANT_DISMISS_REASONS } from "@t3lab/protocol";
import { useState } from "react";
import { canDo, canStart, cardSources, closedAtSource, disciplineCode, dueState, isKnownSource, isOpenCard, isTask, stepProgress, type KnownSource, type MoveDirection } from "../core/today";
import { useRoleLock } from "../core/roles";
import { formatDate, useLang, useT, type Lang, type MessageKey, type T } from "../i18n";
import { LockText } from "./RoleChip";
import { AssignForm, SnoozeMenu, TaskNotes } from "./TodayBasics";

export const STATE_KEY: Record<AssistantCardState, MessageKey> = {
  proposed: "today.stateProposed",
  accepted: "today.stateAccepted",
  in_progress: "today.stateInProgress",
  done: "today.stateDone",
  dismissed: "today.stateDismissed",
};

export const DISMISS_KEY: Record<AssistantDismissReason, MessageKey> = {
  not_mine: "today.dismissNotMine",
  wrong_zone: "today.dismissWrongZone",
  duplicate: "today.dismissDuplicate",
  not_a_task: "today.dismissNotATask",
};

const SOURCE_KEY: Record<KnownSource, MessageKey> = {
  outlook: "today.srcOutlook",
  "teams-channel": "today.srcTeamsChannel",
  "teams-chat": "today.srcTeamsChat",
  zalo: "today.srcZalo",
  whatsapp: "today.srcWhatsapp",
  folder: "today.srcFolder",
  issue: "today.srcIssue",
  check: "today.srcCheck",
  changeset: "today.srcChangeset",
  manual: "today.srcManual",
  transcript: "today.srcTranscript",
};

/** A source's name: translated when the app knows it, else as the Core named it (`mcp:<server>` without the prefix). */
export function sourceName(t: ReturnType<typeof useT>, source: string): string {
  if (isKnownSource(source)) return t(SOURCE_KEY[source]);
  return source.startsWith("mcp:") ? source.slice(4) : source;
}

/** A source family's name (Settings → Assistant, the IT policy's names): teams, acc, mcp … */
const FAMILY_KEY: Record<string, MessageKey> = {
  teams: "today.srcTeamsChannel", acc: "asst.famAcc", revizto: "asst.famRevizto", planner: "asst.famPlanner", excel: "asst.famExcel", mcp: "asst.famMcp",
};
export function sourceFamilyName(t: ReturnType<typeof useT>, family: string): string {
  const k = FAMILY_KEY[family];
  return k ? t(k) : sourceName(t, family);
}

/** The time of a source line: the clock for today, the date for an older one. */
export function shortWhen(iso: string, lang: ReturnType<typeof useLang>, today: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return local === today ? formatDate(d, lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : formatDate(d, lang, { day: "numeric", month: "short" });
}

/** The due date as a tag whose colour says how near it is (warning for overdue and today; never red, which is for errors and clashes). */
export function DueTag({ card, today }: { card: AssistantTaskCard; today: string }) {
  const t = useT();
  const lang = useLang();
  if (!card.due) return null;
  const state = dueState(card.due.date, today);
  const date = formatDate(new Date(`${card.due.date}T00:00:00`), lang, { weekday: "short", day: "numeric", month: "short" });
  const text = state === "overdue" ? t("today.dueOverdue", { date }) : state === "today" ? t("today.dueToday") : t("today.dueOn", { date });
  return <span className="t3-tag today-due" data-due={state} title={card.due.from ? t("today.dueFrom", { from: card.due.from }) : undefined}>{text}</span>;
}

/** Where a due date came from, when the app wrote the words itself; other sources are shown as written. */
const FROM_KEY: Record<string, MessageKey> = { "issue due date": "today.whyFromIssue", "typed by you": "today.whyFromTyped", "set by you": "today.whyFromSet", "set in the chat": "today.whyFromChat", "Outlook calendar": "today.whyFromCalendar", "meeting invite": "today.whyFromInvite" };

function whyText(t: T, lang: Lang, r: AssistantRankReason): string {
  const day = (date: string, opts?: Intl.DateTimeFormatOptions) => formatDate(new Date(`${date}T00:00:00`), lang, opts);
  const due = (text: string, from?: string) => (from ? `${text} (${FROM_KEY[from] ? t(FROM_KEY[from]) : from})` : text);
  switch (r.code) {
    case "overdue": return due(t("today.whyOverdue", { count: r.days }), r.from);
    case "dueToday": return due(t("today.dueToday"), r.from);
    case "dueTomorrow": return due(t("today.whyDueTomorrow"), r.from);
    case "dueWeekday": return due(t("today.dueOn", { date: day(r.date, { weekday: "long" }) }), r.from);
    case "dueDate": return due(t("today.dueOn", { date: day(r.date) }), r.from);
    case "milestone": return r.days === 0 ? t("today.whyMilestoneToday", { name: r.name }) : t("today.whyMilestone", { name: r.name, count: r.days });
    case "blocks": return t("today.whyBlocks", { what: r.label });
    case "blocksIssue": return t("today.whyBlocks", { what: t(r.critical ? "today.whyIssueCritical" : "today.whyIssueHigh", { title: r.title }) });
    case "dependency": return t("today.whyFirst", { first: disciplineCode(r.first), order: r.order.map(disciplineCode).join(", ") });
    case "critical": return t("today.whyCritical");
    case "outsideZones": return t("today.whyOutside");
    // The Core joins a zone path with "›" and the discipline with "·": DESIGN.md keeps both out of the UI.
    case "inZones": return r.where ? t("today.whyInZonesAt", { where: r.where.replace(/ › /g, " / ").replace(/ · /g, ", ") }) : t("today.whyInZones");
    case "decision": {
      const ago = r.hours < 1 ? t("today.whyAgoNow") : t("today.whyAgo", { count: r.hours });
      return r.author ? t("today.whyDecisionBy", { author: r.author, ago }) : t("today.whyDecision", { ago });
    }
    case "evidence": return t("today.whyCheck", { what: r.label });
    case "followUp": return t("today.whyFollowUp", { name: r.name });
  }
}

/** The "Why here" reasons in the user's language; the card's text where it has no codes (or one this UI does not know). */
export function whyLines(t: T, lang: Lang, card: AssistantCard): string[] {
  const text = card.rankWhy ?? [];
  if (!card.rankCodes) return text;
  return card.rankCodes.map((r, i) => whyText(t, lang, r) ?? text[i] ?? "");
}

/** The state in words with a dot (DESIGN.md status): never the dot alone. */
export function StateLabel({ card }: { card: AssistantCard }) {
  const t = useT();
  if (!isTask(card)) return <span className={`t3-status ${card.read ? "t3-status--ring" : ""}`}>{t(card.read ? "today.stateRead" : "today.stateUnread")}</span>;
  const tone = card.state === "in_progress" ? "t3-status--run" : card.state === "done" ? "t3-status--ok" : card.state === "dismissed" ? "t3-status--ring" : card.state === "accepted" ? "" : "t3-status--ring";
  return <span className={`t3-status ${tone}`} data-state={card.state}>{t(STATE_KEY[card.state])}</span>;
}

/** The four reasons of Dismiss, inline under the card (AB.6): the reason is kept and teaches the sorting. */
export function DismissReasons({ busy, onPick, onCancel }: { busy?: boolean; onPick: (r: AssistantDismissReason) => void; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="today-dismiss" role="group" aria-label={t("today.dismissWhy")}>
      <span className="t3-muted">{t("today.dismissWhy")}</span>
      {ASSISTANT_DISMISS_REASONS.map((r) => (
        <button key={r} type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onPick(r)}>{t(DISMISS_KEY[r])}</button>
      ))}
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
    </div>
  );
}

export interface TaskCardActions {
  open(card: AssistantCard): void;
  start(card: AssistantTaskCard): void;
  act(card: AssistantTaskCard, action: AssistantCardAction, reason?: AssistantDismissReason): void;
  read(card: AssistantCard, read: boolean): void;
  /** Snooze (BA33); null wakes the card. */
  snooze?(card: AssistantTaskCard, preset: AssistantSnoozePreset | null): void;
  /** Assign with a follow-up date (BA33); a null name clears it. */
  assign?(card: AssistantTaskCard, name: string | null, followUp?: string): void;
  /** Names to offer when assigning. */
  people?: readonly string[];
  /** Pin a task to the top, or unpin it (TK13). */
  pin?(card: AssistantTaskCard, pinned: boolean): void;
  /** Move a task one place up or down in its group (TK13). */
  move?(card: AssistantTaskCard, dir: MoveDirection): void;
}

/** Which way a card can move now. */
export interface Moves {
  up: boolean;
  down: boolean;
}

/** Pin, Move up and Move down of an open task, as icon buttons. */
function OrderButtons({ card, moves, disabled, actions }: { card: AssistantTaskCard; moves: Moves | undefined; disabled?: boolean; actions: TaskCardActions }) {
  const t = useT();
  const button = (icon: string, label: string, off: boolean, run: () => void, pressed?: boolean) => (
    <button type="button" className="t3-icon-btn" disabled={off} title={label} aria-pressed={pressed} onClick={run}>
      <i className={`codicon ${icon}`} aria-hidden="true" /><span className="sr-only">{label}</span>
    </button>
  );
  return (
    <>
      {actions.pin && button(card.pinned ? "codicon-pinned" : "codicon-pin", t(card.pinned ? "today.unpin" : "today.pin"), !!disabled, () => actions.pin!(card, !card.pinned), !!card.pinned)}
      {actions.move && moves && (moves.up || moves.down) && (
        <>
          {button("codicon-arrow-up", t("today.moveUp"), !!disabled || !moves.up, () => actions.move!(card, -1))}
          {button("codicon-arrow-down", t("today.moveDown"), !!disabled || !moves.down, () => actions.move!(card, 1))}
        </>
      )}
    </>
  );
}

export function TaskCard({ card, today, busy, moves, actions }: { card: AssistantCard; today: string; busy?: boolean; moves?: Moves; actions: TaskCardActions }) {
  const t = useT();
  const lang = useLang();
  const [dismissing, setDismissing] = useState(false);
  const [panel, setPanel] = useState<"snooze" | "assign">();
  const workLock = useRoleLock("workCards");
  const assignLock = useRoleLock("assignCards");
  const locked = busy || !!workLock;
  const task = isTask(card) ? card : undefined;
  const open = task && isOpenCard(task);
  const whys = whyLines(t, lang, card);
  const why = whys[0];
  const sources = cardSources(card);
  const progress = task && stepProgress(task);
  return (
    <article className="today-card" data-kind={card.kind} data-state={task?.state} aria-label={card.title}>
      <div className="today-card-top">
        {card.discipline ? <span className="t3-tag today-disc">{disciplineCode(card.discipline.value)}</span> : null}
        <button type="button" className="today-card-title" title={t("today.open")} onClick={() => actions.open(card)}>{card.title}</button>
        {card.pinned && <i className="codicon codicon-pinned t3-faint" title={t("today.pinned")} aria-label={t("today.pinned")} />}
      </div>
      <div className="today-card-meta">
        {task && <DueTag card={task} today={today} />}
        <StateLabel card={card} />
        {progress && <span className="t3-data t3-faint" title={t("today.stepsDone", progress)}>{progress.done} / {progress.total}</span>}
        {closedAtSource(card) && <span className="t3-muted">{t("today.closedAtSource")}</span>}
        {task?.state === "dismissed" && task.dismissReason && <span className="t3-muted">{t("today.dismissedBecause", { reason: t(DISMISS_KEY[task.dismissReason]) })}</span>}
        {why && isOpenCard(card) && <span className="today-why t3-muted" title={whys.join("\n")}>{t("today.whyLine", { why })}</span>}
        {task && <TaskNotes card={task} />}
      </div>
      {card.warnings?.length ? <p className="t3-status t3-status--warn today-warn" role="note">{t("today.injectionWarn", { what: card.warnings.join(", ") })}</p> : null}
      <div className="today-card-foot">
        <span className="today-sources">
          {sources.map((s) => (
            <span key={s.source} className="today-src">
              {sourceName(t, s.source)} <time className="t3-data t3-faint" dateTime={s.time}>{shortWhen(s.time, lang, today)}</time>
            </span>
          ))}
        </span>
        <span className="today-actions">
          {task && canStart(task) && (
            <button type="button" className="t3-btn t3-btn--sm" disabled={locked} title={t("today.startTitle")} onClick={() => actions.start(task)}>
              <i className="codicon codicon-play" aria-hidden="true" /> {t("today.start")}
            </button>
          )}
          {task && canDo(task, "accept") && <button type="button" className="t3-btn t3-btn--sm" disabled={locked} title={t("today.acceptTitle")} onClick={() => actions.act(task, "accept")}>{t("today.accept")}</button>}
          {task && canDo(task, "done") && <button type="button" className="t3-btn t3-btn--sm" disabled={locked} onClick={() => actions.act(task, "done")}>{t("today.done")}</button>}
          {open && <OrderButtons card={task} moves={moves} disabled={locked} actions={actions} />}
          {open && actions.snooze && (
            <button type="button" className="t3-icon-btn" disabled={locked} aria-expanded={panel === "snooze"} title={t("today.snooze")} onClick={() => setPanel((p) => (p === "snooze" ? undefined : "snooze"))}>
              <i className="codicon codicon-clock" aria-hidden="true" /><span className="sr-only">{t("today.snooze")}</span>
            </button>
          )}
          {open && actions.assign && (
            <button type="button" className="t3-icon-btn" disabled={busy || !!assignLock} aria-expanded={panel === "assign"} title={t("today.assign")} onClick={() => setPanel((p) => (p === "assign" ? undefined : "assign"))}>
              <i className="codicon codicon-person-add" aria-hidden="true" /><span className="sr-only">{t("today.assign")}</span>
            </button>
          )}
          {task && canDo(task, "reopen") && <button type="button" className="t3-btn t3-btn--sm" disabled={locked} onClick={() => actions.act(task, "reopen")}>{t("today.reopen")}</button>}
          {!task && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => actions.read(card, isOpenCard(card))}>{t(isOpenCard(card) ? "today.markRead" : "today.markUnread")}</button>}
          {task && canDo(task, "dismiss") && (
            <button type="button" className="t3-icon-btn" disabled={locked} aria-expanded={dismissing} title={t("today.dismissTitle")} onClick={() => setDismissing((d) => !d)}>
              <i className="codicon codicon-close" aria-hidden="true" /><span className="sr-only">{t("today.dismiss")}</span>
            </button>
          )}
          {task && <LockText lock={workLock ?? (open && actions.assign ? assignLock : undefined)} />}
        </span>
      </div>
      {task && panel === "snooze" && actions.snooze && <SnoozeMenu card={task} busy={busy} onSnooze={(p) => { setPanel(undefined); actions.snooze!(task, p); }} onClose={() => setPanel(undefined)} />}
      {task && panel === "assign" && actions.assign && <AssignForm card={task} people={actions.people ?? []} busy={busy} onAssign={(n, f) => { setPanel(undefined); actions.assign!(task, n, f); }} onClose={() => setPanel(undefined)} />}
      {task && dismissing && <DismissReasons busy={busy} onPick={(r) => { setDismissing(false); actions.act(task, "dismiss", r); }} onCancel={() => setDismissing(false)} />}
    </article>
  );
}
