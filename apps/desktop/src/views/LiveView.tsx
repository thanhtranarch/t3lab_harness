/**
 * The chat's run views (docs/architecture.md 5.7, screens 7 and 8): Live graph and Sequence tabs
 * beside the chat, the replay bar, and the event detail. Everything here is read from events;
 * replay only chooses how many of them are shown and never runs anything again.
 */
import { buildGraph, buildSequence, fallbackNote, type BusEvent, type ConsentDecision, type ConsentRequestedPayload, type ModelFallbackPayload } from "@t3lab/protocol";
import { useEffect, useMemo, useState, type Dispatch } from "react";
import { REPLAY_SPEEDS, replayClock, replayDelay, type ReplayAction, type ReplayState } from "../core/replay";
import { GraphSvg, GraphTable } from "./RunGraph";
import { MermaidExport, SequenceSvg } from "./SequenceView";

export type ChatTab = "chat" | "graph" | "sequence";

const fmtClock = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};

/** The tabs over the chat. */
export function ChatTabs({ tab, onTab, replaying }: { tab: ChatTab; onTab: (t: ChatTab) => void; replaying: boolean }) {
  return (
    <div className="t3-seg chat-tabs" role="group" aria-label="Chat views">
      {(["chat", "graph", "sequence"] as const).map((t) => (
        <button key={t} aria-pressed={tab === t} onClick={() => onTab(t)}>
          {t === "chat" ? "Chat" : t === "graph" ? "Live graph" : "Sequence"}
        </button>
      ))}
      {replaying && <span className="t3-tag replay-tag">Replay</span>}
    </div>
  );
}

/** Play, pause, step and speed for a finished run; the scrubber moves through its events. */
export function ReplayBar({ s, dispatch, onExit, label }: { s: ReplayState; dispatch: Dispatch<ReplayAction>; onExit: () => void; label: string }) {
  useEffect(() => {
    if (!s.playing) return;
    const t = setTimeout(() => dispatch({ type: "tick" }), replayDelay(s));
    return () => clearTimeout(t);
  }, [s, dispatch]);
  const clock = replayClock(s);
  const current = s.cursor > 0 ? s.steps[s.cursor - 1] : undefined;
  return (
    <div className="replay-bar" role="toolbar" aria-label="Replay">
      <span className="t3-label">Replay</span>
      <span className="t3-muted replay-run" title={label}>{label}</span>
      <button className="t3-icon-btn" title="Back one event" aria-label="Back one event" onClick={() => dispatch({ type: "step", by: -1 })} disabled={s.cursor === 0}><i className="codicon codicon-debug-step-back" aria-hidden="true" /></button>
      <button className="t3-icon-btn" title={s.playing ? "Pause" : "Play"} aria-label={s.playing ? "Pause" : "Play"} aria-pressed={s.playing} onClick={() => dispatch({ type: "toggle" })}>
        <i className={`codicon codicon-${s.playing ? "debug-pause" : "play"}`} aria-hidden="true" />
      </button>
      <button className="t3-icon-btn" title="Next event" aria-label="Next event" onClick={() => dispatch({ type: "step", by: 1 })} disabled={s.cursor >= s.steps.length}><i className="codicon codicon-debug-step-over" aria-hidden="true" /></button>
      <input className="replay-scrub" type="range" min={0} max={s.steps.length} value={s.cursor} aria-label="Replay position" onChange={(e) => dispatch({ type: "seek", to: Number(e.target.value) })} />
      <span className="t3-data replay-pos">{s.cursor}/{s.steps.length}</span>
      <span className="t3-data t3-faint">{fmtClock(clock.at)} of {fmtClock(clock.total)}</span>
      <select aria-label="Replay speed" value={s.speed} onChange={(e) => dispatch({ type: "speed", speed: Number(e.target.value) as ReplayState["speed"] })}>
        {REPLAY_SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
      </select>
      <span className="t3-data t3-faint replay-event">{current ? current.type : "start"}</span>
      <span className="grow" />
      <span className="t3-faint hint">Read-only: nothing runs again.</span>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onExit}>Back to live</button>
    </div>
  );
}

/** One event, as stored. */
export function EventDetail({ event, onClose }: { event: BusEvent | undefined; onClose: () => void }) {
  if (!event) return null;
  return (
    <section className="t3-card event-detail" aria-label="Event">
      <div className="perm-head">
        <span className="t3-label">Event</span>
        <span className="t3-data">{event.type}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close" aria-label="Close the event" onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-faint t3-data">{new Date(event.ts).toLocaleTimeString()}, seq {event.seq}, from {event.from.label ?? event.from.id}{event.to ? ` to ${event.to.label ?? event.to.id}` : ""}</p>
      <pre className="t3-data event-json">{JSON.stringify(event.payload, null, 2)}</pre>
    </section>
  );
}

/** Root runs of the chat, for the scope picker. */
function chatRuns(events: readonly BusEvent[], conversationId: string) {
  return events.filter((e) => e.type === "run.started" && e.conversationId === conversationId && !(e.payload as { parent?: unknown }).parent).map((e, i) => ({ runId: e.runId!, label: `Run ${i + 1}: ${e.to?.label ?? "agent"}` }));
}

/** The Live graph and Sequence tabs. `events` are the chat's and its child chats' events (the replay's when replaying). */
export function RunViews({ tab, events, conversationId, title, live }: { tab: "graph" | "sequence"; events: BusEvent[]; conversationId: string; title: string; live: boolean }) {
  const [scope, setScope] = useState<string>("chat");
  const [selected, setSelected] = useState<string>();
  const [hideModel, setHideModel] = useState(true);
  const [hideTools, setHideTools] = useState(false);
  const runs = useMemo(() => chatRuns(events, conversationId), [events, conversationId]);
  const runIds = scope === "chat" || !runs.some((r) => r.runId === scope) ? undefined : [scope];
  const graph = useMemo(() => buildGraph(events, runIds ? { runIds } : {}), [events, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const seq = useMemo(() => buildSequence(events, { ...(runIds ? { runIds } : {}), hideModel, hideTools }), [events, scope, hideModel, hideTools]); // eslint-disable-line react-hooks/exhaustive-deps
  const event = selected ? events.find((e) => e.id === selected) : undefined;
  const running = events.some((e) => e.type === "run.started") && !events.filter((e) => e.type === "run.started").every((s) => events.some((x) => x.runId === s.runId && (x.type === "run.finished" || x.type === "run.failed" || x.type === "run.cancelled")));
  return (
    <div className="run-views">
      <div className="run-views-head">
        <h2 className="t3-heading">{tab === "graph" ? "Agents – live view" : "Sequence diagram"}</h2>
        {live && running && <span className="t3-live">LIVE</span>}
        <select aria-label="Show" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="chat">Whole chat</option>
          {runs.map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
        </select>
        {tab === "sequence" && (
          <>
            <label className="seq-filter"><input type="checkbox" checked={hideModel} onChange={(e) => setHideModel(e.target.checked)} /> Hide model calls</label>
            <label className="seq-filter"><input type="checkbox" checked={hideTools} onChange={(e) => setHideTools(e.target.checked)} /> Hide tool detail</label>
          </>
        )}
        <span className="grow" />
        <span className="t3-faint t3-data">{tab === "graph" ? `${graph.nodes.length} actors, ${graph.edges.length} links, ${graph.eventCount} events` : `${seq.participants.length} participants, ${seq.count} messages`}</span>
      </div>
      {tab === "sequence" && <MermaidExport model={seq} name={title} />}
      <div className="run-views-canvas">
        {tab === "graph"
          ? graph.nodes.length ? <GraphSvg graph={graph} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">No runs in this chat yet. Send a message, run a pipeline or ask agents in parallel to see them here.</p>
          : seq.participants.length ? <SequenceSvg model={seq} onSelect={setSelected} {...(selected ? { selected } : {})} /> : <p className="t3-muted empty-note">No messages yet.</p>}
      </div>
      <EventDetail event={event} onClose={() => setSelected(undefined)} />
      {tab === "graph" && (
        <details className="graph-table-wrap" open>
          <summary className="t3-label">Links as a table</summary>
          <GraphTable graph={graph} onSelect={setSelected} />
        </details>
      )}
    </div>
  );
}

/** "Send this chat to <cloud host>? It leaves this PC." (4.5) */
export function ConsentCard({ c, onDecide, readOnly }: { c: ConsentRequestedPayload; onDecide: (d: ConsentDecision) => void; readOnly?: boolean }) {
  const host = c.to.host ?? c.to.label;
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby={`consent-${c.consentId}`}>
      <div className="perm-head">
        <span className="t3-label">Fallback to the cloud</span>
        <span className="t3-tag tag-write">Leaves this PC</span>
      </div>
      <p id={`consent-${c.consentId}`} className="perm-title">Send this chat to <b>{host}</b>? It leaves this PC.</p>
      <p className="t3-muted">{c.from.label} is not available ({c.detail || c.reason}). The next account in its fallback list is {c.to.label}, model <span className="t3-data">{c.to.model}</span>, in the cloud. The whole chat and its attachments go there.</p>
      {!readOnly && (
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_chat")} autoFocus>Send for this chat</button>
          {c.projectId && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>Always for {c.projectName ? `"${c.projectName}"` : "this project"}</button>}
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>Don't send</button>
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
  const notes = events.filter((e) => e.type === "model.fallback").map((e) => ({ id: e.id, ...(e.runId ? { runId: e.runId } : {}), text: fallbackNote(e.payload as ModelFallbackPayload) }));
  return { pending, notes };
}
