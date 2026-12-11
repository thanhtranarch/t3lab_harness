/**
 * The Inbox (roadmap/m-app-features.md F01; B.7.4 L1, A.6 P4): one list of what waits for the
 * user in every chat and project. Each row says what, where (project and chat) and when, and
 * carries its action: the same approval card as the chat (permission.respond), the answer
 * buttons of a question (question.respond), and Open chat. The state lives in App
 * (core/inboxState.ts) so the rail badge counts while another view shows.
 */
import type { InboxChat, PermissionDecision, Project, Question, QuestionRespondResult } from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { inboxWhere, type InboxItem, type InboxKind } from "../core/inbox";
import { useInbox } from "../core/inboxState";
import { formatDateTime, formatRelative, useLang, useT } from "../i18n";
import { PermissionCard } from "./PermissionCard";
import { SideNav } from "./Sections";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell } from "./ViewShell";

type Filter = InboxKind | "all";
const FILTERS: Filter[] = ["all", "approval", "question", "run", "plan"];

export interface InboxActions {
  approve(requestId: string, decision: PermissionDecision, reason?: string): void;
  answerAsk(questionId: string, answer: string): Promise<void>;
  answerQuestion(q: Question, choiceId: string): Promise<QuestionRespondResult>;
  markSeen(ids: string[]): void;
  open(conversationId: string, runId?: string): void;
  openSchedules(): void;
}

export interface InboxListProps extends InboxActions {
  items: InboxItem[];
  counts: Record<Filter, number>;
  chats: ReadonlyMap<string, InboxChat>;
  projects: Project[];
  loaded: boolean;
  error?: string;
  now?: Date;
}

/** The filters of the list, as the view's side list (the same rows as Knowledge or Scheduled checks), with their counts. */
export function InboxFilters({ counts, filter, onFilter }: { counts: Record<Filter, number>; filter: Filter; onFilter: (f: Filter) => void }) {
  const t = useT();
  const label: Record<Filter, string> = { all: t("inbox.all"), approval: t("inbox.approvals"), question: t("inbox.questions"), run: t("inbox.runs"), plan: t("planner.inboxPlans") };
  return (
    <SideNav
      title={t("inbox.title")} current={filter} onPick={(id) => onFilter(id as Filter)}
      items={FILTERS.map((f) => ({ id: f, label: label[f], ...(f === "all" ? {} : { group: t("inbox.filter") }), ...(counts[f] ? { meta: <b className="sched-count t3-data">{counts[f]}</b> } : {}) }))}
    />
  );
}

/** The view: the list, filtered by the side list. Pure props, so the tests render it without a Core. */
export function InboxList(p: InboxListProps & { filter?: Filter }) {
  const t = useT();
  const filter = p.filter ?? "all";
  const [notice, setNotice] = useState<{ text: string; open?: { conversationId: string; runId?: string } }>();
  const shown = filter === "all" ? p.items : p.items.filter((i) => i.kind === filter);
  const runIds = p.items.flatMap((i) => (i.kind === "run" ? [i.run.id] : []));
  const title: Record<Filter, string> = { all: t("inbox.title"), approval: t("inbox.approvals"), question: t("inbox.questions"), run: t("inbox.runs"), plan: t("planner.inboxPlans") };

  return (
    <>
      <ViewHeader
        title={title[filter]}
        lead={t("inbox.lead")}
        actions={(filter === "all" || filter === "run") && runIds.length > 1 && (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => p.markSeen(runIds)}>
            <i className="codicon codicon-check-all" aria-hidden="true" /> {t("inbox.markAllSeen")}
          </button>
        )}
      />
      <ViewBody className="inbox">
      {p.error && <p className="hint err" role="alert">{t("inbox.loadError", { error: p.error })}</p>}
      {notice && (
        <p className="hint inbox-notice" role="status">
          {notice.text}{" "}
          {notice.open && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => p.open(notice.open!.conversationId, notice.open!.runId)}>{t("inbox.openChat")}</button>}
        </p>
      )}
      {!p.loaded && p.items.length === 0 && <p className="t3-muted hint">{t("common.loading")}</p>}
      {p.loaded && shown.length === 0 && (
        <ViewEmpty>
          <i className="codicon codicon-inbox" aria-hidden="true" />
          <p>{filter === "all" ? t("inbox.empty") : t("inbox.emptyKind")}</p>
        </ViewEmpty>
      )}
      <ul className="inbox-list" aria-label={t("inbox.title")}>
        {shown.map((item) => (
          <li key={item.key}>
            <InboxRow item={item} where={inboxWhere(item, p.chats, p.projects)} now={p.now} actions={p} onNotice={setNotice} />
          </li>
        ))}
      </ul>
      </ViewBody>
    </>
  );
}

const PLAN_KIND = { proposed: "planner.inboxProposed", done: "planner.inboxDone", failed: "planner.inboxFailed", paused: "planner.inboxPaused" } as const;
const KIND_ICON: Record<InboxKind, string> = { approval: "shield", question: "question", run: "type-hierarchy-sub", plan: "checklist" };

function InboxRow({ item, where, now, actions, onNotice }: { item: InboxItem; where: ReturnType<typeof inboxWhere>; now?: Date; actions: InboxActions; onNotice: (n: { text: string; open?: { conversationId: string; runId?: string } }) => void }) {
  const t = useT();
  const lang = useLang();
  const kind: Record<InboxKind, string> = { approval: t("inbox.kindApproval"), question: t("inbox.kindQuestion"), run: t("inbox.kindRun"), plan: t("planner.inboxKind") };
  const chat = where.cli ? t("approvals.cliAgent") : where.chat ?? t("inbox.otherChat");
  const open = () => {
    if (item.kind === "run") actions.markSeen([item.run.id]);
    if (item.kind === "plan" && item.plan.kind !== "proposed") actions.markSeen([item.plan.id]);
    actions.open(item.conversationId, item.runId);
  };
  return (
    <article className="inbox-item" data-kind={item.kind} aria-label={`${kind[item.kind]}: ${chat}`}>
      <div className="inbox-meta">
        <i className={`codicon codicon-${KIND_ICON[item.kind]}`} aria-hidden="true" />
        <span className="t3-label">{kind[item.kind]}</span>
        <span className="inbox-where">
          {where.project && <span className="t3-muted">{where.project.name}</span>}
          {where.project && <span className="t3-faint" aria-hidden="true"> / </span>}
          <span>{chat}</span>
        </span>
        <span className="grow" />
        <time className="t3-data t3-faint" dateTime={item.at} title={formatDateTime(item.at, lang)}>{formatRelative(item.at, lang, (now ?? new Date()).getTime())}</time>
        {item.kind === "question" && !("ask" in item) && (
          <button type="button" className="t3-icon-btn" title={t("inbox.moreInSchedules")} aria-label={t("inbox.moreInSchedules")} onClick={actions.openSchedules}>
            <i className="codicon codicon-bell-slash" aria-hidden="true" />
          </button>
        )}
        <button type="button" className="t3-icon-btn" title={t("inbox.openChat")} onClick={open}>
          <i className="codicon codicon-link-external" aria-hidden="true" /><span className="sr-only">{t("inbox.openChat")}</span>
        </button>
      </div>
      <RowBody item={item} inProject={!!where.project} actions={actions} onNotice={onNotice} />
    </article>
  );
}

function RowBody({ item, inProject, actions, onNotice }: { item: InboxItem; inProject: boolean; actions: InboxActions; onNotice: (n: { text: string; open?: { conversationId: string; runId?: string } }) => void }): ReactNode {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(undefined);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (item.kind === "approval") {
    // The chat's own card: the same choices the chat offers for this call, never more.
    return <PermissionCard tool={item.event.payload} inProject={inProject} onDecide={(d, reason) => actions.approve(item.event.payload.requestId, d, reason)} />;
  }

  if (item.kind === "plan") {
    const pl = item.plan;
    const tone = pl.kind === "done" ? "ok" : pl.kind === "failed" ? "err" : "warn";
    return (
      <div className="inbox-body">
        <p className="inbox-text">{pl.title}</p>
        <p className={`t3-status t3-status--${tone}`}>{t(PLAN_KIND[pl.kind], { done: pl.done, total: pl.total })}</p>
        <div className="inbox-actions">
          {pl.kind === "proposed" ? <span className="t3-muted hint">{t("planner.inboxAcceptInChat")}</span> : (
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => actions.markSeen([pl.id])}>
              <i className="codicon codicon-check" aria-hidden="true" /> {t("inbox.markSeen")}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (item.kind === "run") {
    const r = item.run;
    const total = r.finished + r.failed;
    const status = r.status === "cancelled" ? t("inbox.runStopped", { finished: r.finished, total }) : r.status === "failed" ? t("inbox.runNone") : t("inbox.runFinished", { finished: r.finished, total });
    return (
      <div className="inbox-body">
        <p className="inbox-text">{r.agents.length ? t("inbox.subagents", { names: r.agents.join(", ") }) : t("inbox.subagentsCount", { count: total })}</p>
        <p className={`t3-status ${r.status === "finished" && !r.failed ? "t3-status--ok" : r.status === "finished" ? "t3-status--warn" : "t3-status--err"}`}>{status}</p>
        {r.message && <p className="t3-muted hint">{r.message}</p>}
        <div className="inbox-actions">
          <button type="button" className="t3-btn t3-btn--sm" onClick={() => actions.markSeen([r.id])}>
            <i className="codicon codicon-check" aria-hidden="true" /> {t("inbox.markSeen")}
          </button>
        </div>
      </div>
    );
  }

  if ("ask" in item) {
    const a = item.ask.payload;
    return (
      <div className="inbox-body">
        <p className="inbox-asker t3-faint">{t("inbox.asks", { agent: a.via?.label ?? a.agentLabel })}</p>
        <p className="inbox-text">{a.question}</p>
        {a.options?.length ? (
          <div className="inbox-actions" role="group" aria-label={t("inbox.answers")}>
            {a.options.map((o) => <button key={o} type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void act(() => actions.answerAsk(a.questionId, o))}>{o}</button>)}
          </div>
        ) : (
          <p className="t3-muted hint">{t("inbox.answerInChat")}</p>
        )}
        {err && <p className="hint err" role="alert">{err}</p>}
      </div>
    );
  }

  const q = item.question;
  return (
    <div className="inbox-body">
      <p className="inbox-text inbox-text--long">{q.text}</p>
      <div className="inbox-actions" role="group" aria-label={t("inbox.answers")}>
        {q.choices.map((c) => (
          <button
            key={c.id} type="button" className="t3-btn t3-btn--sm" disabled={busy}
            title={c.followUp ? t("sched.choiceStartsChat") : c.mute ? t("sched.choiceMutes", { count: c.mute.days }) : t("sched.choiceRecords")}
            onClick={() => void act(async () => {
              const r = await actions.answerQuestion(q, c.id);
              if (r.followUp?.error) onNotice({ text: t("sched.followUpFailed", { error: r.followUp.error }) });
              else if (r.followUp) onNotice({ text: t("inbox.followUpStarted"), open: { conversationId: r.followUp.conversationId, ...(r.followUp.runId ? { runId: r.followUp.runId } : {}) } });
            })}
          >
            {c.followUp && <i className="codicon codicon-comment-discussion" aria-hidden="true" />} {c.label}
          </button>
        ))}
      </div>
      {err && <p className="hint err" role="alert">{err}</p>}
    </div>
  );
}

export function InboxView() {
  const t = useT();
  const app = useAppState();
  const inbox = useInbox();
  const [filter, setFilter] = useState<Filter>("all");
  const open = (conversationId: string, runId?: string) => {
    const projectId = inbox.chats.get(conversationId)?.projectId;
    if (projectId && projectId !== app.projectId) app.setProjectId(projectId);
    app.openChatAt(conversationId, runId);
  };
  return (
    <ViewShell view="inbox" label={t("inbox.title")} className="inbox-view" side={<InboxFilters counts={inbox.counts} filter={filter} onFilter={setFilter} />}>
      <InboxList
        filter={filter} items={inbox.items} counts={inbox.counts} chats={inbox.chats} projects={app.projects} loaded={inbox.loaded} {...(inbox.error ? { error: inbox.error } : {})}
        approve={inbox.approve} answerAsk={inbox.answerAsk} answerQuestion={inbox.answerQuestion} markSeen={inbox.markSeen}
        open={open} openSchedules={() => app.setView("schedules")}
      />
    </ViewShell>
  );
}
