/**
 * Several agents in one message, in the thread (CX12, CX13; roadmap/w-chat-ux.md W.4.3, W.5):
 * one block with a header row (mode, count, time, tokens, Stop all) and one lane per agent. A lane is
 * one row when closed (status, name, the edit mark, model, what it does now, time, tokens, Stop);
 * one lane is open at a time and shows the answer and "Open chat". Updates are drawn at most 4 times
 * a second. Compare adds the compare card: a tab per answer, "Show differences", the change sets of
 * each answer, Use this answer, Ask a judge agent and Keep all.
 */
import { diffStats, lineDiff, type AgentDescriptor } from "@t3lab/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { fmtTokens } from "../core/context";
import { fmtDuration } from "../core/runView";
import { MULTI_MODE_KEY, type ThreadOrchestration, type ThreadPart } from "../core/thread";
import { useActiveInterval } from "../core/viewActive";
import { useT, type MessageKey } from "../i18n";
import { ClampedText } from "./ClampedText";

/** At most one new value per `ms` (CX12: lanes update 4 times a second, not on every event). */
export function useThrottled<T>(value: T, ms = 250): T {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const wait = last.current + ms - Date.now();
    if (wait <= 0) {
      last.current = Date.now();
      setShown(value);
      return;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      last.current = Date.now();
      setShown(value);
    }, wait);
    return () => clearTimeout(timer.current);
  }, [value, ms]);
  return shown;
}

const DOT: Record<ThreadPart["status"], string> = {
  waiting: "t3-status--ring", running: "t3-status--run", finished: "t3-status--ok", failed: "t3-status--err", cancelled: "t3-status--ring",
};

/** The lane's one sentence: what it does now, or how it ended. */
export function laneSentence(p: ThreadPart): { key: MessageKey; vars?: Record<string, string | number> } {
  if (p.waiting) return { key: p.local ? "lanes.waitingLocal" : "lanes.waiting", vars: { place: p.waiting.place, of: p.waiting.of } };
  if (p.status === "waiting") return { key: "lanes.starting" };
  if (p.status === "running") return { key: "lanes.working" };
  if (p.status === "finished") return { key: "lanes.done" };
  if (p.status === "cancelled") return { key: "lanes.stopped" };
  return { key: "lanes.failed" };
}

export interface AgentLanesProps {
  o: ThreadOrchestration;
  /** Agents for "Ask a judge agent" (ready, can be given work). */
  judges?: readonly AgentDescriptor[];
  live: boolean;
  onOpenChat: (conversationId: string) => void;
  /** Stops one lane's run (run.cancel of its child run), or the whole message. */
  onStop: (runId: string) => void;
  onPick?: (index: number | null) => Promise<void>;
  onJudge?: (judgeId: string) => Promise<void>;
}

export function AgentLanes(props: AgentLanesProps) {
  const t = useT();
  const o = useThrottled(props.o);
  const [now, setNow] = useState(() => Date.now());
  useActiveInterval(() => setNow(Date.now()), 1000, o.status === "running");
  const [open, setOpen] = useState<number | undefined>(undefined);
  const n = o.parts.length;
  const tokens = o.parts.reduce((s, p) => s + (p.summary ? p.summary.tokensIn + p.summary.tokensOut : 0), 0);
  const ms = o.startedAt ? (o.endedAt ?? now) - o.startedAt : undefined;
  // One lane open at a time: the one the user opened, else the first that finished (not in compare: the card shows the answers).
  const shown = open ?? (o.mode === "compare" ? undefined : o.parts.find((p) => p.status === "finished")?.index);
  const running = o.status === "running";
  return (
    <section className={`orch orch--multi lanes${running ? " lanes--running" : ""}`} aria-label={t("lanes.blockLabel", { mode: t(MULTI_MODE_KEY[o.mode ?? "each"]), count: n })}>
      <div className="lanes-head">
        <span className="t3-label">{t(MULTI_MODE_KEY[o.mode ?? "each"])}</span>
        <span className="t3-faint">{t("lanes.agents", { count: n })}</span>
        {ms !== undefined && <span className="t3-faint t3-data">{fmtDuration(ms)}</span>}
        {tokens > 0 && <span className="t3-faint t3-data">{t("lanes.tokens", { tokens: fmtTokens(tokens) })}</span>}
        <span className="grow" />
        {running && props.live && o.runId && (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-keyshortcuts="Control+." onClick={() => props.onStop(o.runId!)}>
            <i className="codicon codicon-debug-stop" aria-hidden="true" /> {t("lanes.stopAll")}
          </button>
        )}
      </div>
      <ol className="lanes-list">
        {o.parts.map((p) => {
          const s = laneSentence(p);
          const isOpen = shown === p.index;
          const panel = `lane-${o.id}-${p.index}`;
          return (
            <li key={p.index} className={`lane${isOpen ? " lane--open" : ""}${p.sets === "discarded" ? " lane--discarded" : ""}`}>
              <div className="lane-row">
                <button type="button" className="lane-toggle" aria-expanded={isOpen} aria-controls={panel} onClick={() => setOpen(isOpen ? -1 : p.index)}>
                  <span className={`t3-status ${DOT[p.status]}`} aria-hidden="true" />
                  <b className="lane-name">{p.label}</b>
                  {p.canEdit && n > 1 && o.mode !== "compare" && <span className="t3-tag lane-edit" title={t("lanes.canEdit")}><i className="codicon codicon-edit" aria-hidden="true" /><span className="sr-only">{t("lanes.canEdit")}</span></span>}
                  {p.model && <span className="t3-faint t3-data lane-model">{p.model}</span>}
                  <span className="t3-muted lane-now">{t(s.key, s.vars)}</span>
                  <span className="grow" />
                  {p.summary && <span className="t3-faint t3-data">{fmtDuration(p.summary.wallMs)}</span>}
                  {p.summary && p.summary.tokensIn + p.summary.tokensOut > 0 && <span className="t3-faint t3-data">{fmtTokens(p.summary.tokensIn + p.summary.tokensOut)}</span>}
                </button>
                {p.status === "running" && props.live && p.childRunId && (
                  <button type="button" className="t3-icon-btn lane-stop" aria-label={t("lanes.stopThis", { name: p.label })} title={t("lanes.stopThis", { name: p.label })} onClick={() => props.onStop(p.childRunId!)}>
                    <i className="codicon codicon-debug-stop" aria-hidden="true" />
                  </button>
                )}
              </div>
              {isOpen && (
                <div id={panel} className="lane-body">
                  {p.text ? <ClampedText text={p.text} className="lane-text" /> : <p className="t3-faint hint">{t(s.key, s.vars)}</p>}
                  {p.note && <p className="t3-faint hint">{p.note}</p>}
                  {p.childConversationId && (
                    <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => props.onOpenChat(p.childConversationId!)}>
                      <i className="codicon codicon-link-external" aria-hidden="true" /> {t("lanes.openChat")}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {o.message && <p className="t3-faint hint">{o.message}</p>}
      {o.mode === "compare" && o.status !== "running" && <CompareCard o={o} live={props.live} {...(props.judges ? { judges: props.judges } : {})} {...(props.onPick ? { onPick: props.onPick } : {})} {...(props.onJudge ? { onJudge: props.onJudge } : {})} />}
    </section>
  );
}

/** The compare card (CX13, QCX1 tabs only): one tab per finished answer, the differences, and the choice. */
export function CompareCard({ o, live, judges, onPick, onJudge }: { o: ThreadOrchestration; live: boolean; judges?: readonly AgentDescriptor[]; onPick?: (index: number | null) => Promise<void>; onJudge?: (judgeId: string) => Promise<void> }) {
  const t = useT();
  const done = o.parts.filter((p) => p.status === "finished");
  const [tab, setTab] = useState(() => o.picked?.choice ?? done[0]?.index ?? 0);
  const [diff, setDiff] = useState(false);
  const [judge, setJudge] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (done.length === 0) return null;
  const cur = done.find((p) => p.index === tab) ?? done[0]!;
  // "Show differences": against the first other answer (the next tab, or the first).
  const other = done.find((p) => p.index > cur.index) ?? done.find((p) => p.index !== cur.index);
  const lines = diff && other ? lineDiff(other.text ?? "", cur.text ?? "") : [];
  const stats = diff && other ? diffStats(lines) : undefined;
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const onTabKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = done.findIndex((p) => p.index === cur.index);
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? done.length - 1 : undefined;
    if (j === undefined) return;
    e.preventDefault();
    const next = done[(j + done.length) % done.length]!;
    setTab(next.index);
    (e.currentTarget.querySelector(`[data-tab="${next.index}"]`) as HTMLElement | null)?.focus();
  };
  const picked = o.picked;
  const sets = cur.changeSetIds?.length ?? 0;
  const panelId = `cmp-${o.id}`;
  return (
    <div className="compare" aria-label={t("lanes.compareLabel", { count: done.length })} role="group">
      <div className="t3-tabs compare-tabs" role="tablist" aria-label={t("lanes.answers")} onKeyDown={onTabKeys}>
        {done.map((p) => (
          <button key={p.index} role="tab" data-tab={p.index} id={`${panelId}-tab-${p.index}`} aria-controls={panelId} aria-selected={p.index === cur.index} tabIndex={p.index === cur.index ? 0 : -1} onClick={() => setTab(p.index)}>
            {p.label}{picked?.choice === p.index ? ` (${t("lanes.kept")})` : ""}
          </button>
        ))}
        <span className="grow" />
        {other && (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={diff} onClick={() => setDiff((d) => !d)}>{t("lanes.showDiff")}</button>
        )}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-tab-${cur.index}`} className="compare-body">
        {diff && other ? (
          <>
            <p className="t3-faint hint">{t("lanes.diffAgainst", { name: other.label, added: stats!.added, removed: stats!.removed })}</p>
            <pre className="compare-diff">{lines.map((l, i) => <span key={i} className={`diff-${l.kind}`}>{l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}{l.text}{"\n"}</span>)}</pre>
          </>
        ) : (
          <ClampedText text={cur.text ?? ""} className="compare-text" />
        )}
        <p className="t3-faint t3-data compare-meta">
          {[cur.model, cur.summary ? fmtDuration(cur.summary.wallMs) : undefined, cur.summary ? t("lanes.tokens", { tokens: fmtTokens(cur.summary.tokensIn + cur.summary.tokensOut) }) : undefined, sets ? t("lanes.changeSets", { count: sets }) : t("lanes.noChanges")].filter(Boolean).join(", ")}
        </p>
        {cur.sets === "discarded" && cur.note && <p className="t3-faint hint">{cur.note}</p>}
      </div>
      {picked ? (
        <p className="hint compare-picked" role="status">
          {picked.choice === null ? t("lanes.keptAll") : picked.by === "judge" ? t("lanes.pickedByJudge", { judge: picked.judge ?? "?", name: o.parts[picked.choice]?.label ?? "?" }) : t("lanes.pickedByYou", { name: o.parts[picked.choice]?.label ?? "?" })}
          {picked.reason ? ` ${picked.reason}` : ""}
        </p>
      ) : live && o.awaitingPick && onPick ? (
        <div className="perm-actions compare-actions">
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void act(() => onPick(cur.index))}>{t("lanes.useThis")}</button>
          {onJudge && judges && judges.length > 0 && (
            <span className="compare-judge">
              <select className="t3-select" aria-label={t("lanes.judgeAgent")} value={judge} onChange={(e) => setJudge(e.target.value)}>
                <option value="">{t("lanes.judgeAgent")}</option>
                {judges.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !judge} onClick={() => void act(() => onJudge(judge))}>{t("lanes.askJudge")}</button>
            </span>
          )}
          <span className="grow" />
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => onPick(null))}>{t("lanes.keepAll")}</button>
        </div>
      ) : null}
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
