import type { DrawingRef, RunSummary } from "@t3lab/protocol";
import { useState } from "react";
import type { TimelineSpan } from "@t3lab/protocol";
import { axisTicks, fmtDuration, fmtTokens, RUN_STATUS, SPAN_STATUS, spanRowLabel, summaryRows, timelineRows } from "../core/runView";
import { ExportButtons } from "./IssueExport";

const BAR: Record<TimelineSpan["lane"], string> = { model: "", tool: "tl-bar--tool", approval: "tl-bar--approval", delegate: "tl-bar--delegate", question: "tl-bar--question", pipeline: "tl-bar--delegate", parallel: "tl-bar--parallel", judge: "tl-bar--judge" };

/** The run timeline: one row per actor with bars by duration, and a table with the same data. */
function RunTimeline({ s }: { s: RunSummary }) {
  const total = Math.max(s.wallMs, ...s.timeline.map((t) => t.endMs), 1);
  const ticks = axisTicks(total);
  const pct = (v: number) => `${(v / total) * 100}%`;
  // The run's own lanes, then one nested lane per delegate (Hub, 5.4).
  const rows = timelineRows(s.timeline);
  const modelCls = (t: TimelineSpan) => (t.depth || s.actor.kind !== "model" ? "tl-bar--agent" : "tl-bar--model");
  return (
    <div className="tl">
      <div className="tl-chart" role="img" aria-label="Run timeline. The table below has the same data.">
        {rows.map((l) => (
          <div key={l.key} className={`tl-lane${l.depth ? " tl-lane--nested" : ""}`} style={l.depth ? { paddingLeft: `${(l.depth - 1) * 12}px` } : undefined}>
            <span className="t3-label tl-lane-label" title={l.depth ? `${l.label}: the delegate's own run` : l.label}>{l.depth ? `↳ ${l.label}` : l.label}</span>
            <div className="tl-track">
              {l.spans.map((t, i) => (
                <span
                  key={i}
                  className={`tl-bar ${t.lane === "model" ? modelCls(t) : BAR[t.lane]} tl-bar--${t.status}`}
                  style={{ left: pct(t.startMs), width: pct(t.endMs - t.startMs) }}
                  title={`${t.label}: ${fmtDuration(t.endMs - t.startMs)}, ${SPAN_STATUS[t.status].toLowerCase()}`}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="tl-lane tl-axis">
          <span className="t3-label tl-lane-label">Time</span>
          <div className="tl-track">
            {ticks.map((t) => (
              <span key={t} className="t3-data t3-faint tl-tick" style={{ left: pct(t) }}>{fmtDuration(t)}</span>
            ))}
          </div>
        </div>
      </div>
      <table className="t3-table tl-table">
        <thead>
          <tr>
            <th>Row</th>
            <th>Item</th>
            <th className="n">Start</th>
            <th className="n">Duration</th>
            <th className="n">Tokens</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          {s.timeline.map((t, i) => (
            <tr key={i}>
              <td>{spanRowLabel(t)}</td>
              <td className="t3-data">{t.label}</td>
              <td className="n">{fmtDuration(t.startMs)}</td>
              <td className="n">{fmtDuration(t.endMs - t.startMs)}</td>
              <td className="n">{t.tokensIn !== undefined || t.tokensOut !== undefined ? `${fmtTokens(t.tokensIn ?? 0)} in, ${fmtTokens(t.tokensOut ?? 0)} out` : ""}</td>
              <td>{SPAN_STATUS[t.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The summary card at the end of a run (screen 2): quiet label / value rows, sources, timeline on request. */
export function RunSummaryCard({ summary: s, onOpenRef, onReview, onOpenSource, exportable = true }: { summary: RunSummary; onOpenRef: (r: DrawingRef) => void; onReview?: (changeSetId: string) => void; onOpenSource?: (src: RunSummary["sources"][number]) => void; /** Export issue buttons per change set (needs the Core). */ exportable?: boolean }) {
  const [open, setOpen] = useState(false);
  const [cls, label] = RUN_STATUS[s.status];
  const rows = summaryRows(s);
  const sheets = s.sources.slice(0, 8);
  return (
    <section className="run-sum" aria-label="Run summary">
      <div className="run-sum-head">
        <span className="t3-label">Run summary</span>
        <span className={`t3-status ${cls}`}>{label}</span>
        <span className="grow" />
        {s.timeline.length > 0 && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
            <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
            Timeline
          </button>
        )}
      </div>
      <dl className="run-kv">
        {rows.map((r, i) => (
          <div key={`${r.label}:${r.changeSetId ?? i}`} className="run-kv-row">
            <dt className="t3-label">{rows[i - 1]?.label === r.label && r.changeSetId ? "" : r.label}</dt>
            <dd>
              <span className={r.label === "Run guard" || r.label === "Error" || r.check ? "" : "t3-data"}>{r.value}</span>
              {r.changeSetId && !r.check && onReview && (
                <button className={`t3-btn t3-btn--sm run-kv-action${r.open ? "" : " t3-btn--ghost"}`} onClick={() => onReview(r.changeSetId!)}>{r.open ? "Review" : "Details"}</button>
              )}
            </dd>
          </div>
        ))}
        {s.tools.byTool.length > 1 && (
          <div className="run-kv-row">
            <dt className="t3-label">By tool</dt>
            <dd className="t3-data t3-faint">{s.tools.byTool.map((t) => `${t.server ? `${t.server}.` : ""}${t.name} ${t.calls}`).join(", ")}</dd>
          </div>
        )}
        {sheets.length > 0 && (
          <div className="run-kv-row">
            <dt className="t3-label">Sources</dt>
            <dd className="refs run-sources">
              {sheets.map((r) => (
                // Word, Excel, text and web passages (page 0) open their passages, not the sheet viewer.
                <button key={`${r.kind}:${r.ref.path}:${r.ref.page}:${r.cite?.chunkId ?? ""}`} className="t3-btn t3-btn--sm ref-btn" title={r.cite ? `[${r.cite.n}] ${r.cite.kind === "web" ? (r.cite.url ?? r.ref.path) : r.ref.path}` : `${r.ref.path}, page ${r.ref.page}`}
                  disabled={!!r.cite && !onOpenSource} onClick={() => (r.cite ? onOpenSource?.(r) : onOpenRef(r.ref))}>
                  <i className={`codicon ${r.kind === "sheet" ? "codicon-file-pdf" : r.cite?.kind === "web" ? "codicon-globe" : "codicon-book"}`} aria-hidden="true" />
                  <span className="t3-data">{r.cite ? `[${r.cite.n}] ` : ""}{r.ref.label ?? `Page ${r.ref.page}`}</span>
                </button>
              ))}
              {s.sources.length > sheets.length && <span className="t3-faint t3-data">{s.sources.length - sheets.length} more</span>}
            </dd>
          </div>
        )}
      </dl>
      {exportable && (s.changes?.sets ?? []).map((c) => (
        <ExportButtons key={c.changeSetId} source={{ kind: "changeset", id: c.changeSetId }} label={`Export issues${s.changes!.sets.length > 1 ? `: ${c.name ?? "files"}` : ""}`} />
      ))}
      {open && <RunTimeline s={s} />}
    </section>
  );
}
