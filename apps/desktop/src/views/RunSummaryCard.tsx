import { lazyPart } from "../core/lazyPreload";
import type { DrawingRef, RunArtifact, RunAutoApproval, RunSummary } from "@t3lab/protocol";
import { createContext, useContext, useState } from "react";
import type { TimelineSpan } from "@t3lab/protocol";
import { axisTicks, fmtDuration, fmtTokens, RUN_STATUS, SPAN_STATUS, spanRowLabel, summaryRows, timelineRows } from "../core/runView";
import { localSpanLabel } from "../i18n/flow";
import { useT } from "../i18n";
import { Glyph } from "./T3Icon";

const ExportButtons = lazyPart(() => import("./IssueExport").then((m) => m.ExportButtons));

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

/** A call's arguments in one short line. */
const argsLine = (args: unknown): string => {
  const s = JSON.stringify(args ?? {});
  return s.length > 120 ? `${s.slice(0, 119)}…` : s;
};

/** "Ran without asking (N)" (9.3): each call that ran without asking, why, and Undo for file writes. */
function AutoApprovedRow({ items, onUndo }: { items: RunAutoApproval[]; onUndo?: UndoAutoApproval }) {
  const t = useT();
  const [state, setState] = useState<Record<string, "busy" | "done" | string>>({});
  const undo = (a: RunAutoApproval) => {
    if (!a.undo || !onUndo) return;
    setState((x) => ({ ...x, [a.callId]: "busy" }));
    onUndo(a.undo).then(
      () => setState((x) => ({ ...x, [a.callId]: "done" })),
      (e: unknown) => setState((x) => ({ ...x, [a.callId]: e instanceof Error ? e.message : String(e) })),
    );
  };
  return (
    <div className="run-kv-row">
      <dt className="t3-label" title={t("autoApprove.summaryTitle")}>{t("autoApprove.summary", { count: items.length })}</dt>
      <dd>
        <ul className="auto-approved">
          {items.map((a) => {
            const st = state[a.callId];
            return (
              <li key={a.callId}>
                <span className="t3-data">{a.server ? `${a.server}.${a.name}` : a.name}</span> <span className="t3-data t3-faint">{argsLine(a.args)}</span>
                {a.status === "error" && <span className="t3-tag tag-write">{t("common.error")}</span>}
                {a.undo && onUndo && (st === "done"
                  ? <span className="t3-faint">{t("autoApprove.undone")}</span>
                  : <button className="t3-btn t3-btn--sm t3-btn--ghost run-kv-action" disabled={st === "busy"} onClick={() => undo(a)}>{t("autoApprove.undo")}</button>)}
                <div className="t3-faint hint">{a.reason}</div>
                {st && st !== "busy" && st !== "done" && <div className="hint err" role="alert">{t("autoApprove.undoFailed", { error: st })}</div>}
              </li>
            );
          })}
        </ul>
      </dd>
    </div>
  );
}

/** "Artifacts (N)" (roadmap/e-artifacts.md 4.2): each artifact the run made or changed, its version and what was done. */
function ArtifactsRow({ items }: { items: RunArtifact[] }) {
  const t = useT();
  const action: Record<RunArtifact["action"], string> = { created: t("summary.artifactCreated"), updated: t("summary.artifactUpdated"), deleted: t("summary.artifactDeleted") };
  return (
    <div className="run-kv-row">
      <dt className="t3-label">{t("summary.artifacts", { count: items.length })}</dt>
      <dd>
        <ul className="auto-approved">
          {items.map((a) => (
            <li key={a.id}>
              <span>{a.title}</span> <span className="t3-data t3-faint">{a.type} v{a.version}</span> <span className="t3-faint">{action[a.action]}</span>
            </li>
          ))}
        </ul>
      </dd>
    </div>
  );
}

/** Undoes one auto-approved file write (changeset.undo). */
export type UndoAutoApproval = (undo: NonNullable<RunAutoApproval["undo"]>) => Promise<unknown>;

/** The summary card at the end of a run (screen 2): quiet label / value rows, sources, timeline on request. */
export function RunSummaryCard({ summary: s, onOpenRef, onReview, onOpenSource, onUndo, exportable = true }: { summary: RunSummary; onOpenRef: (r: DrawingRef) => void; onReview?: (changeSetId: string) => void; onOpenSource?: (src: RunSummary["sources"][number]) => void; /** Undo of an auto-approved file write. */ onUndo?: UndoAutoApproval; /** Export issue buttons per change set (needs the Core). */ exportable?: boolean }) {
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
        {(s.autoApproved?.length ?? 0) > 0 && <AutoApprovedRow items={s.autoApproved} {...(onUndo ? { onUndo } : {})} />}
        {(s.artifacts?.length ?? 0) > 0 && <ArtifactsRow items={s.artifacts} />}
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
                  <Glyph name={r.kind === "sheet" ? "pdf" : r.cite?.kind === "web" ? "globe" : "knowledge"} />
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
    && !s.delegations?.length && !s.orchestrations?.length && !s.fallbacks?.length && !s.recipe;
}

/** Opens the recipe form filled with a recipe run's inputs; unset where there is no form (replay). */
export const RunAgainContext = createContext<((runId: string, recipeId: string) => void) | undefined>(undefined);

/**
 * Under an answer that did work: one line ("3 tools, 1 change set to review" with Review), the
 * error when it failed, and the full summary card with the timeline on request.
 */
export function RunSummaryLine({ summary: s, onOpenRef, onReview, onOpenSource, onUndo, onSaveRecipe }: { summary: RunSummary; onOpenRef: (r: DrawingRef) => void; onReview?: (changeSetId: string) => void; onOpenSource?: (src: RunSummary["sources"][number]) => void; onUndo?: UndoAutoApproval; onSaveRecipe?: (callId: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [cls, labelKey] = RUN_STATUS[s.status];
  const runAgain = useContext(RunAgainContext);
  const sets = s.changes?.sets ?? [];
  const toReview = sets.filter((c) => c.open).length;
  const parts = [
    s.recipe ? t("msg.recipeRun", { name: s.recipe.title }) : "",
    s.tools.calls ? t("msg.tools", { count: s.tools.calls }) : "",
    toReview ? t("msg.toReview", { count: toReview }) : sets.length ? t("msg.changeSets", { count: sets.length }) : "",
    s.checks.length ? t("msg.checks", { count: s.checks.length }) : "",
    s.delegations.length ? t("msg.agents", { count: s.delegations.length }) : "",
    s.autoApproved?.length ? t("autoApprove.summary", { count: s.autoApproved.length }) : "",
    s.artifacts?.length ? t("summary.artifacts", { count: s.artifacts.length }) : "",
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
        {s.recipeSuggestion && !s.recipe && (
          <span className="t3-chip" title={t("msg.recipeSuggestedTitle", { steps: s.recipeSuggestion.steps.join(" > ") })}>
            <i className="codicon codicon-lightbulb" aria-hidden="true" /> {t("msg.recipeSuggested", { count: s.recipeSuggestion.count })}
          </span>
        )}
        {onSaveRecipe && s.status === "finished" && !s.recipe && s.scripts?.length ? (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("msg.saveRecipeTitle")} onClick={() => onSaveRecipe(s.scripts![s.scripts!.length - 1]!)}>
            <i className="codicon codicon-save" aria-hidden="true" /> {t("msg.saveRecipe")}
          </button>
        ) : null}
        {s.recipe && runAgain && s.status !== "running" && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => runAgain(s.runId, s.recipe!.id)}>
            <i className="codicon codicon-debug-rerun" aria-hidden="true" /> {t("summary.runAgain")}
          </button>
        )}
        <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
          <i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" /> {t("summary.details")}
        </button>
      </div>
      {s.status === "failed" && s.endMessage && <p className="hint err" role="alert">{s.endMessage}</p>}
      {open && <RunSummaryCard summary={s} onOpenRef={onOpenRef} {...(onReview ? { onReview } : {})} {...(onOpenSource ? { onOpenSource } : {})} {...(onUndo ? { onUndo } : {})} />}
    </section>
  );
}
