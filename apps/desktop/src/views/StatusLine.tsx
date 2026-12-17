import { useState, type ReactNode } from "react";
import type { AgentCount, StatusLineState } from "../core/statusLine";
import { useActiveInterval } from "../core/viewActive";
import { useT } from "../i18n";
import { elapsedLabel, errorLine } from "./MessageList";
import { StepSentence } from "./RunSteps";

const DOT: Record<StatusLineState["kind"], string> = {
  idle: "",
  approval: "t3-status--warn",
  question: "t3-status--warn",
  error: "t3-status--err",
  queued: "t3-status--ring",
  running: "t3-status--run",
};

/** Seconds since `since`, ticking while the line is on screen. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useActiveInterval(() => setNow(Date.now()), 1000);
  const secs = Math.max(0, Math.floor((now - since) / 1000));
  return secs >= 2 ? <span className="t3-faint t3-data status-time">{elapsedLabel(secs)}</span> : null;
}

/**
 * One line, 32 px, directly above the composer (W.2.2, CX04): the only `role="status"` of the
 * chat, so a screen reader hears each state once. Hidden when nothing runs or waits.
 */
export function StatusLine({ s, onOpenAgents }: { s: StatusLineState; onOpenAgents?: () => void }) {
  const t = useT();
  const agentsText = (a: AgentCount | undefined) => (a ? (a.waiting ? t("progress.agents", { total: a.total, working: a.working, waiting: a.waiting }) : t("progress.agentsNoWait", { total: a.total, working: a.working })) : "");
  let body: ReactNode = null;
  let since: number | undefined;
  switch (s.kind) {
    case "idle":
      break;
    case "approval":
      body = s.agents ? agentsText(s.agents) : t("progress.approvals", { count: s.count });
      break;
    case "question":
      body = s.agents ? agentsText(s.agents) : t("progress.question");
      break;
    case "error":
      body = <><b>{s.guard ? t("progress.guard") : t("progress.failed")}</b> <span className="t3-muted">{errorLine(s.message)}</span></>;
      break;
    case "queued":
      body = s.agents ? agentsText(s.agents) : t("progress.queued", { server: s.server, ahead: s.ahead });
      since = s.since;
      break;
    case "running": {
      const w = s.what;
      since = s.since;
      body = s.agents ? <span className="t3-shimmer">{agentsText(s.agents)}</span>
        : "tool" in w ? <StepSentence tool={w.tool} shimmer />
        : <span className="t3-shimmer">{"starting" in w ? t("progress.starting", { name: w.starting || t("chat.thisAgent") })
          : "stillRunning" in w ? t("progress.stillRunning", { name: errorLine(w.stillRunning) })
          : "stillWorking" in w ? t("progress.stillWorking", { name: w.stillWorking || t("chat.thisAgent") })
          : "writing" in w ? t("progress.writing") : t("progress.thinking")}</span>;
      if (s.team) body = <>{body}<span className="t3-faint status-team">, {t("progress.members", { count: s.team.working })}</span></>;
      break;
    }
  }
  return (
    <div className={`status-line${s.kind === "idle" ? " status-line--idle" : ""}`} role="status" aria-live="polite" aria-label={t("progress.label")}>
      {s.kind !== "idle" && (
        <>
          <span className={`t3-status ${DOT[s.kind]}`} aria-hidden="true" />
          <span className="status-text">{body}</span>
          <span className="grow" />
          {since !== undefined && <Elapsed since={since} />}
          {"agents" in s && s.agents && onOpenAgents && (
            <button type="button" className="t3-icon-btn status-open" aria-label={t("progress.openLanes")} title={t("progress.openLanes")} onClick={onOpenAgents}>
              <i className="codicon codicon-chevron-down" aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </div>
  );
}
