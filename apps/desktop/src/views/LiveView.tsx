/**
 * The chat's run views (docs/architecture.md 5.7, screens 7 and 8): Live graph and Sequence tabs
 * beside the chat, the replay bar, and the event detail. Everything here is read from events;
 * replay only chooses how many of them are shown and never runs anything again.
 */
import { buildGraph, buildSequence, type BusEvent, type ConsentDecision, type ConsentRequestedPayload, type ModelFallbackPayload } from "@t3lab/protocol";
import { useEffect, useMemo, useState, type Dispatch } from "react";
import { REPLAY_SPEEDS, replayClock, replayDelay, type ReplayAction, type ReplayState } from "../core/replay";
import { GraphSvg, GraphTable } from "./RunGraph";
import { fallbackNoteText } from "../i18n/labels";
import { localSequence } from "../i18n/flow";
import { formatTime, useT, t } from "../i18n";
import { MermaidExport, SequenceSvg } from "./SequenceView";

export type ChatTab = "chat" | "graph" | "sequence";

const fmtClock = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};

/** The tabs over the chat. */
export function ChatTabs({ tab, onTab, replaying }: { tab: ChatTab; onTab: (t: ChatTab) => void; replaying: boolean }) {
  const t = useT();
  const tr = useT();
  return (
    <div className="t3-seg chat-tabs" role="group" aria-label={t("live.chatViews")}>
      {(["chat", "graph", "sequence"] as const).map((v) => (
        <button key={v} aria-pressed={tab === v} onClick={() => onTab(v)}>
          {v === "chat" ? tr("app.railChat") : v === "graph" ? tr("live.graph") : tr("live.sequence")}
        </button>
      ))}
      {replaying && <span className="t3-tag replay-tag">{tr("live.replay")}</span>}
    </div>
  );
}

/** Play, pause, step and speed for a finished run; the scrubber moves through its events. */
export function ReplayBar({ s, dispatch, onExit, label }: { s: ReplayState; dispatch: Dispatch<ReplayAction>; onExit: () => void; label: string }) {
  const t = useT();
  useEffect(() => {
    if (!s.playing) return;
    const t = setTimeout(() => dispatch({ type: "tick" }), replayDelay(s));
    return () => clearTimeout(t);
  }, [s, dispatch]);
  const clock = replayClock(s);
  const current = s.cursor > 0 ? s.steps[s.cursor - 1] : undefined;
  return (
    <div className="replay-bar" role="toolbar" aria-label={t("live.replay")}>
      <span className="t3-label">{t("live.replay")}</span>
      <span className="t3-muted replay-run" title={label}>{label}</span>
      <button className="t3-icon-btn" title={t("live.backOne")} aria-label={t("live.backOne")} onClick={() => dispatch({ type: "step", by: -1 })} disabled={s.cursor === 0}><i className="codicon codicon-debug-step-back" aria-hidden="true" /></button>
      <button className="t3-icon-btn" title={s.playing ? t("live.pause") : t("live.play")} aria-label={s.playing ? t("live.pause") : t("live.play")} aria-pressed={s.playing} onClick={() => dispatch({ type: "toggle" })}>
        <i className={`codicon codicon-${s.playing ? "debug-pause" : "play"}`} aria-hidden="true" />
      </button>
      <button className="t3-icon-btn" title={t("live.nextEvent")} aria-label={t("live.nextEvent")} onClick={() => dispatch({ type: "step", by: 1 })} disabled={s.cursor >= s.steps.length}><i className="codicon codicon-debug-step-over" aria-hidden="true" /></button>
      <input className="replay-scrub" type="range" min={0} max={s.steps.length} value={s.cursor} aria-label={t("live.replayPos")} onChange={(e) => dispatch({ type: "seek", to: Number(e.target.value) })} />
      <span className="t3-data replay-pos">{s.cursor}/{s.steps.length}</span>
      <span className="t3-data t3-faint">{t("live.clockOf", { at: fmtClock(clock.at), total: fmtClock(clock.total) })}</span>
      <select aria-label={t("live.replaySpeed")} value={s.speed} onChange={(e) => dispatch({ type: "speed", speed: Number(e.target.value) as ReplayState["speed"] })}>
        {REPLAY_SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
      </select>
      <span className="t3-data t3-faint replay-event">{current ? current.type : t("live.startWord")}</span>
      <span className="grow" />
      <span className="t3-faint hint">{t("live.readOnly")}</span>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onExit}>{t("live.backToLive")}</button>
    </div>
  );
}

/** One event, as stored. */
export function EventDetail({ event, onClose }: { event: BusEvent | undefined; onClose: () => void }) {
  const t = useT();
  if (!event) return null;
  return (
    <section className="t3-card event-detail" aria-label={t("live.event")}>
      <div className="perm-head">
        <span className="t3-label">{t("live.event")}</span>
        <span className="t3-data">{event.type}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("common.close")} aria-label={t("live.closeEvent")} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-faint t3-data">{t("live.eventMeta", { time: formatTime(event.ts), seq: event.seq, from: event.from.label ?? event.from.id })}{event.to ? ` ${t("live.eventTo", { to: event.to.label ?? event.to.id })}` : ""}</p>
      <pre className="t3-data event-json">{JSON.stringify(event.payload, null, 2)}</pre>
    </section>
  );
}

/** Root runs of the chat, for the scope picker. */
function chatRuns(events: readonly BusEvent[], conversationId: string) {
  return events.filter((e) => e.type === "run.started" && e.conversationId === conversationId && !(e.payload as { parent?: unknown }).parent).map((e, i) => ({ runId: e.runId!, label: t("run.replayLabel", { n: i + 1, agent: e.to?.label ?? t("run.agentWord") }) }));
}

/** The Live graph and Sequence tabs. `events` are the chat's and its child chats' events (the replay's when replaying). */
export function RunViews({ tab, events, conversationId, title, live }: { tab: "graph" | "sequence"; events: BusEvent[]; conversationId: string; title: string; live: boolean }) {
  const t = useT();
  const [scope, setScope] = useState<string>("chat");
  const [selected, setSelected] = useState<string>();
  const [hideModel, setHideModel] = useState(true);
  const [hideTools, setHideTools] = useState(false);
  const runs = useMemo(() => chatRuns(events, conversationId), [events, conversationId]);
  const runIds = scope === "chat" || !runs.some((r) => r.runId === scope) ? undefined : [scope];
  const graph = useMemo(() => buildGraph(events, runIds ? { runIds } : {}), [events, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const seq = useMemo(() => localSequence(buildSequence(events, { ...(runIds ? { runIds } : {}), hideModel, hideTools })), [events, scope, hideModel, hideTools, t.lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const event = selected ? events.find((e) => e.id === selected) : undefined;
  const running = events.some((e) => e.type === "run.started") && !events.filter((e) => e.type === "run.started").every((s) => events.some((x) => x.runId === s.runId && (x.type === "run.finished" || x.type === "run.failed" || x.type === "run.cancelled")));
  return (
    <div className="run-views">
      <div className="run-views-head">
        <h2 className="t3-heading">{tab === "graph" ? t("live.agentsLive") : t("live.seqDiagram")}</h2>
        {live && running && <span className="t3-live">{t("live.live")}</span>}
        <select aria-label={t("live.show")} value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="chat">{t("live.wholeChat")}</option>
          {runs.map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
        </select>
        {tab === "sequence" && (
          <>
            <label className="seq-filter"><input type="checkbox" checked={hideModel} onChange={(e) => setHideModel(e.target.checked)} /> {t("live.hideModel")}</label>
            <label className="seq-filter"><input type="checkbox" checked={hideTools} onChange={(e) => setHideTools(e.target.checked)} /> {t("live.hideTools")}</label>
          </>
        )}
        <span className="grow" />
        <span className="t3-faint t3-data">{tab === "graph" ? t("live.graphCounts", { actors: graph.nodes.length, links: graph.edges.length, events: graph.eventCount }) : t("live.seqCounts", { parts: seq.participants.length, msgs: seq.count })}</span>
      </div>
      {tab === "sequence" && <MermaidExport model={seq} name={title} />}
      <div className="run-views-canvas">
        {tab === "graph"
          ? graph.nodes.length ? <GraphSvg graph={graph} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">{t("live.noRuns")}</p>
          : seq.participants.length ? <SequenceSvg model={seq} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">{t("hub.noMessages")}</p>}
      </div>
      <EventDetail event={event} onClose={() => setSelected(undefined)} />
      {tab === "graph" && (
        <details className="graph-table-wrap" open>
          <summary className="t3-label">{t("live.linksTable")}</summary>
          <GraphTable graph={graph} onSelect={setSelected} />
        </details>
      )}
    </div>
  );
}

/** "Send this chat to <cloud host>? It leaves this PC." (4.5) */
export function ConsentCard({ c, onDecide, readOnly }: { c: ConsentRequestedPayload; onDecide: (d: ConsentDecision) => void; readOnly?: boolean }) {
  const t = useT();
  const host = c.to.host ?? c.to.label;
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby={`consent-${c.consentId}`}>
      <div className="perm-head">
        <span className="t3-label">{t("live.fallbackCloud")}</span>
        <span className="t3-tag tag-write">{t("live.leaves")}</span>
      </div>
      <p id={`consent-${c.consentId}`} className="perm-title">{t.rich("live.sendTo", { host: <b>{host}</b> })}</p>
      <p className="t3-muted">{t.rich("live.consentText", { from: c.from.label, why: c.detail || c.reason, to: c.to.label, model: <span className="t3-data">{c.to.model}</span> })}</p>
      {!readOnly && (
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_chat")} autoFocus>{t("live.sendChat")}</button>
          {c.projectId && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>{t("live.alwaysFor", { name: c.projectName ? `"${c.projectName}"` : t("live.thisProject") })}</button>}
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>{t("live.dontSend")}</button>
        </div>
      )}
    </section>
  );
}

/** Open consent cards and the fallback notes of the chat, from its events. */
export function fallbackState(events: readonly BusEvent[]): { pending: ConsentRequestedPayload[]; notes: { runId?: string; id: string; text: string }[] } {
  const resolved = new Set(events.filter((e) => e.type === "consent.resolved").map((e) => (e.payload as { consentId: string }).consentId));
  const ended = new Set(events.filter((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled").map((e) => e.runId));
  const pending = events.filter((e) => e.type === "consent.requested" && !resolved.has((e.payload as ConsentRequestedPayload).consentId) && !ended.has(e.runId)).map((e) => e.payload as ConsentRequestedPayload);
  const notes = events.filter((e) => e.type === "model.fallback").map((e) => ({ id: e.id, ...(e.runId ? { runId: e.runId } : {}), text: fallbackNoteText(e.payload as ModelFallbackPayload) }));
  return { pending, notes };
}
