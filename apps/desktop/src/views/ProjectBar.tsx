import { useAppState } from "../core/appState";
import { useT } from "../i18n";

/**
 * The project bar under the title bar: the one project picker of the app. Chat, Drawings,
 * Models, Knowledge, Memory and the rest all work on the project chosen here.
 */
export function ProjectBar() {
  const t = useT();
  const { projects, project, projectId, setProjectId, openProjectDialog } = useAppState();
  return (
    <div className="projectbar t3-tile" role="region" aria-label={t("project.bar")}>
      <i className="codicon codicon-folder projectbar-icon" aria-hidden="true" />
      <select className="t3-select projectbar-select" aria-label={t("chat.project")} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      {project && (project.rootFolder ? (
        <span className="projectbar-folder t3-faint t3-data" title={project.rootFolder}>{project.rootFolder}</span>
      ) : (
        <NoFolderButton />
      ))}
      <span className="grow" />
      <button type="button" className="t3-icon-btn" title={t("chat.projectSettings")} aria-label={t("chat.projectSettings")} disabled={!project} onClick={() => openProjectDialog({ mode: "edit" })}>
        <i className="codicon codicon-settings-gear" aria-hidden="true" />
      </button>
      <button type="button" className="t3-icon-btn" title={t("project.newProject")} aria-label={t("project.newProject")} onClick={() => openProjectDialog({ mode: "new" })}>
        <i className="codicon codicon-new-folder" aria-hidden="true" />
      </button>
    </div>
  );
}

/** "Choose folder…": opens the project dialog at the folder field. Every "this project has no folder" note has one. */
export function NoFolderButton({ className = "t3-btn t3-btn--sm" }: { className?: string }) {
  const t = useT();
  const { project, openProjectDialog } = useAppState();
  return (
    <button type="button" className={className} disabled={!project} onClick={() => openProjectDialog({ mode: "edit", focus: "folder" })}>
      <i className="codicon codicon-folder-opened" aria-hidden="true" />
      {t("project.chooseFolder")}
    </button>
  );
}

/** A "this project has no folder" note with the way out next to it. */
export function NoFolderNote({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`no-folder ${className}`.trim()}>
      <p className="t3-muted">{text}</p>
      <NoFolderButton />
    </div>
  );
}
