import type { Conversation, DeviceScope, Project } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const age = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86_400)} d`;
};

/** The chat list on a phone, newest first, with the project of each chat. */
/** onBatch opens the batch runs (the small "Batch" entry). */
export function RemoteChats({ scopes, onOpen, onBatch }: { scopes: DeviceScope[]; onOpen: (id: string) => void; onBatch?: () => void }) {
  const core = useCore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [convs, setConvs] = useState<Conversation[]>();
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState<string>();
  const canRead = scopes.includes("read");

  useEffect(() => {
    if (!canRead) return;
    core.call("project.list", {}).then(setProjects, () => {});
    core.call("conversation.list", {}).then(setConvs, (e: Error) => setError(e.message));
  }, [core, canRead]);

  const newChat = async () => {
    setError(undefined);
    try {
      const pid = projectId || projects[0]?.id;
      const c = await core.call("conversation.create", pid ? { projectId: pid } : {});
      onOpen(c.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!canRead) return <main className="remote-page"><p className="t3-muted">This device may not read chats. Allow it in Settings → Devices on the PC.</p></main>;
  const shown = (convs ?? []).filter((c) => !projectId || c.projectId === projectId);
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "";

  return (
    <main className="remote-page">
      <div className="remote-head">
        <h1 className="t3-title">Chats</h1>
        <span className="grow" />
        {onBatch && (scopes.includes("send") || scopes.includes("approve")) && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onBatch}>
            <i className="codicon codicon-files" aria-hidden="true" /> Batch
          </button>
        )}
        {scopes.includes("send") && (
          <button className="t3-btn t3-btn--sm" onClick={() => void newChat()}>
            <i className="codicon codicon-add" aria-hidden="true" /> New chat
          </button>
        )}
      </div>
      {projects.length > 1 && (
        <select className="t3-select remote-filter" aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      {convs && shown.length === 0 && <p className="t3-muted">No chats yet.</p>}
      <ul className="remote-list">
        {shown.map((c) => (
          <li key={c.id}>
            <button className="remote-row" onClick={() => onOpen(c.id)}>
              <span className="remote-row-title">{c.title}</span>
              <span className="t3-faint remote-row-sub">
                {projectName(c.projectId)}
                <span className="t3-data">{age(c.updatedAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
