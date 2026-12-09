import { lazyPart } from "../core/lazyPreload";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAppState } from "../core/appState";
import { useT } from "../i18n";

const FolderMenu = lazyPart(() => import("./ProjectMenu").then((m) => m.FolderMenu));

/** The last two parts of a path, for the title bar: `C:\Projects\Riverside\Docs` → `…\Riverside\Docs`. */
export function shortPath(path: string): string {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.length > 2 ? `…${sep}${parts.slice(-2).join(sep)}` : path;
}

/**
 * The project in the title bar, right after the app name: "T3Lab Harness › General ▾ · …\Riverside".
 * The ▾ menu picks another project and holds New project and Project settings; the folder chip
 * opens the folder menu (ProjectMenu.tsx: where it lives, open in a program, project scripts;
 * "Choose folder…" when there is none).
 * Every view works on the project chosen here.
 */
export function ProjectCrumb() {
  const t = useT();
  const { projects, project, projectId, setProjectId, openProjectDialog, setView } = useAppState();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const closeFolder = useCallback((focusChip = true) => {
    setFolderOpen(false);
    if (focusChip) chip.current?.focus();
  }, []);

  // Click outside closes the menu; opening it puts the focus on the current project.
  useEffect(() => {
    if (!open) return;
    const items = menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]");
    (menu.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? items?.[0])?.focus();
    const away = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => (e.preventDefault(), items[(n + items.length) % items.length]?.focus());
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      close(e.key === "Escape");
    }
  };
  const pick = (id: string) => {
    setProjectId(id);
    close();
  };
  const dialog = (request: Parameters<typeof openProjectDialog>[0]) => {
    close(false);
    openProjectDialog(request);
  };

  return (
    <nav className="crumb" aria-label={t("project.bar")} data-tauri-drag-region>
      <span className="crumb-sep" aria-hidden="true" data-tauri-drag-region>›</span>
      <span className="crumb-menu">
        <button ref={button} type="button" className="crumb-btn" aria-haspopup="menu" aria-expanded={open} title={project?.name}
          onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === "ArrowDown") (e.preventDefault(), setOpen(true)); }}>
          <span className="crumb-name">{project?.name ?? t("common.loading")}</span>
          <i className="codicon codicon-chevron-down" aria-hidden="true" />
        </button>
        {open && (
          <div ref={menu} className="crumb-pop" role="menu" aria-label={t("chat.project")} onKeyDown={onMenuKey}>
            <div className="crumb-list" role="group" aria-label={t("project.projects")}>
              {projects.map((p) => (
                <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === projectId} className="crumb-item" tabIndex={-1} onClick={() => pick(p.id)}>
                  <i className={`codicon ${p.id === projectId ? "codicon-check" : "codicon-blank"}`} aria-hidden="true" />
                  <span className="crumb-item-name">{p.name}</span>
                  {p.rootFolder && <span className="crumb-item-path t3-data">{shortPath(p.rootFolder)}</span>}
                </button>
              ))}
            </div>
            <div className="crumb-pop-sep" role="separator" />
            <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} onClick={() => dialog({ mode: "new" })}>
              <i className="codicon codicon-new-folder" aria-hidden="true" />
              <span className="crumb-item-name">{t("project.newProject")}</span>
            </button>
            <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} disabled={!project} onClick={() => dialog({ mode: "edit" })}>
              <i className="codicon codicon-settings-gear" aria-hidden="true" />
              <span className="crumb-item-name">{t("project.settingsMenu")}</span>
            </button>
            <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} disabled={!project} onClick={() => (close(false), setView("schedules"))}>
              <i className="codicon codicon-watch" aria-hidden="true" />
              <span className="crumb-item-name">{t("projectMenu.schedules")}</span>
            </button>
          </div>
        )}
      </span>
      {project && (
        <>
          <span className="crumb-sep crumb-dot" aria-hidden="true" data-tauri-drag-region>·</span>
          <span className="crumb-menu crumb-folder-menu">
            <button ref={chip} type="button" className={project.rootFolder ? "crumb-folder t3-data" : "crumb-link"} aria-haspopup="menu" aria-expanded={folderOpen}
              title={project.rootFolder ? t("project.folderTitle", { path: project.rootFolder }) : undefined}
              onClick={() => setFolderOpen((o) => !o)} onKeyDown={(e) => { if (e.key === "ArrowDown") (e.preventDefault(), setFolderOpen(true)); }}>
              {project.rootFolder ? shortPath(project.rootFolder) : t("project.chooseFolder")}
            </button>
            {folderOpen && (
              <FolderMenu projectId={project.id} folder={project.rootFolder ?? null} anchor={chip} onClose={closeFolder}
                onChangeFolder={() => (closeFolder(false), openProjectDialog({ mode: "edit", focus: "folder" }))} />
            )}
          </span>
        </>
      )}
    </nav>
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
