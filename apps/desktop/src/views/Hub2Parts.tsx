/**
 * Hub 2 in the chat (docs/architecture.md 5.6): pipeline, parallel + judge and group chat cards, the
 * compact subagents row, the handoff note row, memory proposal cards, and the small dialogs that start them.
 */
import { HUB2_DEFAULTS, ROUND_ROBIN, type AgentDescriptor, type AgentHandoffPayload, type BusEvent, type DisciplineProfile, type Pipeline } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCoreData } from "../core/coreData";
import { fmtTokens } from "../core/context";
import { fmtDuration, groupEndText, moderatorName } from "../core/runView";
import type { ThreadGroupSaid, ThreadOrchestration, ThreadPart, ThreadProposal } from "../core/thread";
import { useCore } from "../core/useCore";
import { DisciplineBadge, disciplineInfo, disciplineOfAgent, looksLikeDisciplineAgent } from "./DisciplineBadge";
import { MEMORY_KIND_KEY, MemoryForm } from "./MemoryForm";
import { ScanFlags, flagsOf, isFlaggedError } from "./LearningParts";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";

const STATE: Record<ThreadPart["status"], [string, MessageKey]> = {
  waiting: ["t3-status--ring", "common.waiting"],
  running: ["t3-status--run", "hub.working"],
  finished: ["t3-status--ok", "common.done"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "common.stopped"],
};
const letter = (i: number) => String.fromCharCode(65 + i);

/** Agents a pipeline, parallel run or handoff may use: ready, "Can be delegated to" on, never a Google sign-in. */
export function usableAgents(agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  return agents.filter((a) => a.status === "ready" && a.delegatable !== false && !a.googleLogin);
}

/**
 * A pipeline or a parallel + judge run: one row per step or child with its state and answer,
 * for a parallel run the judge's choice and what happened to each child's change sets.
 * Parallel children are shown side by side as lanes.
 */
export function OrchestrationCardView({ o, onOpenChat }: { o: ThreadOrchestration; onOpenChat: (conversationId: string) => void }) {
  const t = useT();
  const [cls, labelKey] = STATE[o.status];
  const label = t(labelKey);
  const pipeline = o.kind === "pipeline";
  const group = o.kind === "group";
  const chosen = o.judge?.choice ?? null;
  /** Group chats: what the user wrote, after the turns that had started when it was sent. */
  const saidAfter = (n: number): ThreadGroupSaid[] => (o.said ?? []).filter((x) => Math.min(x.afterTurns, o.parts.length) === n);
  const said = (n: number) => saidAfter(n).map((x) => (
    <li key={`said:${x.messageId}`} className="orch-part orch-part--user">
      <div className="orch-part-head">
        <span className="t3-label">{t("hub.groupYouWrote")}</span>
      </div>
      <p className="orch-text">{x.text}</p>
    </li>
  ));
  return (
    <section className={`orch t3-card orch--${o.kind}`} aria-label={pipeline ? t("hub.pipelineNamed", { name: o.name }) : group ? t("run.group") : t("hub.parallelRun")}>
      <div className="perm-head">
        <span className="t3-label">{pipeline ? t("hub.pipelineDot", { name: o.name }) : group ? t("run.group") : t("run.parallelJudge")}</span>
        <span className={`t3-status ${cls}`}>{label}</span>
        {o.by === "agent" && <span className="t3-tag">{t("hub.startedByAgent")}</span>}
        <span className="grow" />
        {o.budgetShare !== undefined && <span className="t3-data t3-faint">{t("hub.tokensEach", { tokens: fmtTokens(o.budgetShare) })}</span>}
      </div>
      <p className="t3-muted orch-task">{o.task}</p>
      {o.rubric && <p className="t3-faint hint">{t("hub.rubricOf", { rubric: o.rubric })}</p>}
      {group && <p className="t3-faint hint">{t("hub.groupMeta", { moderator: moderatorName(o.moderator), max: o.maxTurns ?? 0 })}</p>}
      <ol className={pipeline || group ? "orch-steps" : "orch-lanes"}>
        {group && said(0)}
        {o.parts.map((p, k) => {
          const [pc, plKey] = STATE[p.status];
          const pl = t(plKey);
          const win = !pipeline && !group && chosen === p.index;
          return [
            <li key={p.index} className={`orch-part${win ? " orch-part--chosen" : ""}${p.sets === "discarded" ? " orch-part--discarded" : ""}`}>
              <div className="orch-part-head">
                <span className={`t3-status ${pc}`} aria-hidden="true" />
                <span className="t3-label">{pipeline ? t("flow.step", { n: p.index + 1 }) : group ? t("flow.turn", { n: p.index + 1 }) : t("flow.answer", { letter: letter(p.index) })}</span>
                <b>{p.label}</b>
                {p.pick?.by === "fallback" && <span className="t3-tag" title={p.pick.note}>{t("hub.pickFallback")}</span>}
                <span className="grow" />
                <span className="t3-faint tool-state">{win ? (o.judge?.merged ? t("hub.mergeBase") : t("hub.chosen")) : pl}{p.summary ? ` · ${fmtDuration(p.summary.wallMs)}` : ""}</span>
              </div>
              {p.text && <p className="orch-text">{p.text.length > 600 ? `${p.text.slice(0, 599)}…` : p.text}</p>}
              {p.changeSetIds && p.changeSetIds.length > 0 && (
                <p className={`hint ${p.sets === "discarded" ? "t3-faint" : ""}`}>
                  {p.sets === "discarded" ? <><span className="t3-tag">{t("cs.discarded")}</span> {p.note}</> : p.sets === "kept" ? <><span className="t3-tag tag-write">{t("hub.kept")}</span> {t("hub.keptText", { sets: t("run.changeSets", { count: p.changeSetIds.length }) })}</> : <>{t("hub.stagedText", { sets: t("run.changeSets", { count: p.changeSetIds.length }) })}</>}
                </p>
              )}
              {p.childConversationId && (
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenChat(p.childConversationId!)}>
                  <i className="codicon codicon-link-external" aria-hidden="true" /> {p.sets === "kept" ? t("hub.reviewInChat") : t("hub.openItsChat")}
                </button>
              )}
            </li>,
            ...(group ? said(k + 1) : []),
          ];
        })}
      </ol>
      {group && o.status === "running" && !o.parts.some((p) => p.status === "running") && <p className="t3-faint hint">{t("hub.groupPicking")}</p>}
      {group && o.status === "running" && <p className="t3-faint hint">{t("hub.groupSayHint")}</p>}
      {group && o.reason && <p className={`hint${o.status === "finished" ? " t3-muted" : " err"}`}>{groupEndText(o.reason)}{o.message && o.status !== "finished" ? `: ${o.message}` : ""}</p>}
      {!pipeline && o.judge && (o.status !== "running" || o.judge.reason) && (
        <div className="orch-judge">
          <span className="t3-label">{t("hub.judgeDot", { name: o.judge.label })}</span>
          {chosen !== null ? <p><b>{o.judge.merged ? t("hub.mergedOn", { letter: letter(chosen) }) : t("hub.choseAnswer", { letter: letter(chosen) })}</b> ({o.parts[chosen]?.label}). {o.judge.reason}</p> : <p className="t3-muted">{o.message ?? t("hub.noneChosen")}</p>}
        </div>
      )}
      {pipeline && o.message && o.status !== "finished" && <p className="hint err">{o.message}</p>}
    </section>
  );
}

/** Colours a subagent's avatar can take: the data colours without red (errors and clashes only). */
const AVATAR_COLOURS = [1, 2, 3, 4, 5, 6, 7].map((n) => `var(--t3-data-${n})`);
/**
 * Fixed colours for the makers seen most, so the agents of one row differ (a vendor and the
 * provider kind of a native agent on its API share one: "Google" and "gemini"). Others: a hash.
 */
const VENDOR_COLOUR: Record<string, number> = { anthropic: 5, openai: 4, google: 7, gemini: 7, vertex: 7, meta: 1, mistral: 3, "mistral ai": 3, ollama: 6, lmstudio: 6, github: 2 };

/** One letter and a colour for an agent: from who makes it (vendor or provider), else its name. Same input, same colour. */
export function subagentAvatar(p: Pick<ThreadPart, "label" | "vendor">): { letter: string; colour: string } {
  const key = (p.vendor ?? p.label).trim() || "?";
  const known = VENDOR_COLOUR[key.toLowerCase()];
  let h = 0;
  for (const ch of key.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return { letter: key.charAt(0).toUpperCase(), colour: known ? `var(--t3-data-${known})` : AVATAR_COLOURS[h % AVATAR_COLOURS.length]! };
}

function Avatar({ p }: { p: ThreadPart }) {
  const a = subagentAvatar(p);
  return <span className="subs-avatar" style={{ ["--c" as string]: a.colour }} title={p.vendor ? `${p.label} (${p.vendor})` : p.label} aria-hidden="true">{a.letter}</span>;
}

/** The line under "N subagents": how many work, finished or did not finish. */
export function subagentsStatus(o: ThreadOrchestration, t: ReturnType<typeof useT>): { text: string; cls: string } {
  const working = o.parts.filter((p) => p.status === "running" || p.status === "waiting").length;
  const done = o.parts.filter((p) => p.status === "finished").length;
  const failed = o.parts.filter((p) => p.status === "failed").length;
  if (o.status === "cancelled") return { text: [t("sub.stopped"), done ? t("sub.done", { count: done }) : ""].filter(Boolean).join(" · "), cls: "subs-status--off" };
  const parts = [working ? t("sub.working", { count: working }) : "", done ? t("sub.done", { count: done }) : "", failed ? t("sub.failed", { count: failed }) : ""].filter(Boolean);
  return { text: parts.join(" · "), cls: working ? "subs-status--run" : failed && !done ? "subs-status--err" : "subs-status--ok" };
}

/**
 * The subagents an agent opened (subagents_run), compact: "Worked for 20s ›" over the stacked
 * avatars, "4 subagents" and "4 working". The header opens the list: each subagent's task,
 * state, answer and a link to its own chat, where its changes wait for review.
 */
export function SubagentsRowView({ o, onOpenChat, now = Date.now(), initialOpen = false, disciplines }: {
  o: ThreadOrchestration;
  onOpenChat: (conversationId: string) => void;
  now?: number;
  initialOpen?: boolean;
  /** Discipline profiles (disciplines.list): a discipline agent gets its code badge. */
  disciplines?: readonly DisciplineProfile[];
}) {
  const t = useT();
  const [open, setOpen] = useState(initialOpen);
  const discOf = (p: ThreadPart) => {
    const id = disciplineOfAgent({ id: p.agentId }, disciplines);
    return id ? disciplineInfo(id, disciplines) : undefined;
  };
  // The codes of the row, once each, in the order of the subagents.
  const codes = [...new Map(o.parts.map(discOf).filter((d) => !!d).map((d) => [d.code, d] as const)).values()];
  const running = o.status === "running";
  const from = o.startedAt ?? now;
  const elapsed = Math.max(0, (running ? now : (o.endedAt ?? now)) - from);
  const shown = o.parts.slice(0, 3);
  const more = o.parts.length - shown.length;
  const st = subagentsStatus(o, t);
  return (
    <section className="subs" aria-label={t("sub.title")}>
      <button type="button" className="subs-time" aria-expanded={open} aria-label={open ? t("sub.hide") : t("sub.show")} onClick={() => setOpen((x) => !x)}>
        {t(running ? "sub.workingFor" : "sub.workedFor", { time: fmtDuration(elapsed) })}
        <i className={`codicon codicon-chevron-${open ? "down" : "right"}`} aria-hidden="true" />
      </button>
      <div className="subs-head">
        <span className="subs-avatars">
          {shown.map((p) => <Avatar key={p.index} p={p} />)}
          {more > 0 && <span className="subs-avatar subs-more" aria-hidden="true">+{more}</span>}
        </span>
        <span className="subs-text">
          <b>{t("sub.count", { count: o.parts.length })}</b>
          <span className={`subs-status ${st.cls}`} role="status">{st.text}</span>
        </span>
        {codes.length > 0 && <span className="subs-disciplines">{codes.map((d) => <DisciplineBadge key={d.code} code={d.code} name={d.name} />)}</span>}
        <span className="grow" />
        {o.budgetShare !== undefined && <span className="t3-data t3-faint">{t("hub.tokensEach", { tokens: fmtTokens(o.budgetShare) })}</span>}
      </div>
      {open && (
        <ol className="subs-list">
          {o.parts.map((p) => {
            const [pc, plKey] = STATE[p.status];
            const d = discOf(p);
            return (
              <li key={p.index} className="subs-item">
                <div className="orch-part-head">
                  <Avatar p={p} />
                  {d && <DisciplineBadge code={d.code} name={d.name} />}
                  <b>{p.label}</b>
                  <span className="grow" />
                  <span className={`t3-status ${pc}`}>{t(plKey)}{p.summary ? ` · ${fmtDuration(p.summary.wallMs)}` : ""}</span>
                </div>
                {p.task && <p className="t3-muted subs-task">{t("sub.task", { task: p.task })}</p>}
                {p.text && <p className="orch-text">{p.text.length > 600 ? `${p.text.slice(0, 599)}…` : p.text}</p>}
                {p.changeSetIds && p.changeSetIds.length > 0 && <p className="hint">{t("hub.stagedText", { sets: t("run.changeSets", { count: p.changeSetIds.length }) })}</p>}
                {p.childConversationId && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenChat(p.childConversationId!)}>
                    <i className="codicon codicon-link-external" aria-hidden="true" /> {p.changeSetIds?.length ? t("hub.reviewInChat") : t("hub.openItsChat")}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {o.message && o.status !== "finished" && o.status !== "running" && <p className="hint t3-muted">{o.message}</p>}
    </section>
  );
}

/** The card, with the children's stored events for the run summary's nested lanes once the run ended. */
export function OrchestrationCard({ o, onOpenChat, onChildEvents }: { o: ThreadOrchestration; onOpenChat: (conversationId: string) => void; onChildEvents: (conversationId: string, evs: BusEvent[]) => void }) {
  const core = useCore();
  const [now, setNow] = useState(() => Date.now());
  // Discipline profiles only when a subagent is a discipline agent (their codes and names).
  const disciplines = useCoreData("disciplines.list", o.kind === "subagents" && o.parts.some((p) => looksLikeDisciplineAgent(p.agentId)) ? {} : undefined).data;
  // Subagents: the "Working for" clock ticks while they run.
  useEffect(() => {
    if (o.kind !== "subagents" || o.status !== "running") return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [o.kind, o.status]);
  const chats = [...o.parts.map((p) => p.childConversationId), ...o.parts.map((p) => p.pick?.moderatorConversationId), ...(o.moderators ?? []).map((m) => m.childConversationId), o.judge?.childConversationId].filter((x): x is string => !!x);
  const key = chats.join("|");
  useEffect(() => {
    if (o.status === "running") return;
    let live = true;
    for (const id of new Set(chats)) core.call("conversation.events", { conversationId: id, afterSeq: 0 }).then((evs) => live && onChildEvents(id, evs), () => {});
    return () => {
      live = false;
    };
  }, [core, o.status, key, onChildEvents]); // eslint-disable-line react-hooks/exhaustive-deps
  if (o.kind === "subagents") return <SubagentsRowView o={o} onOpenChat={onOpenChat} now={now} {...(disciplines ? { disciplines } : {})} />;
  return <OrchestrationCardView o={o} onOpenChat={onOpenChat} />;
}

/** "Handed off from A to B", with the summary the next agent got. */
export function HandoffNote({ h }: { h: AgentHandoffPayload }) {
  const t = useT();
  return (
    <div className="turn compact-note handoff-note" role="note">
      <p className="t3-muted">
        <i className="codicon codicon-arrow-swap" aria-hidden="true" /> {t.rich(h.by === "agent" ? "hub.handedAgreed" : "hub.handed", { from: <b>{h.fromLabel}</b>, to: <b>{h.toLabel}</b> })}
        {h.note && <span> {t("chat.note", { note: h.note })}</span>}
      </p>
      <details>
        <summary className="t3-faint">{t("hub.showGot", { agent: h.toLabel, tokens: fmtTokens(h.tokens) })}</summary>
        <pre className="compact-summary">{h.summary}</pre>
      </details>
    </div>
  );
}

/** An agent's memory proposal: Accept, Edit or Reject. It is not used until the user accepts it. */
export function ProposalCard({ p, projectName, onAccept, onEdit, onReject }: {
  p: ThreadProposal;
  projectName?: string;
  /** acceptFlagged: the user's "Accept anyway" for text the scanner flagged (9.5). */
  onAccept: (acceptFlagged: boolean) => Promise<void>;
  onEdit: (body: string, kind: ThreadProposal["memory"]["kind"], inProject: boolean, acceptFlagged: boolean) => Promise<void>;
  onReject: () => Promise<void>;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  // An edit the scanner refused: shown with its findings and "Accept anyway".
  const [held, setHeld] = useState<{ body: string; kind: ThreadProposal["memory"]["kind"]; inProject: boolean }>();
  const run = (f: () => Promise<void>) => void f().catch((e: Error) => setError(e.message));
  const flags = held ? flagsOf(held.body) : (p.memory.flags ?? []);
  return (
    <section className="t3-card remember proposal" aria-label={t("hub.proposal")}>
      <div className="perm-head">
        <span className="t3-label">{t("hub.proposedBy", { agent: p.agentLabel })}</span>
        {p.via && <span className="t3-tag tag-via">{t("chat.via", { name: p.via })}</span>}
        <span className="t3-tag">{t(MEMORY_KIND_KEY[p.memory.kind])}</span>
        <span className="grow" />
        {p.status !== "proposed" && <span className={`t3-status ${p.status === "accepted" ? "t3-status--ok" : "t3-status--ring"}`}>{p.status === "accepted" ? t("hub.accepted") : t("hub.rejected")}</span>}
      </div>
      {editing ? (
        <MemoryForm initial={{ body: p.memory.body, kind: p.memory.kind, inProject: !!p.memory.projectId }} {...(projectName ? { projectName } : {})} submitLabel={t("hub.saveAccept")}
          onCancel={() => setEditing(false)} onSave={async (d) => {
            try {
              await onEdit(d.body, d.kind, d.inProject, false);
              setHeld(undefined);
            } catch (e) {
              if (!isFlaggedError((e as Error).message)) throw e;
              setHeld(d);
            }
            setEditing(false);
          }} />
      ) : (
        <p className={`mem-body${p.status === "rejected" ? " t3-faint" : ""}`}>{held?.body ?? p.memory.body}</p>
      )}
      {p.status === "proposed" && !editing && <ScanFlags flags={flags} />}
      {p.status === "proposed" && !editing && (
        <div className="perm-actions">
          {flags.length > 0 ? (
            <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => run(() => (held ? onEdit(held.body, held.kind, held.inProject, true) : onAccept(true)))}>{t("learn.acceptAnyway")}</button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => run(() => onAccept(false))}>{t("hub.accept")}</button>
          )}
          <button className="t3-btn t3-btn--sm" onClick={() => setEditing(true)}>{t("common.edit")}</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => run(onReject)}>{t("hub.reject")}</button>
        </div>
      )}
      {p.status === "proposed" && <p className="t3-faint hint">{t("hub.notUsed")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}

/** "Hand off to…": pick the agent that continues this chat, and an optional note. */
export function HandoffDialog({ agents, currentAgentId, onHandoff, onCancel }: { agents: AgentDescriptor[]; currentAgentId?: string; onHandoff: (agentId: string, note: string) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const choices = usableAgents(agents).filter((a) => a.id !== currentAgentId);
  const [picked, setAgentId] = useState("");
  const agentId = choices.some((a) => a.id === picked) ? picked : (choices[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("hub.handoffChat")}>
      <span className="t3-label">{t("hub.handoffChat")}</span>
      <p className="t3-faint hint">{t("hub.handoffHint")}</p>
      {choices.length === 0 ? <p className="t3-muted">{t("hub.noOther")}</p> : (
        <>
          <label className="t3-field">
            <span className="t3-label">{t("common.agent")}</span>
            <select className="t3-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="t3-field">
            <span className="t3-label">{t("hub.noteOptional")}</span>
            <textarea className="t3-textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("hub.firstDo")} />
          </label>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!agentId} onClick={() => void onHandoff(agentId, note.trim()).catch((e: Error) => setError(e.message))}>{t("chat.handOff")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** "Run pipeline": a saved pipeline and the task. Pipelines are edited in Connections → Agents. */
export function PipelineRunDialog({ pipelines, initialTask, onRun, onCancel }: { pipelines: Pipeline[]; initialTask?: string; onRun: (pipelineId: string, task: string) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const [picked, setId] = useState("");
  // The list may arrive after the dialog opened: the first pipeline until the user picks one.
  const id = pipelines.some((x) => x.id === picked) ? picked : (pipelines[0]?.id ?? "");
  const [task, setTask] = useState(initialTask ?? "");
  const [error, setError] = useState<string>();
  const p = pipelines.find((x) => x.id === id);
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("hub.runAPipeline")}>
      <span className="t3-label">{t("hub.runPipeline")}</span>
      {pipelines.length === 0 ? <p className="t3-muted">{t("hub.noPipeline")}</p> : (
        <>
          <label className="t3-field">
            <span className="t3-label">{t("run.pipeline")}</span>
            <select className="t3-select" value={id} onChange={(e) => setId(e.target.value)}>
              {pipelines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          {p && <p className="t3-faint hint">{p.steps.map((s, i) => `${i + 1}. ${s.agentId}`).join("  →  ")}</p>}
          <label className="t3-field">
            <span className="t3-label">{t("hub.task")}</span>
            <textarea className="t3-textarea" rows={2} value={task} onChange={(e) => setTask(e.target.value)} placeholder={t("hub.firstStep")} />
          </label>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!id || !task.trim()} onClick={() => void onRun(id, task.trim()).catch((e: Error) => setError(e.message))}>{t("hub.run")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** "Parallel + judge": 2–4 agents get the same task, a judge compares the answers. */
export function ParallelDialog({ agents, initialTask, onRun, onCancel }: { agents: AgentDescriptor[]; initialTask?: string; onRun: (q: { agentIds: string[]; judgeId: string; task: string; rubric?: string }) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const choices = usableAgents(agents);
  const [picked, setPicked] = useState<string[]>(choices.slice(0, 2).map((a) => a.id));
  const [judgeId, setJudgeId] = useState(choices[0]?.id ?? "");
  const [task, setTask] = useState(initialTask ?? "");
  const [rubric, setRubric] = useState("");
  const [error, setError] = useState<string>();
  const ok = picked.length >= 2 && picked.length <= 4 && !!judgeId && !!task.trim();
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 4 ? x : [...x, id]));
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("hub.parallelRun")}>
      <span className="t3-label">{t("run.parallelJudge")}</span>
      <p className="t3-faint hint">{t("hub.parallelHint")}</p>
      <fieldset className="hub-agents">
        <legend className="t3-label">{t("hub.agents24")}</legend>
        {choices.map((a) => (
          <label key={a.id} className="agent-check">
            <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} />
            <span>{a.name}</span>
          </label>
        ))}
      </fieldset>
      <label className="t3-field">
        <span className="t3-label">{t("run.laneJudge")}</span>
        <select className="t3-select" value={judgeId} onChange={(e) => setJudgeId(e.target.value)}>
          {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("hub.task")}</span>
        <textarea className="t3-textarea" rows={2} value={task} onChange={(e) => setTask(e.target.value)} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("hub.rubricOpt")}</span>
        <input className="t3-input" value={rubric} onChange={(e) => setRubric(e.target.value)} placeholder={t("hub.rubricPh")} />
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!ok} onClick={() => void onRun({ agentIds: picked, judgeId, task: task.trim(), ...(rubric.trim() ? { rubric: rubric.trim() } : {}) }).catch((e: Error) => setError(e.message))}>{t("hub.run")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** What a group chat request needs: 2–5 different agents, a moderator, a task and 1–20 turns. Pure, for the dialog and its tests. */
export function groupRequestOk(q: { agentIds: readonly string[]; moderator: string; task: string; maxTurns: number }): boolean {
  return q.agentIds.length >= HUB2_DEFAULTS.groupMin && q.agentIds.length <= HUB2_DEFAULTS.groupMax && new Set(q.agentIds).size === q.agentIds.length
    && !!q.moderator && !!q.task.trim() && Number.isInteger(q.maxTurns) && q.maxTurns >= 1 && q.maxTurns <= HUB2_DEFAULTS.groupTurnsMax;
}

/** "Group chat": 2–5 agents share one conversation; round-robin or a moderator agent picks who speaks next. */
export function GroupDialog({ agents, initialTask, onRun, onCancel }: { agents: AgentDescriptor[]; initialTask?: string; onRun: (q: { agentIds: string[]; moderator: string; task: string; maxTurns: number }) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const choices = usableAgents(agents);
  const [picked, setPicked] = useState<string[]>(choices.slice(0, 2).map((a) => a.id));
  const [moderator, setModerator] = useState<string>(ROUND_ROBIN);
  const [maxTurns, setMaxTurns] = useState<number>(HUB2_DEFAULTS.groupTurns);
  const [task, setTask] = useState(initialTask ?? "");
  const [error, setError] = useState<string>();
  const ok = groupRequestOk({ agentIds: picked, moderator, task, maxTurns });
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= HUB2_DEFAULTS.groupMax ? x : [...x, id]));
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("run.group")}>
      <span className="t3-label">{t("run.group")}</span>
      <p className="t3-faint hint">{t("hub.groupHint")}</p>
      <fieldset className="hub-agents">
        <legend className="t3-label">{t("hub.agents25")}</legend>
        {choices.map((a) => (
          <label key={a.id} className="agent-check">
            <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} />
            <span>{a.name}</span>
          </label>
        ))}
      </fieldset>
      <label className="t3-field">
        <span className="t3-label">{t("run.laneModerator")}</span>
        <select className="t3-select" value={moderator} onChange={(e) => setModerator(e.target.value)}>
          <option value={ROUND_ROBIN}>{t("hub.roundRobin")}</option>
          {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("hub.maxTurns")}</span>
        <input className="t3-input t3-data" type="number" min={1} max={HUB2_DEFAULTS.groupTurnsMax} value={maxTurns} onChange={(e) => setMaxTurns(Math.min(HUB2_DEFAULTS.groupTurnsMax, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("hub.task")}</span>
        <textarea className="t3-textarea" rows={2} value={task} onChange={(e) => setTask(e.target.value)} />
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!ok} onClick={() => void onRun({ agentIds: picked, moderator, task: task.trim(), maxTurns }).catch((e: Error) => setError(e.message))}>{t("hub.run")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}
