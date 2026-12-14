/**
 * The chat's run views (docs/architecture.md 5.7, screens 7 and 8): Live graph and Sequence tabs
 * beside the chat, the replay bar, and the event detail. Everything here is read from events;
 * replay only chooses how many of them are shown and never runs anything again.
 */
import { type BusEvent, type ConsentDecision, type ConsentRequestedPayload, type ModelFallbackPayload, type ModelSwitchedPayload, type RamGuardPayload } from "@t3lab/protocol";
import { useEffect, type Dispatch } from "react";
import { REPLAY_SPEEDS, replayClock, replayDelay, type ReplayAction, type ReplayState } from "../core/replay";
import { fallbackNoteText, ramGuardNoteText, switchNoteText } from "../i18n/labels";
import { useT } from "../i18n";
import { Segmented } from "./Segmented";
import { Glyph } from "./T3Icon";

export type ChatTab = "chat" | "graph" | "sequence";

const fmtClock = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};

const TAB_ICON: Record<ChatTab, string> = { chat: "comment-discussion", graph: "type-hierarchy", sequence: "arrow-swap" };

/** The tabs over the chat. `icons`: icon buttons (named in their tooltip), for the chats panel's head row. */
export function ChatTabs({ tab, onTab, replaying, icons = false }: { tab: ChatTab; onTab: (t: ChatTab) => void; replaying: boolean; icons?: boolean }) {
  const t = useT();
  const tr = useT();
  return (
    <>
      <Segmented className={`chat-tabs${icons ? " chat-tabs--icons" : ""}`} label={t("live.chatViews")}>
        {(["chat", "graph", "sequence"] as const).map((v) => {
          const name = v === "chat" ? tr("app.railChat") : v === "graph" ? tr("live.graph") : tr("live.sequence");
          return icons ? (
            <button key={v} type="button" aria-pressed={tab === v} aria-label={name} title={name} onClick={() => onTab(v)}>
              <Glyph name={TAB_ICON[v]} />
            </button>
          ) : (
            <button key={v} aria-pressed={tab === v} onClick={() => onTab(v)}>{name}</button>
          );
        })}
      </Segmented>
      {replaying && <span className="t3-tag replay-tag">{tr("live.replay")}</span>}
    </>
  );
}

/**
 * The one open/close button of the chats panel. It sits in the same spot, the top-left corner of
 * the panel's column, whether the panel is open or closed; its icon's left half is lit while the
 * panel is open and dark while it is closed. Ctrl+B does the same.
 */
export function PanelToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT();
  const label = open ? t("panel.hide") : t("panel.show");
  return (
    <button type="button" className={`t3-icon-btn panel-toggle${open ? " panel-toggle--open" : ""}`} aria-controls="chat-sidebar"
      aria-expanded={open} aria-label={label} title={`${label} (Ctrl+B)`} onClick={onToggle}>
      <svg className="panel-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect className="panel-icon-left" x="2" y="3" width="4.5" height="10" rx="1" />
        <rect className="panel-icon-frame" x="1.5" y="2.5" width="13" height="11" rx="2" />
        <path className="panel-icon-frame" d="M6.5 2.5v11" />
      </svg>
    </button>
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
        <Glyph name={s.playing ? "debug-pause" : "play"} />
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
  // Fallbacks (4.5) and Auto model switches to a stronger model ("Switched to X: tool errors"), in order.
  const notes = events
    .filter((e) => e.type === "model.fallback" || e.type === "model.ramguard" || (e.type === "model.switched" && !!(e.payload as ModelSwitchedPayload).from))
    .map((e) => ({ id: e.id, ...(e.runId ? { runId: e.runId } : {}), text: e.type === "model.fallback" ? fallbackNoteText(e.payload as ModelFallbackPayload) : e.type === "model.ramguard" ? ramGuardNoteText(e.payload as RamGuardPayload) : switchNoteText(e.payload as ModelSwitchedPayload) }));
  return { pending, notes };
}
