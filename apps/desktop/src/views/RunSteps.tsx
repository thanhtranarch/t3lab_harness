import { useEffect, useState } from "react";
import type { ThreadTool } from "../core/thread";
import { GROUP_LABEL, STEP_LABEL, clock, groupSteps, stepOf, stepSummary } from "../core/steps";
import { formatDuration } from "../i18n";
import { CopyButton } from "./CopyButton";
import { useT } from "../i18n";

const dot = (t: ThreadTool) =>
  t.status === "error" || t.status === "denied" ? "t3-status--err" : t.status === "running" || t.status === "queued" ? "t3-status--run" : t.status === "asking" ? "t3-status--warn" : t.status === "stopped" ? "t3-status--ring" : "t3-status--ok";
const firstLine = (s: string | undefined) => (s ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";

/** One step: what it does in plain words and its target; the raw input and result in Details. */
function StepLine({ tool }: { tool: ThreadTool }) {
  const t = useT();
  const s = stepOf(tool);
  const failed = tool.status === "error" || tool.status === "denied";
  return (
    <li className="step">
      <details>
        <summary>
          <span className={`t3-status ${dot(tool)}`} aria-hidden="true" />
          <span className="step-label">{t(STEP_LABEL[s.kind])}</span>
          {s.target && <span className="t3-data t3-faint step-target">{s.target}</span>}
          {failed && firstLine(tool.result) && <span className="tool-err">{firstLine(tool.result)}</span>}
          <span className="grow" />
          {!!tool.durationMs && <span className="t3-faint t3-data step-time">{formatDuration(tool.durationMs)}</span>}
        </summary>
        <div className="step-details">
          <div className="tool-result-head"><span className="t3-label">{t("chat.input")}</span><CopyButton text={JSON.stringify(tool.args ?? {}, null, 2)} /></div>
          <pre className="t3-data">{tool.name ? `${tool.name}\n` : ""}{JSON.stringify(tool.args ?? {}, null, 2)}</pre>
          {tool.result !== undefined && (
            <>
              <div className="tool-result-head"><span className="t3-label">{failed ? t("chat.message") : t("chat.result")}</span><CopyButton text={tool.result} /></div>
              <pre className="t3-data">{tool.result}</pre>
            </>
          )}
        </div>
      </details>
    </li>
  );
}

/**
 * A run's tool calls as one progress line: while it runs, "Working, 17 steps, 1:42" and the step
 * now running in plain words; when it ends, "17 steps, 1 failed, 3:05". Opens to the steps, with
 * consecutive steps of the same kind grouped ("Ran 6 commands").
 */
export function RunSteps({ tools, running, startedAt, wallMs }: { tools: ThreadTool[]; running: boolean; startedAt?: number; wallMs?: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const sum = stepSummary(tools);
  const elapsed = running && startedAt ? now - startedAt : wallMs;
  const current = sum.current ? stepOf(sum.current) : undefined;
  const facts = [t("steps.count", { count: sum.total }), sum.failed ? t("steps.failed", { count: sum.failed }) : "", elapsed ? clock(elapsed) : ""].filter(Boolean).join(", ");
  return (
    <section className={`steps${running ? " steps--running" : ""}`} aria-label={t("steps.aria")}>
      <button type="button" className="steps-head" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
        <span className={`t3-status ${running ? "t3-status--run" : sum.failed ? "t3-status--warn" : "t3-status--ok"}`} aria-hidden="true" />
        <span className="steps-title">{running ? t("steps.working", { facts }) : facts}</span>
        {running && current && (
          <span className="steps-now">
            {t(STEP_LABEL[current.kind])}{current.target ? <span className="t3-data t3-faint"> {current.target}</span> : null}
          </span>
        )}
        <span className="grow" />
        <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
      </button>
      {open && (
        <ol className="steps-list">
          {groupSteps(tools).map((g, i) =>
            g.tools.length > 1 ? (
              <li key={i} className="step-group">
                <details>
                  <summary>
                    <span className={`t3-status ${g.tools.some((x) => x.status === "error" || x.status === "denied") ? "t3-status--err" : g.tools.some((x) => x.status === "running") ? "t3-status--run" : "t3-status--ok"}`} aria-hidden="true" />
                    <span className="step-label">{t(GROUP_LABEL[g.kind], { count: g.tools.length })}</span>
                  </summary>
                  <ol className="steps-list steps-list--nested">{g.tools.map((x) => <StepLine key={x.callId} tool={x} />)}</ol>
                </details>
              </li>
            ) : (
              <StepLine key={g.tools[0]!.callId} tool={g.tools[0]!} />
            ),
          )}
        </ol>
      )}
    </section>
  );
}
