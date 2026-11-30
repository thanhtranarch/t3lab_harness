import { buildGraph, buildSequence, type BusEvent } from "@t3lab/protocol";
import { useMemo, useState } from "react";
import { formatTime, useT, type T } from "../i18n";
import { localSequence } from "../i18n/flow";
import { GraphSvg, GraphTable } from "./RunGraph";
import { MermaidExport, SequenceSvg } from "./SequenceView";

/** One event, as stored. */
function EventDetail({ event, onClose }: { event: BusEvent | undefined; onClose: () => void }) {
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
function chatRuns(events: readonly BusEvent[], conversationId: string, t: T) {
  return events.filter((e) => e.type === "run.started" && e.conversationId === conversationId && !(e.payload as { parent?: unknown }).parent).map((e, i) => ({ runId: e.runId!, label: t("run.replayLabel", { n: i + 1, agent: e.to?.label ?? t("run.agentWord") }) }));
}

/** The Live graph and Sequence tabs. `events` are the chat's and its child chats' events (the replay's when replaying). */
export function RunViews({ tab, events, conversationId, title, live }: { tab: "graph" | "sequence"; events: BusEvent[]; conversationId: string; title: string; live: boolean }) {
  const t = useT();
  const [scope, setScope] = useState<string>("chat");
  const [selected, setSelected] = useState<string>();
  const [hideModel, setHideModel] = useState(true);
  const [hideTools, setHideTools] = useState(false);
  const runs = useMemo(() => chatRuns(events, conversationId, t), [events, conversationId, t]);
  const activeRun = scope !== "chat" && runs.some((r) => r.runId === scope) ? scope : undefined;
  const graph = useMemo(() => tab === "graph" ? buildGraph(events, activeRun ? { runIds: [activeRun] } : {}) : undefined, [events, activeRun, tab]);
  const sequence = useMemo(() => tab === "sequence" ? buildSequence(events, { ...(activeRun ? { runIds: [activeRun] } : {}), hideModel, hideTools }) : undefined, [events, activeRun, tab, hideModel, hideTools]);
  const seq = useMemo(() => sequence && localSequence(sequence), [sequence, t]);
  const event = selected ? events.find((e) => e.id === selected) : undefined;
  const running = useMemo(() => {
    if (!live) return false;
    const ended = new Set(events.filter((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled").map((e) => e.runId));
    return events.some((e) => e.type === "run.started" && !ended.has(e.runId));
  }, [events, live]);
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
        <span className="t3-faint t3-data">{graph && t("live.graphCounts", { actors: graph.nodes.length, links: graph.edges.length, events: graph.eventCount })}{seq && t("live.seqCounts", { parts: seq.participants.length, msgs: seq.count })}</span>
      </div>
      {seq && <MermaidExport model={seq} name={title} />}
      <div className="run-views-canvas">
        {graph && (graph.nodes.length ? <GraphSvg graph={graph} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">{t("live.noRuns")}</p>)}
        {seq && (seq.participants.length ? <SequenceSvg model={seq} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">{t("hub.noMessages")}</p>)}
      </div>
      <EventDetail event={event} onClose={() => setSelected(undefined)} />
      {graph && (
        <details className="graph-table-wrap" open>
          <summary className="t3-label">{t("live.linksTable")}</summary>
          <GraphTable graph={graph} onSelect={setSelected} />
        </details>
      )}
    </div>
  );
}
