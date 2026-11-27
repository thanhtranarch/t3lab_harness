import type { Project } from "@t3lab/protocol";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { ApsViewer } from "./ApsViewer";
import { AutodeskDocs } from "./AutodeskDocs";
import { ClashesPanel } from "./ClashesPanel";

// three.js and web-ifc (with its WebAssembly) load only when an IFC model opens.
const IfcViewer = lazy(() => import("./IfcViewer").then((m) => ({ default: m.IfcViewer })));

export type OpenModel = { kind: "ifc"; path: string } | { kind: "aps"; urn: string; name: string };
/** What to select when the model shows: GlobalIds (IFC) and a clash point. */
export interface ModelFocus {
  guids: string[];
  point?: [number, number, number];
  label: string;
  /** Changes on every request, so the same clash can be shown twice. */
  key: number;
}

type Tab = "model" | "docs" | "clashes";

const fileName = (p: string) => p.split("/").pop() ?? p;
export const fileSize = (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);

/** Models (IFC in the project folder, cloud models), Autodesk Docs and clash results in one view. */
export function ModelsView() {
  const core = useCore();
  const { projectId, setProjectId } = useAppState();
  const [projects, setProjects] = useState<Project[]>([]);
  const [tab, setTab] = useState<Tab>(() => (location.hash === "#clashes" ? "clashes" : location.hash === "#docs" ? "docs" : "model"));
  const [files, setFiles] = useState<{ path: string; size: number }[]>();
  const [listError, setListError] = useState<string>();
  const [open, setOpen] = useState<OpenModel>();
  const [focus, setFocus] = useState<ModelFocus>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);
  const project = projects.find((p) => p.id === projectId);

  useEffect(() => {
    setFiles(undefined);
    setListError(undefined);
    if (!project?.rootFolder) return;
    core.call("models.list", { projectId: project.id }).then(setFiles, (e: Error) => setListError(e.message));
  }, [core, project?.id, project?.rootFolder, reload]);

  const showInModel = useCallback(
    (f: Omit<ModelFocus, "key">) => {
      setFocus({ ...f, key: Date.now() });
      // Open the first IFC of the project when no model is open yet.
      setOpen((cur) => cur ?? (files?.[0] ? { kind: "ifc", path: files[0].path } : cur));
      setTab("model");
    },
    [files],
  );

  const side = (
    <div className="mdl-files">
      <div className="side-head">
        <span className="t3-label">IFC models</span>
        <button className="t3-icon-btn" title="Look for IFC files again" onClick={() => setReload((n) => n + 1)} disabled={!project?.rootFolder}>
          <i className="codicon codicon-refresh" aria-hidden="true" />
        </button>
      </div>
      <div className="side-body">
        {project && !project.rootFolder && <p className="t3-muted side-empty">This project has no folder. Set one in the project settings in Chat.</p>}
        {listError && <p className="hint err side-empty">{listError}</p>}
        {files?.length === 0 && <p className="t3-muted side-empty">No .ifc files in the project folder. Download one from Autodesk Docs, or open a cloud model there.</p>}
        {files?.map((f) => (
          <button key={f.path} className="item" aria-current={open?.kind === "ifc" && open.path === f.path} title={f.path} onClick={() => setOpen({ kind: "ifc", path: f.path })}>
            <span className="item-title">{fileName(f.path)}</span>
            <span className="item-sub t3-faint t3-data">{f.path.includes("/") ? `${f.path.slice(0, f.path.lastIndexOf("/"))}, ` : ""}{fileSize(f.size)}</span>
          </button>
        ))}
        {open?.kind === "aps" && (
          <button className="item" aria-current="true" title={open.name}>
            <span className="item-title">{open.name}</span>
            <span className="item-sub t3-faint">Cloud model (Autodesk Viewer)</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <main className="main-span mdl" aria-label="Models">
      <div className="t3-tile mdl-head">
        <div className="t3-tabs" role="tablist" aria-label="Models">
          <button role="tab" aria-selected={tab === "model"} onClick={() => setTab("model")}>Model</button>
          <button role="tab" aria-selected={tab === "docs"} onClick={() => setTab("docs")}>Autodesk Docs</button>
          <button role="tab" aria-selected={tab === "clashes"} onClick={() => setTab("clashes")}>Clashes</button>
        </div>
        <span className="grow" />
        <select className="t3-select mdl-project" aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      {tab === "model" && (
        <div className="mdl-body">
          {open?.kind === "ifc" && project ? (
            <Suspense fallback={<div className="mdl-grid"><aside className="t3-tile mdl-side">{side}</aside><section className="t3-tile empty">Loading the 3D viewer…</section></div>}>
              <IfcViewer key={`${project.id}:${open.path}`} projectId={project.id} path={open.path} side={side} {...(focus ? { focus } : {})} />
            </Suspense>
          ) : (
            <div className="mdl-grid">
              <aside className="t3-tile mdl-side">{side}</aside>
              {open?.kind === "aps" ? (
                <ApsViewer urn={open.urn} name={open.name} />
              ) : (
                <section className="t3-tile empty-view">
                  <div>
                    <h1 className="t3-display">Model</h1>
                    <p className="t3-muted">Open an IFC model of the project folder from the list, or a cloud model from Autodesk Docs. Select an element to see its properties; clashes and issues can show their elements here.</p>
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}
      {tab === "docs" && project && (
        <AutodeskDocs
          project={project}
          onOpenCloud={(m) => {
            setOpen({ kind: "aps", urn: m.urn, name: m.name });
            setTab("model");
          }}
          onDownloaded={(path) => {
            setReload((n) => n + 1);
            if (path.toLowerCase().endsWith(".ifc")) {
              setOpen({ kind: "ifc", path });
              setTab("model");
            }
          }}
        />
      )}
      {tab === "clashes" && project && <ClashesPanel project={project} hasIfc={!!files?.length} onShowInModel={showInModel} />}
    </main>
  );
}
