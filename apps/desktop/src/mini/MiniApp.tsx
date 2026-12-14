/**
 * The mini chat window (roadmap/tasks.md MW1): one chat shrunk to a small window that moves
 * anywhere on the screen. It has no title bar (the owner's call, 2026-12-12) and is kept as plain as
 * it can be (2026-12-13): a thin glass rim holds two cards. The left card (the chat's name, what it
 * waits on, the steps and a count of what is left) drags the window; its one button, Expand (the
 * design system's "expand" icon on a grey pill), opens the chat in the main window again. There is no close button, see
 * src-tauri/src/mini.rs. The right card is the chat itself (messages, approvals and a pill composer
 * whose round Send is the window's one cyan accent).
 */
import type { Conversation, PlanStepState } from "@t3lab/protocol";
import { useEffect, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { miniProgress, type MiniState } from "../core/miniProgress";
import { expandChat, prepareDrag, startDrag } from "../core/miniWindow";
import { applyTheme, loadTheme } from "../core/theme";
import { emptyThread, reduceThread, type ThreadState } from "../core/thread";
import { CoreContext, OpenChatContext, useCore, useCoreConnection } from "../core/useCore";
import { formatDuration, setLanguagePref, setWrittenLang, useT, type MessageKey } from "../i18n";
import { lastWrittenLang } from "../core/writtenLang";
import { RemoteChat } from "../remote/RemoteChat";
import { StepLine } from "../views/RunSteps";
import { T3Icon } from "./T3Icon";

const STATE: Record<MiniState, [string, MessageKey]> = {
  idle: ["t3-status--ring", "mini.stateIdle"],
  running: ["t3-status--run", "mini.stateRunning"],
  asking: ["t3-status--warn", "mini.stateAsking"],
  question: ["t3-status--warn", "mini.stateQuestion"],
  failed: ["t3-status--err", "mini.stateFailed"],
  done: ["t3-status--ok", "mini.stateDone"],
};

const PLAN_STEP: Record<PlanStepState, string> = {
  todo: "t3-status--ring",
  running: "t3-status--run",
  done: "t3-status--ok",
  failed: "t3-status--err",
  skipped: "t3-status--ring",
};

/** Controls keep their clicks; anywhere else in the left pane drags the window. */
const NO_DRAG = "button, a, input, textarea, select, summary, label, [role='button'], [contenteditable='true']";

function dragFrom(e: ReactPointerEvent<HTMLElement>) {
  if (e.button !== 0 || (e.target as Element).closest(NO_DRAG)) return;
  e.preventDefault();
  startDrag();
}

/** Seconds since `from`, ticking while it is set. */
function useElapsed(from: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (from === undefined) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [from]);
  return from === undefined ? undefined : Math.max(0, now - from);
}

/** The left card: the chat's name, what it waits on now, the steps of its latest run (or its plan) and how many are left. */
function ProgressPane({ conversationId, head }: { conversationId: string; head: ReactNode }) {
  const t = useT();
  const core = useCore();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  useEffect(() => {
    setThread(emptyThread);
    let off: (() => void) | undefined;
    let live = true;
    core.watchChat(conversationId, (e) => setThread((s) => reduceThread(s, e))).then((stop) => (live ? (off = stop) : stop()), () => {});
    return () => {
      live = false;
      off?.();
    };
  }, [core, conversationId]);
  // On the "system" language the window speaks the language the user writes in this chat.
  const writing = lastWrittenLang(thread.messages);
  useEffect(() => void setWrittenLang(writing).catch(() => {}), [writing]);
  const p = miniProgress(thread);
  const running = p.state === "running";
  const elapsed = useElapsed(running ? p.startedAt : undefined);
  const [cls, label] = STATE[p.state];
  const [done, total] = p.plan ? [p.plan.done, p.plan.total] : [p.ended, p.steps.length];
  return (
    <section className="mini-progress" aria-label={t("mini.progress")} onPointerDown={dragFrom}>
      {head}
      <p className="mini-state">
        <span className={`t3-status ${cls}`}>{t(label)}</span>
        {elapsed !== undefined && <span className="t3-faint t3-data">{formatDuration(elapsed)}</span>}
      </p>
      {p.plan ? (
        <ol className="mini-plan mini-tree" aria-label={t("mini.plan")}>
          {p.plan.steps.map((s) => (
            <li key={s.id} className="mini-plan-step">
              <span className={`t3-status ${PLAN_STEP[s.state]}`} aria-hidden="true" />
              <span className="mini-plan-title">{s.title}</span>
            </li>
          ))}
        </ol>
      ) : p.steps.length ? (
        <ol className="steps-list mini-steps mini-tree" aria-label={t("mini.tasks")}>
          {p.steps.map((s) => <StepLine key={s.callId} tool={s} running={running} />)}
        </ol>
      ) : (
        <p className="t3-muted mini-empty">{t("mini.noTasks")}</p>
      )}
      {total > 0 && (
        <p className="mini-foot">
          <span className={`mini-ring${done >= total ? " mini-ring--done" : ""}`} style={{ "--p": done / total } as CSSProperties} aria-hidden="true" />
          <span>{done >= total ? t("mini.allDone", { total }) : t("mini.left", { left: total - done, total })}</span>
        </p>
      )}
    </section>
  );
}

export function MiniApp({ conversationId }: { conversationId: string }) {
  const t = useT();
  const { client, state, error } = useCoreConnection();
  const [conv, setConv] = useState<Conversation>();
  useEffect(() => {
    const theme = loadTheme();
    applyTheme(theme);
    if (theme !== "system" || typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // The UI language set in the app (Settings → Language, kept by the Core): read on open and each time the window gets focus.
  useEffect(() => {
    if (!client || state !== "open") return;
    const read = () => void client.call("ui.settings", {}).then((s) => setLanguagePref(s.language, { remember: false }), () => {});
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [client, state]);
  useEffect(() => {
    if (!client || state !== "open") return;
    client.call("conversation.list", {}).then((l) => setConv(l.find((c) => c.id === conversationId)), () => {});
  }, [client, state, conversationId]);
  const title = conv?.title || t("mini.untitled");
  useEffect(() => {
    document.title = title;
  }, [title]);
  // A chat opened from inside this one (a team member, a handoff) opens in the main window.
  const open: [string | undefined, (id: string | undefined) => void] = [conversationId, () => void expandChat()];
  useEffect(prepareDrag, []);
  const head = (
    <div className="mini-top">
      <h1 className="mini-title" title={title}>{title}</h1>
      <button type="button" className="mini-expand" title={t("mini.expand")} aria-label={t("mini.expand")} onClick={() => void expandChat()}>
        <T3Icon name="expand" />
      </button>
    </div>
  );
  return (
    <div className="mini">
      {client ? (
        <CoreContext.Provider value={client}>
          <OpenChatContext.Provider value={open}>
            <ProgressPane conversationId={conversationId} head={head} />
            <div className="mini-chat">
              {state !== "open" && (
                <p className={`t3-status mini-conn ${state === "connecting" ? "t3-status--warn" : "t3-status--err"}`}>
                  {error ? t("startup.coreTitle") : state === "connecting" ? t("app.coreConnecting") : t("app.coreRetrying")}
                </p>
              )}
              <RemoteChat conversationId={conversationId} scopes={["read", "approve", "send"]} compact />
            </div>
          </OpenChatContext.Provider>
        </CoreContext.Provider>
      ) : (
        <section className="mini-progress" onPointerDown={dragFrom}>
          {head}
          <p className="t3-muted mini-empty">{error ?? t("app.coreConnecting")}</p>
        </section>
      )}
    </div>
  );
}
