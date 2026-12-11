import { Fragment, useId, useState, type ReactNode } from "react";
import { useActiveInterval } from "../core/viewActive";
import type { ThreadTool } from "../core/thread";
import { GROUP_LABEL, SAY_KEY, STEP_LABEL, clock, failureSummary, groupSteps, kvRows, objectNoun, prettyResult, sayTense, stepChanges, stepFailed, stepOf, stepSay, stepSummary, stepsShown, stepsView, type SayTense, type StepInput, type StepSay, type ToolRowsMode } from "../core/steps";
import { formatDuration, formatNumber, useT, type T } from "../i18n";
import { CopyButton } from "./CopyButton";

const dot = (t: ThreadTool) =>
  t.status === "error" || t.status === "denied" ? "t3-status--err" : t.status === "running" || t.status === "queued" ? "t3-status--run" : t.status === "asking" ? "t3-status--warn" : t.status === "stopped" ? "t3-status--ring" : "t3-status--ok";

/**
 * Opens by height (grid rows 0fr to 1fr over --t3-dur-disclose) while the content fades in
 * (DESIGN.md, Motion: Disclose); reduced motion keeps only the fade. The content mounts on the
 * first open and stays, so closing animates too; while closed it is hidden from focus and readers.
 */
export function Disclose({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return (
    <div id={id} className={`disclose${open ? " disclose--open" : ""}`}>
      <div className="disclose-inner">{seen ? children : null}</div>
    </div>
  );
}

/** Key/value rows: keys in label caps, values in mono (DESIGN.md, Properties card). */
export function KeyValues({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <Fragment key={`${k}:${i}`}>
          <dt className="t3-label">{k}</dt>
          <dd className="t3-data">{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The raw JSON of a call, closed under "Raw". */
export function RawJson({ args, result, name }: { args: unknown; result?: string; name?: string }) {
  const t = useT();
  const json = JSON.stringify(args ?? {}, null, 2);
  return (
    <details className="step-raw">
      <summary className="t3-faint">{t("steps.raw")}</summary>
      <div className="tool-result-head"><span className="t3-label">{t("chat.input")}</span><CopyButton text={json} /></div>
      <pre className="t3-data">{name ? `${name}\n` : ""}{json}</pre>
      {result !== undefined && (
        <>
          <div className="tool-result-head"><span className="t3-label">{t("chat.result")}</span><CopyButton text={result} /></div>
          <pre className="t3-data">{prettyResult(result)}</pre>
        </>
      )}
    </details>
  );
}

/** A step's details: args and result as key/value tables, a text result as it is, the raw JSON under "Raw". */
export function StepDetails({ tool }: { tool: Pick<ThreadTool, "name" | "args" | "result" | "status"> }) {
  const t = useT();
  const args = kvRows(tool.args);
  const result = tool.result !== undefined ? kvRows(tool.result) : undefined;
  const failed = tool.status === "error" || tool.status === "denied";
  return (
    <>
      {args && (
        <>
          <span className="t3-label">{t("chat.input")}</span>
          <KeyValues rows={args} />
        </>
      )}
      {tool.result !== undefined && (
        <>
          <div className="tool-result-head"><span className="t3-label">{failed ? t("chat.message") : t("chat.result")}</span><CopyButton text={tool.result} /></div>
          {result ? <KeyValues rows={result} /> : <pre className="t3-data">{tool.result}</pre>}
        </>
      )}
      <RawJson args={tool.args} {...(tool.result !== undefined ? { result: tool.result } : {})} {...(tool.name ? { name: tool.name } : {})} />
    </>
  );
}

/** The object of a step's sentence: "14 doors" (the count in mono), "doors", "spec.md", "views". */
function sayObject(t: T, say: StepSay): ReactNode {
  const name = say.category ?? say.what;
  if (say.count !== undefined) {
    const object = name ? objectNoun(name, say.count, t.lang) : t("steps.elements", { count: say.count });
    return t.rich("steps.countOf", { n: <span className="t3-data">{formatNumber(say.count, t.lang)}</span>, object });
  }
  if (!name) return "";
  if (say.code) return <span className="t3-data">{name}</span>;
  return say.category ? objectNoun(name, undefined, t.lang) : name;
}

/** A step's sentence in words, in a tense: "Read 14 doors in Revit 2", "Edits 6 elements in Revit". */
export function saySentence(t: T, say: StepSay, tense: SayTense): ReactNode {
  const action = t.rich(SAY_KEY[say.verb][tense], { what: sayObject(t, say) });
  return say.where ? t.rich("steps.inWhere", { action, where: say.where }) : action;
}

/**
 * What a step did in one plain sentence (core/steps.ts stepSay). A step the builder cannot put in
 * a sentence keeps its kind's label and target ("Installing a Python package ezdxf").
 */
export function StepSentence({ tool, tense, shimmer }: { tool: StepInput; tense?: SayTense; shimmer?: boolean }) {
  const t = useT();
  const say = stepSay(tool);
  const cls = `step-say${shimmer ? " t3-shimmer" : ""}`;
  if (say) return <span className={cls}>{saySentence(t, say, tense ?? sayTense(tool.status))}</span>;
  const s = stepOf(tool);
  return (
    <span className={cls}>
      {t(STEP_LABEL[s.kind])}
      {s.target && <span className="t3-data t3-faint"> {s.target}</span>}
    </span>
  );
}

/**
 * One step as a 32 px row: a status dot, what it did in one sentence and the time it took. A
 * failed step says why on one line under it. The row opens (180 ms) to the args and the result as
 * key/value tables, with the raw JSON under "Raw". `state` overrides the dot and adds a status word
 * (the chat's own tool rows: "Staged", "Denied"); `children` go first in the details.
 */
export function StepLine({ tool, as: Tag = "li", className = "", state, running = true, children }: { tool: ThreadTool; as?: "li" | "div"; className?: string; state?: { cls: string; label?: string }; running?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const why = stepFailed(tool) ? failureSummary(tool.result) : "";
  return (
    <Tag className={`step${className ? ` ${className}` : ""}`}>
      <button type="button" className="step-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen((x) => !x)}>
        <span className={`t3-status ${state?.cls ?? dot(tool)}`} aria-hidden="true" />
        <StepSentence tool={tool} shimmer={running && tool.status === "running"} />
        <span className="grow" />
        {state?.label && <span className="t3-faint step-state">{state.label}</span>}
        {!!tool.durationMs && tool.status !== "denied" && <span className="t3-faint t3-data step-time">{formatDuration(tool.durationMs)}</span>}
      </button>
      {why && <p className="step-fix" title={why}>{why}</p>}
      <Disclose open={open} id={id}>
        <div className="step-details">
          {children}
          <StepDetails tool={tool} />
        </div>
      </Disclose>
    </Tag>
  );
}

/** Consecutive steps of one kind as one row that opens to them: "Called Revit 3 times, 1 edit". */
function StepGroupRow({ tools, label, running }: { tools: ThreadTool[]; label: string; running: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = useId();
  const edits = tools.filter(stepChanges).length;
  const cls = tools.some(stepFailed) ? "t3-status--err" : tools.some((x) => x.status === "running") ? "t3-status--run" : "t3-status--ok";
  return (
    <li className="step-group">
      <button type="button" className="step-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen((x) => !x)}>
        <span className={`t3-status ${cls}`} aria-hidden="true" />
        <span className={`step-say${running && tools.some((x) => x.status === "running") ? " t3-shimmer" : ""}`}>{[label, edits ? t("steps.edits", { count: edits }) : ""].filter(Boolean).join(", ")}</span>
        <span className="grow" />
        <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
      </button>
      <Disclose open={open} id={id}>
        <ol className="steps-list steps-list--nested">{tools.map((x) => <StepLine key={x.callId} tool={x} running={running} />)}</ol>
      </Disclose>
    </li>
  );
}

/**
 * A run's tool calls as one progress line: while it runs, "Working, 17 steps, 1:42" and the step
 * now running in plain words; when it ends, "17 steps, 2 edits, 1 failed, 3:05". Opens to the
 * steps, with consecutive steps of the same kind grouped ("Ran 6 commands").
 */
export function RunSteps({ tools, running, startedAt, wallMs, mode = "all" }: { tools: ThreadTool[]; running: boolean; startedAt?: number; wallMs?: number; mode?: ToolRowsMode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const listId = useId();
  useActiveInterval(() => setNow(Date.now()), 1000, !!running);
  const sum = stepSummary(tools);
  const elapsed = running && startedAt ? now - startedAt : wallMs;
  const view = stepsView(tools, running, mode);
  if (view.kind === "quiet") {
    // Tool rows "failed" or "none" (Settings): one "Working…" line while the run works, and in
    // "failed" the failed steps as rows; nothing else.
    if (!stepsShown(view)) return null;
    return (
      <section className="steps steps--quiet" aria-label={t("steps.aria")}>
        {view.working && (
          <div className="steps-head steps-head--static" role="status">
            <span className="t3-status t3-status--run" aria-hidden="true" />
            <span className="steps-title t3-shimmer">{t("steps.workingQuiet")}</span>
            <span className="grow" />
            {!!elapsed && <span className="t3-faint t3-data step-time">{clock(elapsed)}</span>}
          </div>
        )}
        {view.failed.length > 0 && <ol className="steps-list">{view.failed.map((x) => <StepLine key={x.callId} tool={x} running={running} />)}</ol>}
      </section>
    );
  }
  const facts = [t("steps.count", { count: sum.total }), sum.edits ? t("steps.edits", { count: sum.edits }) : "", sum.failed ? t("steps.failed", { count: sum.failed }) : "", elapsed ? clock(elapsed) : ""].filter(Boolean).join(", ");
  return (
    <section className={`steps${running ? " steps--running" : ""}`} aria-label={t("steps.aria")}>
      <button type="button" className="steps-head" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((x) => !x)}>
        <span className={`t3-status ${running ? "t3-status--run" : sum.failed ? "t3-status--warn" : "t3-status--ok"}`} aria-hidden="true" />
        <span className="steps-title">{running ? t("steps.working", { facts }) : facts}</span>
        {running && sum.current && <span className="steps-now t3-shimmer"><StepSentence tool={sum.current} /></span>}
        <span className="grow" />
        <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
      </button>
      <Disclose open={open} id={listId}>
        <ol className="steps-list">
          {groupSteps(tools).map((g, i) =>
            g.tools.length > 1
              ? <StepGroupRow key={i} tools={g.tools} label={t(GROUP_LABEL[g.kind], { count: g.tools.length })} running={running} />
              : <StepLine key={g.tools[0]!.callId} tool={g.tools[0]!} running={running} />,
          )}
        </ol>
      </Disclose>
    </section>
  );
}
