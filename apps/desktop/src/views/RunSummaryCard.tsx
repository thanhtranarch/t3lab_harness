import type { DrawingRef, RunSummary } from "@t3lab/protocol";
import { useState } from "react";
import type { TimelineSpan } from "@t3lab/protocol";
import { axisTicks, fmtDuration, fmtTokens, RUN_STATUS, SPAN_STATUS, spanRowLabel, summaryRows, timelineRows } from "../core/runView";
import { ExportButtons } from "./IssueExport";
import { localSpanLabel } from "../i18n/flow";
import { useT } from "../i18n";

const BAR: Record<TimelineSpan["lane"], string> = { model: "", tool: "tl-bar--tool", approval: "tl-bar--approval", delegate: "tl-bar--delegate", question: "tl-bar--question", pipeline: "tl-bar--delegate", parallel: "tl-bar--parallel", judge: "tl-bar--judge", group: "tl-bar--parallel", moderator: "tl-bar--judge" };

/** The run timeline: one row per actor with bars by duration, and a table with the same data. */
function RunTimeline({ s }: { s: RunSummary }) {
  const t = useT();
  const total = Math.max(s.wallMs, ...s.timeline.map((t) => t.endMs), 1);
  const ticks = axisTicks(total);
  const pct = (v: number) => `${(v / total) * 100}%`;
  // The run's own lanes, then one nested lane per delegate (Hub, 5.4).
  const rows = timelineRows(s.timeline);
  const modelCls = (t: TimelineSpan) => (t.depth || s.actor.kind !== "model" ? "tl-bar--agent" : "tl-bar--model");
  return (
    <div className="tl">
      <div className="tl-chart" role="img" aria-label={t("summary.timelineAria")}>
        {rows.map((l) => (
          <div key={l.key} className={`tl-lane${l.depth ? " tl-lane--nested" : ""}`} style={l.depth ? { paddingLeft: `${(l.depth - 1) * 12}px` } : undefined}>
            <span className="t3-label tl-lane-label" title={l.depth ? t("summary.delegateRun", { label: l.label }) : l.label}>{l.depth ? `↳ ${l.label}` : l.label}</span>
            <div className="tl-track">
              {l.spans.map((sp, i) => (
                <span
                  key={i}
                  className={`tl-bar ${sp.lane === "model" ? modelCls(sp) : BAR[sp.lane]} tl-bar--${sp.status}`}
                  style={{ left: pct(sp.startMs), width: pct(sp.endMs - sp.startMs) }}
                  title={`${localSpanLabel(sp.label)}: ${fmtDuration(sp.endMs - sp.startMs)}, ${t(SPAN_STATUS[sp.status]).toLowerCase()}`}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="tl-lane tl-axis">
          <span className="t3-label tl-lane-label">{t("run.time")}</span>
          <div className="tl-track">
            {ticks.map((tick) => (
              <span key={tick} className="t3-data t3-faint tl-tick" style={{ left: pct(tick) }}>{fmtDuration(tick)}</span>
            ))}
          </div>
        </div>
      </div>
      <table className="t3-table tl-table">
        <thead>
          <tr>
            <th>{t("summary.row")}</th>
            <th>{t("summary.item")}</th>
            <th className="n">{t("summary.start")}</th>
            <th className="n">{t("summary.duration")}</th>
            <th className="n">{t("summary.tokens")}</th>
            <th>{t("summary.state")}</th>
          </tr>
        </thead>
        <tbody>
          {s.timeline.map((sp, i) => (
            <tr key={i}>
              <td>{spanRowLabel(sp)}</td>
              <td className="t3-data">{localSpanLabel(sp.label)}</td>
              <td className="n">{fmtDuration(sp.startMs)}</td>
              <td className="n">{fmtDuration(sp.endMs - sp.startMs)}</td>
              <td className="n">{sp.tokensIn !== undefined || sp.tokensOut !== undefined ? t("chat.tokensInOut", { in: fmtTokens(sp.tokensIn ?? 0), out: fmtTokens(sp.tokensOut ?? 0) }) : ""}</td>
              <td>{t(SPAN_STATUS[sp.status])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The summary card at the end of a run (screen 2): quiet label / value rows, sources, timeline on request. */
export function RunSummaryCard({ summary: s, onOpenRef, onReview, onOpenSource, exportable = true }: { summary: RunSummary; onOpenRef: (r: DrawingRef) => void; onReview?: (changeSetId: string) => void; onOpenSource?: (src: RunSummary["sources"][number]) => void; /** Export issue buttons per change set (needs the Core). */ exportable?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [cls, labelKey] = RUN_STATUS[s.status];
  const label = t(labelKey);
  const rows = summaryRows(s);
  const sheets = s.sources.slice(0, 8);
  return (
    <section className="run-sum" aria-label={t("summary.title")}>
      <div className="run-sum-head">
        <span className="t3-label">{t("summary.title")}</span>
        <span className={`t3-status ${cls}`}>{label}</span>
        <span className="grow" />
        {s.timeline.length > 0 && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
            <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
            {t("summary.timeline")}
          </button>
        )}
      </div>
      <dl className="run-kv">
        {rows.map((r, i) => (
          <div key={`${r.label}:${r.changeSetId ?? i}`} className="run-kv-row">
            <dt className="t3-label">{rows[i - 1]?.label === r.label && r.changeSetId ? "" : r.label}</dt>
            <dd>
              <span className={r.label === t("run.runGuard") || r.label === t("common.error") || r.check ? "" : "t3-data"}>{r.value}</span>
              {r.changeSetId && !r.check && onReview && (
                <button className={`t3-btn t3-btn--sm run-kv-action${r.open ? "" : " t3-btn--ghost"}`} onClick={() => onReview(r.changeSetId!)}>{r.open ? t("common.review") : t("summary.details")}</button>
              )}
            </dd>
          </div>
        ))}
        {s.tools.byTool.length > 1 && (
          <div className="run-kv-row">
            <dt className="t3-label">{t("summary.byTool")}</dt>
            <dd className="t3-data t3-faint">{s.tools.byTool.map((t) => `${t.server ? `${t.server}.` : ""}${t.name} ${t.calls}`).join(", ")}</dd>
          </div>
        )}
        {sheets.length > 0 && (
          <div className="run-kv-row">
            <dt className="t3-label">{t("summary.sources")}</dt>
            <dd className="refs run-sources">
              {sheets.map((r) => (
                // Word, Excel, text and web passages (page 0) open their passages, not the sheet viewer.
                <button key={`${r.kind}:${r.ref.path}:${r.ref.page}:${r.cite?.chunkId ?? ""}`} className="t3-btn t3-btn--sm ref-btn" title={r.cite ? `[${r.cite.n}] ${r.cite.kind === "web" ? (r.cite.url ?? r.ref.path) : r.ref.path}` : t("chat.refTitle", { path: r.ref.path, page: r.ref.page })}
                  disabled={!!r.cite && !onOpenSource} onClick={() => (r.cite ? onOpenSource?.(r) : onOpenRef(r.ref))}>
                  <i className={`codicon ${r.kind === "sheet" ? "codicon-file-pdf" : r.cite?.kind === "web" ? "codicon-globe" : "codicon-book"}`} aria-hidden="true" />
                  <span className="t3-data">{r.cite ? `[${r.cite.n}] ` : ""}{r.ref.label ?? t("common.page", { page: r.ref.page })}</span>
                </button>
              ))}
              {s.sources.length > sheets.length && <span className="t3-faint t3-data">{t("common.more", { count: s.sources.length - sheets.length })}</span>}
            </dd>
          </div>
        )}
      </dl>
      {exportable && (s.changes?.sets ?? []).map((c) => (
        <ExportButtons key={c.changeSetId} source={{ kind: "changeset", id: c.changeSetId }} label={s.changes!.sets.length > 1 ? t("summary.exportIssuesOf", { name: c.name ?? t("summary.filesWord") }) : t("summary.exportIssues")} />
      ))}
      {open && <RunTimeline s={s} />}
    </section>
  );
}

/**
 * A plain answer: finished, no tools, no changes, no checks, no approvals, no other agents. Its
 * summary is only in the message's Details; nothing is shown under the answer.
 */
export function isPlainRun(s: RunSummary): boolean {
  return s.status === "finished" && s.tools.calls === 0 && !s.changes && s.checks.length === 0 && s.approvals.asked === 0
    && !s.delegations?.length && !s.orchestrations?.length && !s.fallbacks?.length;
}

/**
 * Under an answer that did work: one line ("3 tools, 1 change set to review" with Review), the
 * error when it failed, and the full summary card with the timeline on request.
 */
export function RunSummaryLine({ summary: s, onOpenRef, onReview, onOpenSource }: { summary: RunSummary; onOpenRef: (r: DrawingRef) => void; onReview?: (changeSetId: string) => void; onOpenSource?: (src: RunSummary["sources"][number]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [cls, labelKey] = RUN_STATUS[s.status];
  const sets = s.changes?.sets ?? [];
  const toReview = sets.filter((c) => c.open).length;
  const parts = [
    s.tools.calls ? t("msg.tools", { count: s.tools.calls }) : "",
    toReview ? t("msg.toReview", { count: toReview }) : sets.length ? t("msg.changeSets", { count: sets.length }) : "",
    s.checks.length ? t("msg.checks", { count: s.checks.length }) : "",
    s.delegations.length ? t("msg.agents", { count: s.delegations.length }) : "",
  ].filter(Boolean);
  return (
    <section className="run-line" aria-label={t("summary.title")}>
      <div className="run-line-head">
        <span className={`t3-status ${cls}`}>{s.status === "finished" ? parts.join(", ") || t(labelKey) : t(labelKey)}</span>
        {s.status !== "finished" && parts.length > 0 && <span className="t3-faint">{parts.join(", ")}</span>}
        {toReview > 0 && onReview && s.changes && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onReview(sets.find((c) => c.open)?.changeSetId ?? s.changes!.changeSetId)}>{t("common.review")}</button>
        )}
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
          <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" /> {t("summary.details")}
        </button>
      </div>
      {s.status === "failed" && s.endMessage && <p className="hint err" role="alert">{s.endMessage}</p>}
      {open && <RunSummaryCard summary={s} onOpenRef={onOpenRef} {...(onReview ? { onReview } : {})} {...(onOpenSource ? { onOpenSource } : {})} />}
    </section>
  );
}
