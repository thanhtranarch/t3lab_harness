import type { BusEvent } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { fmtDuration } from "../core/runView";
import { emptyThread, reduceThread, type ThreadDelegation, type ThreadQuestion, type ThreadState, type ThreadTool } from "../core/thread";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { T3Icon } from "./T3Icon";
import { DOT } from "./Dots";

const STATE: Record<ThreadDelegation["status"], [string, MessageKey]> = {
  running: ["t3-status--run", "hub.working"],
  finished: ["t3-status--ok", "hub.answered"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "common.stopped"],
};

/**
 * "Asked <agent>: <task>" (Hub, 5.4): the delegate's live state; open it to follow the
 * delegate's messages, or open its chat. Its events also feed the run summary's nested lane.
 */
export function DelegateRow({ delegation: d, tool, onOpenChat, onChildEvents }: { delegation: ThreadDelegation; tool: ThreadTool; onOpenChat: (conversationId: string) => void; onChildEvents: (conversationId: string, evs: BusEvent[]) => void }) {
  const t = useT();
  const core = useCore();
  const [open, setOpen] = useState(false);
  const [child, setChild] = useState<ThreadState>(emptyThread);
  const [cls, label] = STATE[d.status];

  // The child's chat, live while the row is open or the delegate works.
  const follow = open || d.status === "running";
  useEffect(() => {
    if (!follow) return;
    let state = emptyThread;
    const off = core.onEvent((e) => {
      if (e.conversationId !== d.childConversationId) return;
      state = reduceThread(state, e);
      setChild(state);
    });
    void core.subscribe(d.childConversationId).catch(() => {});
    return () => {
      off();
      void core.unsubscribe(d.childConversationId).catch(() => {});
    };
  }, [core, follow, d.childConversationId]);

  // Once the delegate returned, its stored events give the nested lane of the run summary.
  useEffect(() => {
    if (d.status === "running") return;
    let live = true;
    core.call("conversation.events", { conversationId: d.childConversationId, afterSeq: 0 }).then((evs) => live && onChildEvents(d.childConversationId, evs), () => {});
    return () => {
      live = false;
    };
  }, [core, d.status, d.childConversationId, onChildEvents]);

  const shown = child.messages.filter((m) => m.text || m.toolCallIds?.length);
  const live = [...child.messages].reverse().find((m) => m.role === "assistant" && m.streaming);
  return (
    <details className="tool-row delegate-row" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className={`t3-status ${cls}`} aria-hidden="true" />
        <T3Icon name="team" />
        <span className="delegate-title">{t.rich("hub.askedTask", { agent: <b>{d.label}</b>, task: <span className="t3-muted">{d.task}</span> })}</span>
        <span className="grow" />
        <span className="t3-faint tool-state">{label}{tool.durationMs !== undefined && d.status !== "running" ? `${DOT}${fmtDuration(tool.durationMs)}` : ""}</span>
      </summary>
      <div className="tool-body delegate-body">
        {d.status === "running" && live && <p className="t3-faint delegate-live">{live.text.slice(-160) || t("hub.thinking")}</p>}
        {shown.length === 0 && <p className="t3-faint">{t("hub.noMessages")}</p>}
        {shown.map((m) => (
          <div key={m.id} className={`delegate-msg delegate-msg--${m.role}`}>
            <span className="t3-label">{m.role === "user" ? t("hub.task") : (m.who ?? d.label)}</span>
            {m.text && <p>{m.text}</p>}
            {m.toolCallIds?.map((id) => child.tools[id] && (
              <div key={id} className="t3-data t3-faint delegate-tool">{child.tools[id]!.server ? `${child.tools[id]!.server}${DOT}` : ""}{child.tools[id]!.name} — {child.tools[id]!.status}</div>
            ))}
          </div>
        ))}
        {d.summary && (
          <p className="t3-data t3-faint">
            {t("chat.turns", { count: d.summary.turns })}, {t("hub.toolCalls", { count: d.summary.toolCalls })}
            {d.summary.changes ? `, ${t("hub.inChangeSet", { n: d.summary.changes })}` : ""}
            {d.summary.endMessage ? `${DOT}${d.summary.endMessage}` : ""}
          </p>
        )}
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm" onClick={() => onOpenChat(d.childConversationId)}>
            <i className="codicon codicon-link-external" aria-hidden="true" /> {t("hub.openChatOf", { name: d.label })}
          </button>
        </div>
      </div>
    </details>
  );
}

/**
 * An agent's ask_user question (Hub, 5.4). One primary button, Answer; suggested answers
 * are ordinary buttons. Answering never approves anything: approvals have their own card.
 */
export function QuestionCard({ question: q, onAnswer }: { question: ThreadQuestion; onAnswer: (answer: string) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const send = (a: string) => a.trim() && onAnswer(a.trim());
  return (
    <section className="question t3-card" role="dialog" aria-labelledby={`q-${q.questionId}`}>
      <div className="perm-head">
        <span className="t3-label">{t("hub.questionFrom", { agent: q.agentLabel })}</span>
        {q.via && <span className="t3-tag tag-via">{t("chat.via", { name: q.via })}</span>}
      </div>
      <p id={`q-${q.questionId}`} className="perm-title">{q.question}</p>
      {q.options.length > 0 && (
        <div className="question-options">
          {q.options.map((o) => (
            <button key={o} className="t3-btn t3-btn--sm" onClick={() => send(o)}>{o}</button>
          ))}
        </div>
      )}
      <label className="sr-only" htmlFor={`qa-${q.questionId}`}>{t("hub.yourAnswer")}</label>
      <textarea id={`qa-${q.questionId}`} className="t3-textarea" rows={2} value={text} placeholder={q.options.length ? t("hub.orType") : t("hub.typeAnswer")}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!text.trim()} onClick={() => send(text)}>{t("hub.answer")}</button>
        <span className="t3-faint hint">{t("hub.waits")}</span>
      </div>
    </section>
  );
}
