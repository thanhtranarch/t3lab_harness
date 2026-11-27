/**
 * Hub 2 in the chat (docs/architecture.md 5.6): pipeline and parallel + judge cards, the
 * handoff note row, memory proposal cards, and the small dialogs that start them.
 */
import type { AgentDescriptor, AgentHandoffPayload, BusEvent, Pipeline } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { fmtTokens } from "../core/context";
import { fmtDuration } from "../core/runView";
import type { ThreadOrchestration, ThreadPart, ThreadProposal } from "../core/thread";
import { useCore } from "../core/useCore";
import { KIND_LABEL, MemoryForm } from "./MemoryForm";

const STATE: Record<ThreadPart["status"], [string, string]> = {
  waiting: ["t3-status--ring", "Waiting"],
  running: ["t3-status--run", "Working"],
  finished: ["t3-status--ok", "Done"],
  failed: ["t3-status--err", "Failed"],
  cancelled: ["t3-status--ring", "Stopped"],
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
  const [cls, label] = STATE[o.status];
  const pipeline = o.kind === "pipeline";
  const chosen = o.judge?.choice ?? null;
  return (
    <section className={`orch t3-card orch--${o.kind}`} aria-label={pipeline ? `Pipeline ${o.name}` : "Parallel run with a judge"}>
      <div className="perm-head">
        <span className="t3-label">{pipeline ? `Pipeline · ${o.name}` : "Parallel + judge"}</span>
        <span className={`t3-status ${cls}`}>{label}</span>
        {o.by === "agent" && <span className="t3-tag">started by an agent</span>}
        <span className="grow" />
        {o.budgetShare !== undefined && <span className="t3-data t3-faint">{fmtTokens(o.budgetShare)} tokens each</span>}
      </div>
      <p className="t3-muted orch-task">{o.task}</p>
      {o.rubric && <p className="t3-faint hint">Rubric: {o.rubric}</p>}
      <ol className={pipeline ? "orch-steps" : "orch-lanes"}>
        {o.parts.map((p) => {
          const [pc, pl] = STATE[p.status];
          const win = !pipeline && chosen === p.index;
          return (
            <li key={p.index} className={`orch-part${win ? " orch-part--chosen" : ""}${p.sets === "discarded" ? " orch-part--discarded" : ""}`}>
              <div className="orch-part-head">
                <span className={`t3-status ${pc}`} aria-hidden="true" />
                <span className="t3-label">{pipeline ? `Step ${p.index + 1}` : `Answer ${letter(p.index)}`}</span>
                <b>{p.label}</b>
                <span className="grow" />
                <span className="t3-faint tool-state">{win ? (o.judge?.merged ? "Merge base" : "Chosen") : pl}{p.summary ? ` · ${fmtDuration(p.summary.wallMs)}` : ""}</span>
              </div>
              {p.text && <p className="orch-text">{p.text.length > 600 ? `${p.text.slice(0, 599)}…` : p.text}</p>}
              {p.changeSetIds && p.changeSetIds.length > 0 && (
                <p className={`hint ${p.sets === "discarded" ? "t3-faint" : ""}`}>
                  {p.sets === "discarded" ? <><span className="t3-tag">Discarded</span> {p.note}</> : p.sets === "kept" ? <><span className="t3-tag tag-write">Kept for review</span> {p.changeSetIds.length} change set{p.changeSetIds.length === 1 ? "" : "s"} in its chat. Nothing is applied.</> : <>{p.changeSetIds.length} change set{p.changeSetIds.length === 1 ? "" : "s"} staged in its own chat</>}
                </p>
              )}
              {p.childConversationId && (
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenChat(p.childConversationId!)}>
                  <i className="codicon codicon-link-external" aria-hidden="true" /> {p.sets === "kept" ? "Review in its chat" : "Open its chat"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {!pipeline && o.judge && (o.status !== "running" || o.judge.reason) && (
        <div className="orch-judge">
          <span className="t3-label">Judge · {o.judge.label}</span>
          {chosen !== null ? <p><b>{o.judge.merged ? `Merged, on answer ${letter(chosen)}` : `Chose answer ${letter(chosen)}`}</b> ({o.parts[chosen]?.label}). {o.judge.reason}</p> : <p className="t3-muted">{o.message ?? "No answer was chosen."}</p>}
        </div>
      )}
      {pipeline && o.message && o.status !== "finished" && <p className="hint err">{o.message}</p>}
    </section>
  );
}

/** The card, with the children's stored events for the run summary's nested lanes once the run ended. */
export function OrchestrationCard({ o, onOpenChat, onChildEvents }: { o: ThreadOrchestration; onOpenChat: (conversationId: string) => void; onChildEvents: (conversationId: string, evs: BusEvent[]) => void }) {
  const core = useCore();
  const chats = [...o.parts.map((p) => p.childConversationId), o.judge?.childConversationId].filter((x): x is string => !!x);
  const key = chats.join("|");
  useEffect(() => {
    if (o.status === "running") return;
    let live = true;
    for (const id of new Set(chats)) core.call("conversation.events", { conversationId: id, afterSeq: 0 }).then((evs) => live && onChildEvents(id, evs), () => {});
    return () => {
      live = false;
    };
  }, [core, o.status, key, onChildEvents]); // eslint-disable-line react-hooks/exhaustive-deps
  return <OrchestrationCardView o={o} onOpenChat={onOpenChat} />;
}

/** "Handed off from A to B", with the summary the next agent got. */
export function HandoffNote({ h }: { h: AgentHandoffPayload }) {
  return (
    <div className="turn compact-note handoff-note" role="note">
      <p className="t3-muted">
        <i className="codicon codicon-arrow-swap" aria-hidden="true" /> Handed off from <b>{h.fromLabel}</b> to <b>{h.toLabel}</b>{h.by === "agent" ? " (you agreed)" : ""}.
        {h.note && <span> Note: {h.note}</span>}
      </p>
      <details>
        <summary className="t3-faint">Show what {h.toLabel} got (about {fmtTokens(h.tokens)} tokens: summary, recent turns, open changes, memories)</summary>
        <pre className="compact-summary">{h.summary}</pre>
      </details>
    </div>
  );
}

/** An agent's memory proposal: Accept, Edit or Reject. It is not used until the user accepts it. */
export function ProposalCard({ p, projectName, onAccept, onEdit, onReject }: { p: ThreadProposal; projectName?: string; onAccept: () => Promise<void>; onEdit: (body: string, kind: ThreadProposal["memory"]["kind"], inProject: boolean) => Promise<void>; onReject: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const run = (f: () => Promise<void>) => void f().catch((e: Error) => setError(e.message));
  return (
    <section className="t3-card remember proposal" aria-label="Memory proposal">
      <div className="perm-head">
        <span className="t3-label">Memory proposed by {p.agentLabel}</span>
        {p.via && <span className="t3-tag tag-via">via {p.via}</span>}
        <span className="t3-tag">{KIND_LABEL[p.memory.kind]}</span>
        <span className="grow" />
        {p.status !== "proposed" && <span className={`t3-status ${p.status === "accepted" ? "t3-status--ok" : "t3-status--ring"}`}>{p.status === "accepted" ? "Accepted" : "Rejected"}</span>}
      </div>
      {editing ? (
        <MemoryForm initial={{ body: p.memory.body, kind: p.memory.kind, inProject: !!p.memory.projectId }} {...(projectName ? { projectName } : {})} submitLabel="Save and accept"
          onCancel={() => setEditing(false)} onSave={async (d) => {
            await onEdit(d.body, d.kind, d.inProject);
            setEditing(false);
          }} />
      ) : (
        <p className={`mem-body${p.status === "rejected" ? " t3-faint" : ""}`}>{p.memory.body}</p>
      )}
      {p.status === "proposed" && !editing && (
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => run(onAccept)}>Accept</button>
          <button className="t3-btn t3-btn--sm" onClick={() => setEditing(true)}>Edit</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => run(onReject)}>Reject</button>
        </div>
      )}
      {p.status === "proposed" && <p className="t3-faint hint">Not used until you accept it. Also in Memory → Waiting for you.</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}

/** "Hand off to…": pick the agent that continues this chat, and an optional note. */
export function HandoffDialog({ agents, currentAgentId, onHandoff, onCancel }: { agents: AgentDescriptor[]; currentAgentId?: string; onHandoff: (agentId: string, note: string) => Promise<void>; onCancel: () => void }) {
  const choices = usableAgents(agents).filter((a) => a.id !== currentAgentId);
  const [picked, setAgentId] = useState("");
  const agentId = choices.some((a) => a.id === picked) ? picked : (choices[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label="Hand off this chat">
      <span className="t3-label">Hand off this chat</span>
      <p className="t3-faint hint">The agent continues in this chat. It gets a summary (earlier turns, the latest turns, open change sets and memories), not the whole chat.</p>
      {choices.length === 0 ? <p className="t3-muted">No other agent can take this chat. Turn one on, with "Can be delegated to", in Connections → Agents.</p> : (
        <>
          <label className="t3-field">
            <span className="t3-label">Agent</span>
            <select className="t3-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="t3-field">
            <span className="t3-label">Note (optional)</span>
            <textarea className="t3-textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it should do first" />
          </label>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!agentId} onClick={() => void onHandoff(agentId, note.trim()).catch((e: Error) => setError(e.message))}>Hand off</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

/** "Run pipeline": a saved pipeline and the task. Pipelines are edited in Connections → Agents. */
export function PipelineRunDialog({ pipelines, initialTask, onRun, onCancel }: { pipelines: Pipeline[]; initialTask?: string; onRun: (pipelineId: string, task: string) => Promise<void>; onCancel: () => void }) {
  const [picked, setId] = useState("");
  // The list may arrive after the dialog opened: the first pipeline until the user picks one.
  const id = pipelines.some((x) => x.id === picked) ? picked : (pipelines[0]?.id ?? "");
  const [task, setTask] = useState(initialTask ?? "");
  const [error, setError] = useState<string>();
  const p = pipelines.find((x) => x.id === id);
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label="Run a pipeline">
      <span className="t3-label">Run pipeline</span>
      {pipelines.length === 0 ? <p className="t3-muted">No pipeline is saved yet. Make one in Connections → Agents → Pipelines.</p> : (
        <>
          <label className="t3-field">
            <span className="t3-label">Pipeline</span>
            <select className="t3-select" value={id} onChange={(e) => setId(e.target.value)}>
              {pipelines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          {p && <p className="t3-faint hint">{p.steps.map((s, i) => `${i + 1}. ${s.agentId}`).join("  →  ")}</p>}
          <label className="t3-field">
            <span className="t3-label">Task</span>
            <textarea className="t3-textarea" rows={2} value={task} onChange={(e) => setTask(e.target.value)} placeholder="What the first step starts from" />
          </label>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!id || !task.trim()} onClick={() => void onRun(id, task.trim()).catch((e: Error) => setError(e.message))}>Run</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

/** "Parallel + judge": 2–4 agents get the same task, a judge compares the answers. */
export function ParallelDialog({ agents, initialTask, onRun, onCancel }: { agents: AgentDescriptor[]; initialTask?: string; onRun: (q: { agentIds: string[]; judgeId: string; task: string; rubric?: string }) => Promise<void>; onCancel: () => void }) {
  const choices = usableAgents(agents);
  const [picked, setPicked] = useState<string[]>(choices.slice(0, 2).map((a) => a.id));
  const [judgeId, setJudgeId] = useState(choices[0]?.id ?? "");
  const [task, setTask] = useState(initialTask ?? "");
  const [rubric, setRubric] = useState("");
  const [error, setError] = useState<string>();
  const ok = picked.length >= 2 && picked.length <= 4 && !!judgeId && !!task.trim();
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 4 ? x : [...x, id]));
  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label="Parallel run with a judge">
      <span className="t3-label">Parallel + judge</span>
      <p className="t3-faint hint">Each agent works apart; its changes are staged in its own chat. After the judge chooses, only the chosen answer's changes stay for your review; nothing is applied.</p>
      <fieldset className="hub-agents">
        <legend className="t3-label">Agents (2 to 4)</legend>
        {choices.map((a) => (
          <label key={a.id} className="agent-check">
            <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} />
            <span>{a.name}</span>
          </label>
        ))}
      </fieldset>
      <label className="t3-field">
        <span className="t3-label">Judge</span>
        <select className="t3-select" value={judgeId} onChange={(e) => setJudgeId(e.target.value)}>
          {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">Task</span>
        <textarea className="t3-textarea" rows={2} value={task} onChange={(e) => setTask(e.target.value)} />
      </label>
      <label className="t3-field">
        <span className="t3-label">Rubric (optional)</span>
        <input className="t3-input" value={rubric} onChange={(e) => setRubric(e.target.value)} placeholder="Correct, complete, cites the spec" />
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!ok} onClick={() => void onRun({ agentIds: picked, judgeId, task: task.trim(), ...(rubric.trim() ? { rubric: rubric.trim() } : {}) }).catch((e: Error) => setError(e.message))}>Run</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
