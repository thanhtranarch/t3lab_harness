/**
 * The mini chat window (roadmap/tasks.md MW1): one chat shrunk to a small window that moves
 * anywhere on the screen. Its header drags it and has one button, Expand, which opens the chat in
 * the main window again (there is no close button, see src-tauri/src/mini.rs). Below, two panes:
 * progress and tasks on the left, the chat itself (messages, approvals, composer) on the right.
 */
import type { Conversation, PlanStepState } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { miniProgress, type MiniState } from "../core/miniProgress";
import { expandChat } from "../core/miniWindow";
import { applyTheme, loadTheme } from "../core/theme";
import { emptyThread, reduceThread, type ThreadState } from "../core/thread";
import { CoreContext, OpenChatContext, useCore, useCoreConnection } from "../core/useCore";
import { formatDuration, useT, type MessageKey } from "../i18n";
import { RemoteChat } from "../remote/RemoteChat";
import { LogoMark } from "../views/Brand";
import { StepLine } from "../views/RunSteps";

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

/** The left pane: what the chat waits on now and the steps of its latest run (or its plan). */
function ProgressPane({ conversationId }: { conversationId: string }) {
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
  const p = miniProgress(thread);
  const elapsed = useElapsed(p.state === "running" ? p.startedAt : undefined);
  const [cls, label] = STATE[p.state];
  return (
    <section className="mini-progress" aria-label={t("mini.progress")}>
      <div className="mini-state">
        <span className={`t3-status ${cls}`}>{t(label)}</span>
        {elapsed !== undefined && <span className="t3-faint t3-data">{formatDuration(elapsed)}</span>}
      </div>
      {p.plan ? (
        <>
          <h2 className="mini-pane-title">
            {t("mini.plan")} <span className="t3-faint t3-data">{t("mini.count", { done: p.plan.done, total: p.plan.total })}</span>
          </h2>
          <ol className="mini-plan">
            {p.plan.steps.map((s) => (
              <li key={s.id} className="mini-plan-step">
                <span className={`t3-status ${PLAN_STEP[s.state]}`} aria-hidden="true" />
                <span className="mini-plan-title">{s.title}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <h2 className="mini-pane-title">
            {t("mini.tasks")} {p.steps.length > 0 && <span className="t3-faint t3-data">{t("mini.count", { done: p.ended, total: p.steps.length })}</span>}
          </h2>
          {p.steps.length ? (
            <ol className="steps-list mini-steps">
              {p.steps.map((s) => <StepLine key={s.callId} tool={s} running={p.state === "running"} />)}
            </ol>
          ) : (
            <p className="t3-muted mini-empty">{t("mini.noTasks")}</p>
          )}
        </>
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
  return (
    <div className="mini">
      <header className="mini-head" data-tauri-drag-region>
        <LogoMark />
        <span className="mini-title" data-tauri-drag-region title={title}>{title}</span>
        {state !== "open" && (
          <span className={`t3-status ${state === "connecting" ? "t3-status--warn" : "t3-status--err"}`}>
            {error ? t("startup.coreTitle") : state === "connecting" ? t("app.coreConnecting") : t("app.coreRetrying")}
          </span>
        )}
        <button type="button" className="win-btn mini-expand" title={t("mini.expand")} aria-label={t("mini.expand")} onClick={() => void expandChat()}>
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M6 0.5h3.5V4M9.5 0.5 5.5 4.5M4 9.5H0.5V6M0.5 9.5l4-4" /></svg>
        </button>
      </header>
      {client ? (
        <CoreContext.Provider value={client}>
          <OpenChatContext.Provider value={open}>
            <div className="mini-body">
              <ProgressPane conversationId={conversationId} />
              <div className="mini-chat">
                <RemoteChat conversationId={conversationId} scopes={["read", "approve", "send"]} />
              </div>
            </div>
          </OpenChatContext.Provider>
        </CoreContext.Provider>
      ) : (
        <p className="t3-muted mini-empty">{error ?? t("app.coreConnecting")}</p>
      )}
    </div>
  );
}
