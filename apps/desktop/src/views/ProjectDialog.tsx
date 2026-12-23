import type { CheckDef, DisciplineProfile, Project } from "@t3lab/protocol";
import { ScanFlags, flagsOf, isFlaggedError } from "./LearningParts";
import { useEffect, useRef, useState } from "react";
import { useAppState, type ProjectDialogRequest } from "../core/appState";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { FolderField } from "./FolderField";
import { ProjectChecksView } from "./ProjectChecks";
import { ProjectHealth } from "./ProjectHealth";

/** What the dialog's fields hold. */
export interface ProjectForm {
  name: string;
  folder: string;
  instructions: string;
}

export const formOf = (p: Project | undefined): ProjectForm => ({ name: p?.name ?? "", folder: p?.rootFolder ?? "", instructions: p?.instructions ?? "" });

/** The fields that changed, for project.update; undefined when nothing did. An empty name keeps the old one. */
export function projectPatch(p: Project, f: ProjectForm): { name?: string; instructions?: string; rootFolder?: string | null } | undefined {
  const name = f.name.trim() || p.name;
  const rootFolder = f.folder.trim() || null;
  const patch = {
    ...(name !== p.name ? { name } : {}),
    ...(f.instructions !== p.instructions ? { instructions: f.instructions } : {}),
    ...(rootFolder !== p.rootFolder ? { rootFolder } : {}),
  };
  return Object.keys(patch).length ? patch : undefined;
}

/** A folder's last part, for a new project's name; "" for a root (a drive, "/"). */
export function folderName(path: string): string {
  const last = path.trim().split(/[\\/]+/).filter(Boolean).pop() ?? "";
  return /^[a-z]:$/i.test(last) ? "" : last.slice(0, 120);
}

export const sameChecks = (a: CheckDef[], b: CheckDef[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The project dialog, opened from the project bar or a "Choose folder…" button: name, folder,
 * instructions and the checks after Apply of the current project, or a new project. Nothing is
 * saved until Save (or Create project); Cancel and Escape drop every change, the checks included.
 */
export function ProjectDialog({ request, onClose }: { request: ProjectDialogRequest; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const { project: current, projects, setProjectId, refreshProjects } = useAppState();
  const isNew = request.mode === "new";
  // The project the dialog opened on; a refresh of the list does not change what is being edited.
  const [project] = useState(isNew ? undefined : current);
  const [form, setForm] = useState<ProjectForm>(() => formOf(project));
  const set = (p: Partial<ProjectForm>) => setForm((f) => ({ ...f, ...p }));
  /** The user wrote the name: the folder no longer names the new project. */
  const nameTyped = useRef(false);
  const setFolder = (folder: string) => set({ folder, ...(isNew && !nameTyped.current ? { name: folderName(folder) } : {}) });
  const [checks, setChecks] = useState<{ saved: CheckDef[]; draft: CheckDef[]; defaults: boolean }>();
  const [checksError, setChecksError] = useState<string>();
  const [disciplines, setDisciplines] = useState<DisciplineProfile[]>();
  /** LM08: "local only" as saved, and as the switch shows now. */
  const [localOnly, setLocalOnly] = useState<{ saved: boolean; draft: boolean }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
    (request.mode === "edit" && request.focus === "folder" ? folderInput : nameInput).current?.focus();
  }, [request]);

  useEffect(() => {
    if (!project) return;
    core.call("checks.get", { projectId: project.id }).then(
      (c) => setChecks({ saved: c.checks, draft: c.checks, defaults: c.defaults }),
      (e: Error) => setChecksError(e.message),
    );
    // "Add checks of a discipline": without the list the picker is not shown.
    core.call("disciplines.list", {}).then(setDisciplines, () => setDisciplines(undefined));
    core.call("fallback.get", {}).then((f) => { const on = (f.localOnly ?? []).includes(project.id); setLocalOnly({ saved: on, draft: on }); }, () => setLocalOnly(undefined));
  }, [core, project]);

  if (!isNew && !project) return null;

  const save = async (acceptFlagged = false) => {
    setError(undefined);
    setBusy(true);
    try {
      if (!project) {
        const p = await core.call("project.create", {
          name: form.name.trim(),
          ...(form.folder.trim() ? { rootFolder: form.folder.trim() } : {}),
          ...(form.instructions ? { instructions: form.instructions } : {}),
          ...(acceptFlagged ? { acceptFlagged } : {}),
        });
        await refreshProjects();
        setProjectId(p.id);
        return onClose();
      }
      const patch = projectPatch(project, form);
      if (patch) await core.call("project.update", { id: project.id, ...patch, ...(acceptFlagged ? { acceptFlagged } : {}) });
      if (checks && !sameChecks(checks.saved, checks.draft)) await core.call("checks.set", { projectId: project.id, checks: checks.draft });
      if (localOnly && localOnly.draft !== localOnly.saved) await core.call("fallback.localOnly", { projectId: project.id, on: localOnly.draft });
      await refreshProjects();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void refreshProjects();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!project) return;
    setError(undefined);
    setBusy(true);
    try {
      await core.call("project.delete", { id: project.id });
      const next = projects.find((p) => p.id !== project.id);
      await refreshProjects();
      if (next) setProjectId(next.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  const onlyProject = projects.length <= 1;
  const title = isNew ? t("project.newTitle") : t("project.settingsTitle");
  return (
    <dialog ref={dialog} className="proj-dialog" aria-labelledby="proj-dialog-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <div className="proj-dialog-form">
        <div className="proj-dialog-head">
          <h2 id="proj-dialog-title" className="t3-title">{title}</h2>
          <button type="button" className="t3-icon-btn" aria-label={t("common.close")} onClick={onClose} disabled={busy}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        <div className="proj-dialog-body">
          <label className="t3-field">
            <span className="t3-label">{t("common.name")}</span>
            <input ref={nameInput} className="t3-input" value={form.name} maxLength={120} required placeholder={t("project.namePh")} onChange={(e) => { nameTyped.current = !!e.target.value.trim(); set({ name: e.target.value }); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !busy && form.name.trim()) void save(); }} />
          </label>
          <label className={`t3-field${request.mode === "edit" && request.focus === "folder" ? " proj-dialog-focus" : ""}`}>
            <span className="t3-label">{t("chat.projectFolder")}</span>
            <FolderField ref={folderInput} value={form.folder} onChange={setFolder} placeholder="C:\Projects\Riverside" />
            <span className="t3-faint hint">{isNew ? t("project.folderHintNew") : t("chat.folderHint")}</span>
          </label>
          <label className="t3-field">
            <span className="t3-label">{t("chat.instructions")}</span>
            <textarea className="t3-textarea" rows={4} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder={t("chat.instructionsPh")} />
          </label>
          {project && checks && <ProjectChecksView checks={checks.draft} defaults={checks.defaults && sameChecks(checks.saved, checks.draft)} {...(disciplines ? { disciplines } : {})} onChange={(draft) => setChecks({ ...checks, draft })} />}
          {project && checksError && <p className="hint err">{checksError}</p>}
          {project && <ProjectHealth projectId={project.id} />}
          {project && localOnly && (
            <label className="kb-check">
              <input type="checkbox" checked={localOnly.draft} onChange={(e) => setLocalOnly({ ...localOnly, draft: e.target.checked })} />
              {" "}{t("lm.localOnly")}
              <span className="t3-faint hint">{t("lm.localOnlyHint")}</span>
            </label>
          )}
        </div>
        {isFlaggedError(error) ? (
          <div className="proj-dialog-error">
            <ScanFlags flags={flagsOf(form.instructions)} />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => void save(true)} disabled={busy}>{t("learn.saveAnyway")}</button>
          </div>
        ) : error && <p className="hint err proj-dialog-error" role="alert">{error}</p>}
        {confirmDelete && project ? (
          <div className="proj-dialog-foot proj-dialog-confirm" role="alertdialog" aria-label={t("project.deleteProject")}>
            <p>{t("project.deleteConfirm", { name: project.name })}</p>
            <span className="grow" />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>{t("project.keep")}</button>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => void remove()} disabled={busy}>{t("project.deleteName", { name: project.name })}</button>
          </div>
        ) : (
          <div className="proj-dialog-foot">
            {project && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => setConfirmDelete(true)} disabled={busy || onlyProject} title={onlyProject ? t("project.onlyProject") : undefined}>
                {t("project.deleteProject")}
              </button>
            )}
            <span className="grow" />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose} disabled={busy}>{t("common.cancel")}</button>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()} disabled={busy || !form.name.trim()}>{isNew ? t("project.create") : t("common.save")}</button>
          </div>
        )}
      </div>
    </dialog>
  );
}
