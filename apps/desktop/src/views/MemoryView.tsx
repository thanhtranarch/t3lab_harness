import type { ContextSettings, Memory, MemoryStatus, Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { groupMemories } from "../core/context";
import { useCore } from "../core/useCore";
import { KIND_LABEL, MemoryForm, type MemoryDraft } from "./MemoryForm";

const SECTIONS: { status: MemoryStatus; title: string; empty: string }[] = [
  { status: "proposed", title: "Waiting for you", empty: "" },
  { status: "active", title: "Active", empty: "No memories yet. Add one above, or use Remember this on a chat message." },
  { status: "archived", title: "Archived", empty: "" },
];

function MemoryRow({ m, projects, currentProjectId, onChange, onOpenChat }: { m: Memory; projects: Project[]; currentProjectId: string; onChange: () => void; onOpenChat: (conversationId: string) => void }) {
  const core = useCore();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const project = projects.find((p) => p.id === m.projectId);
  const target = project ?? projects.find((p) => p.id === currentProjectId);
  const run = (p: Promise<unknown>) => p.then(onChange, (e: Error) => setError(e.message));
  if (editing) {
    return (
      <li className="mem-item">
        <MemoryForm initial={{ body: m.body, kind: m.kind, inProject: !!m.projectId }} {...(target ? { projectName: target.name } : {})} submitLabel="Save"
          onCancel={() => setEditing(false)}
          onSave={async (d) => {
            await core.call("memory.update", { id: m.id, body: d.body, kind: d.kind, projectId: d.inProject ? (target?.id ?? null) : null });
            setEditing(false);
            onChange();
          }} />
      </li>
    );
  }
  return (
    <li className="mem-item">
      <div className="mem-head">
        <span className="t3-tag">{KIND_LABEL[m.kind]}</span>
        <span className="t3-faint mem-scope">{project ? project.name : "All projects"}</span>
        {m.source && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title="Open the chat it came from" onClick={() => onOpenChat(m.source!.conversationId)}>
            <i className="codicon codicon-comment" aria-hidden="true" /> From a chat
          </button>
        )}
        <span className="grow" />
        {m.status === "proposed" && <button className="t3-btn t3-btn--sm" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}>Accept</button>}
        <button className="t3-icon-btn" title="Edit" onClick={() => setEditing(true)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
        {m.status === "active" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void run(core.call("memory.update", { id: m.id, status: "archived" }))}>Archive</button>}
        {m.status === "archived" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}>Restore</button>}
        <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => void run(core.call("memory.delete", { id: m.id }))}>{m.status === "proposed" ? "Reject" : "Delete"}</button>
      </div>
      <p className="mem-body">{m.body}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
    </li>
  );
}

function ContextSettingsForm() {
  const core = useCore();
  const [draft, setDraft] = useState<ContextSettings>();
  const [defaults, setDefaults] = useState<ContextSettings>();
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  useEffect(() => {
    core.call("context.settings", {}).then((r) => (setDraft(r.settings), setDefaults(r.defaults)), (e: Error) => setStatus({ ok: false, text: e.message }));
  }, [core]);
  if (!draft) return status ? <p className="hint err">{status.text}</p> : null;
  const set = (p: Partial<ContextSettings>) => (setDraft({ ...draft, ...p }), setStatus(undefined));
  const save = () => core.call("context.setSettings", { settings: draft }).then((s) => (setDraft(s), setStatus({ ok: true, text: "Saved." })), (e: Error) => setStatus({ ok: false, text: e.message }));
  return (
    <>
      <p className="t3-muted lead">
        When the next request passes this share of the model's context window, older turns are replaced by a summary written by the same
        model (the offline mock makes a plain extract). The project instructions, memories and the latest turns are always kept. The chat
        still shows every message and the summary.
      </p>
      <table className="t3-table mem-settings">
        <tbody>
          <tr>
            <td>Summarise at</td>
            <td className="t3-muted">Share of the model's window</td>
            <td>
              <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={95} step={5} aria-label="Summarise at" value={Math.round(draft.compactAt * 100)} onChange={(e) => set({ compactAt: Math.min(95, Math.max(10, Number(e.target.value) || 80)) / 100 })} />
                <span className="t3-faint">%</span>
              </span>
            </td>
          </tr>
          <tr>
            <td>Recent turns</td>
            <td className="t3-muted">Share of the window kept as whole recent turns when older ones are summarised</td>
            <td>
              <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={5} max={80} step={5} aria-label="Recent turns share" value={Math.round(draft.keepShare * 100)} onChange={(e) => set({ keepShare: Math.min(80, Math.max(5, Number(e.target.value) || 30)) / 100 })} />
                <span className="t3-faint">%</span>
              </span>
            </td>
          </tr>
          <tr>
            <td>Turns kept</td>
            <td className="t3-muted">At least this many latest questions, with their answers and tool results, are never summarised</td>
            <td>
              <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={1} max={20} aria-label="Turns kept" value={draft.keepTurns} onChange={(e) => set({ keepTurns: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
                <span className="t3-faint">turns</span>
              </span>
            </td>
          </tr>
          <tr>
            <td>Context window</td>
            <td className="t3-muted">Use this instead of what the provider reports, e.g. a local server started with a smaller context. Empty: the provider's value</td>
            <td>
              <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={256} step={1024} aria-label="Context window" placeholder="Model" value={draft.windowOverride ?? ""} onChange={(e) => set({ windowOverride: Math.round(Number(e.target.value)) >= 256 ? Math.round(Number(e.target.value)) : null })} />
                <span className="t3-faint">tokens</span>
              </span>
            </td>
          </tr>
          <tr>
            <td>Max attachment share</td>
            <td className="t3-muted">Part of the free window (after instructions, tools and history) all attachments of a message may use; one file gets half of it. Set it per model in the Context Inspector</td>
            <td>
              <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={90} step={5} aria-label="Max attachment share" value={Math.round(draft.attachmentShare * 100)} onChange={(e) => set({ attachmentShare: Math.min(90, Math.max(10, Number(e.target.value) || 50)) / 100 })} />
                <span className="t3-faint">%</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="perm-actions mem-actions">
        <button className="t3-btn t3-btn--sm" onClick={() => void save()}>Save context settings</button>
        {defaults && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => set(defaults)}>Defaults</button>}
        {status && <span className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</span>}
      </div>
    </>
  );
}

/** Memory (screen 5): what the app remembers, per project and for all projects (7.5). */
export function MemoryView() {
  const core = useCore();
  const app = useAppState();
  const { projectId, setProjectId } = app;
  const [projects, setProjects] = useState<Project[]>([]);
  const [memories, setMemories] = useState<Memory[]>();
  const [error, setError] = useState<string>();
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);

  const load = useCallback(() => {
    if (!projectId) return;
    core.call("memory.list", { projectId }).then((m) => (setMemories(m), setError(undefined)), (e: Error) => setError(e.message));
  }, [core, projectId]);
  useEffect(load, [load]);

  const project = projects.find((p) => p.id === projectId);
  const groups = groupMemories(memories ?? []);
  const add = async (d: MemoryDraft) => {
    await core.call("memory.create", { projectId: d.inProject ? projectId : null, kind: d.kind, body: d.body });
    setFormKey((k) => k + 1);
    load();
  };
  const openChat = (conversationId: string) => {
    app.setConversationId(conversationId);
    app.setView("chat");
  };

  return (
    <main className="main-span t3-tile scroll-view" aria-label="Memory">
      <h1 className="t3-display">Memory</h1>
      <p className="t3-muted lead">
        Short facts the assistant gets at the start of every chat, after the project instructions. Only memories you add or accept are
        sent; nothing is remembered without you. Archive a memory to stop sending it.
      </p>
      <div className="mem-project">
        <label className="t3-field">
          <span className="t3-label">Project</span>
          <select className="t3-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <section className="t3-card mem-add" aria-label="Add a memory">
        <MemoryForm key={formKey} initial={{ body: "", kind: "fact", inProject: true }} projectName={project?.name ?? ""} submitLabel="Add memory" primary onSave={add} />
      </section>
      {error && <p className="hint err" role="alert">{error}</p>}
      {SECTIONS.map((s) => {
        const list = groups[s.status];
        if (!list.length && !s.empty) return null;
        return (
          <section key={s.status}>
            <h2 className="t3-title section">{s.title} <span className="t3-faint t3-data">{list.length}</span></h2>
            {!list.length && <p className="t3-muted hint">{s.empty}</p>}
            <ul className="mem-list">
              {list.map((m) => <MemoryRow key={m.id} m={m} projects={projects} currentProjectId={projectId} onChange={load} onOpenChat={openChat} />)}
            </ul>
          </section>
        );
      })}
      <h2 className="t3-title section">Context</h2>
      <ContextSettingsForm />
    </main>
  );
}
