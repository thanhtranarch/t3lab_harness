import { NoFolderNote } from "./ProjectBar";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { ApsViewer } from "./ApsViewer";
import { AutodeskDocs } from "./AutodeskDocs";
import { ClashesPanel } from "./ClashesPanel";
import { IssuesBoard } from "./IssuesBoard";
import { ZonesPanel } from "./ZonesPanel";
import { useFeatureOff } from "../core/features";
import { FeatureOff } from "./FeatureGate";
import { useT } from "../i18n";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell, ViewTabs } from "./ViewShell";
import type { ReactNode } from "react";
import { T3Icon } from "./T3Icon";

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

type Tab = "model" | "docs" | "clashes" | "issues" | "zones";

const fileName = (p: string) => p.split("/").pop() ?? p;
export const fileSize = (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);

/** Models (IFC in the project folder, cloud models), Autodesk Docs, clash results and the Issues board in one view. */
export function ModelsView() {
  const t = useT();
  const core = useCore();
  const { project, setView } = useAppState();
  // Zones sort the assistant's cards: no tab while the assistant is off (Settings → Features).
  const zonesOff = useFeatureOff("assistant");
  const [tab, setTab] = useState<Tab>(() => (location.hash === "#clashes" ? "clashes" : location.hash === "#issues" ? "issues" : location.hash === "#docs" ? "docs" : location.hash === "#zones" ? "zones" : "model"));
  const [files, setFiles] = useState<{ path: string; size: number }[]>();
  const [listError, setListError] = useState<string>();
  const [open, setOpen] = useState<OpenModel>();
  const [focus, setFocus] = useState<ModelFocus>();
  const [reload, setReload] = useState(0);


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
    <>
      <div className="side-head">
        <span className="t3-label">{t("models.ifcModels")}</span>
        <button className="t3-icon-btn" title={t("models.lookAgain")} onClick={() => setReload((n) => n + 1)} disabled={!project?.rootFolder}>
          <T3Icon name="mcp-reload" />
        </button>
      </div>
      <div className={`side-body${tab === "model" && open?.kind === "ifc" ? " mdl-files" : ""}`}>
        {project && !project.rootFolder && <NoFolderNote className="side-empty" text={t("models.noFolder")} />}
        {listError && <p className="hint err side-empty">{listError}</p>}
        {files?.length === 0 && <p className="t3-muted side-empty">{t("models.noIfc")}</p>}
        {files?.map((f) => (
          <button key={f.path} className="item" aria-current={open?.kind === "ifc" && open.path === f.path} title={f.path} onClick={() => (setOpen({ kind: "ifc", path: f.path }), setTab("model"))}>
            <span className="item-title">{fileName(f.path)}</span>
            <span className="item-sub t3-faint t3-data">{f.path.includes("/") ? `${f.path.slice(0, f.path.lastIndexOf("/"))}, ` : ""}{fileSize(f.size)}</span>
          </button>
        ))}
        {open?.kind === "aps" && (
          <button className="item" aria-current="true" title={open.name} onClick={() => setTab("model")}>
            <span className="item-title">{open.name}</span>
            <span className="item-sub t3-faint">{t("models.cloudModel")}</span>
          </button>
        )}
      </div>
    </>
  );

  // The header names the open tab, so it changes when the tab changes.
  const tabTitle = tab === "model" ? t("common.model") : tab === "docs" ? "Autodesk Docs" : tab === "clashes" ? t("models.clashes") : tab === "zones" ? t("zones.tab") : t("issues.board");
  const tabs = (
    <div className="t3-tabs" role="tablist" aria-label={t("models.models")}>
      <button role="tab" aria-selected={tab === "model"} onClick={() => setTab("model")}>{t("common.model")}</button>
      <button role="tab" aria-selected={tab === "docs"} onClick={() => setTab("docs")}>Autodesk Docs</button>
      <button role="tab" aria-selected={tab === "clashes"} onClick={() => setTab("clashes")}>{t("models.clashes")}</button>
      <button role="tab" aria-selected={tab === "issues"} onClick={() => setTab("issues")}>{t("issues.board")}</button>
      {!zonesOff && <button role="tab" aria-selected={tab === "zones"} onClick={() => setTab("zones")}>{t("zones.tab")}</button>}
    </div>
  );
  // Every tab is the same shell: the side list, the header, the tab row, then the tab's body. A
  // model fills the tile; the other tabs scroll.
  const shell = (sideList: ReactNode, body: ReactNode, fill = false) => (
    <ViewShell view="models" label={t("models.models")} sideLabel={t("models.filesTree")} side={sideList} fill={fill} className="mdl">
      {tab === "model" && open
        ? <ViewHeader title={tabTitle} sub={<span className="t3-data">{open.kind === "ifc" ? open.path : open.name}</span>} />
        : tab === "model"
          ? <ViewHeader title={tabTitle} lead={t("models.emptyText")} />
          : <ViewHeader title={tabTitle} />}
      <ViewTabs>{tabs}</ViewTabs>
      <ViewBody>{body}</ViewBody>
    </ViewShell>
  );

  if (tab === "clashes" && project) return <ClashesPanel project={project} hasIfc={!!files?.length} onShowInModel={showInModel} frame={(s, main) => shell(s, main)} />;
  if (tab === "model" && open?.kind === "ifc" && project) {
    return (
      <Suspense fallback={shell(side, <ViewEmpty>{t("models.loading3d")}</ViewEmpty>, true)}>
        <IfcViewer key={`${project.id}:${open.path}`} projectId={project.id} path={open.path} frame={(tree, main) => shell(<>{side}{tree}</>, main, true)} {...(focus ? { focus } : {})} />
      </Suspense>
    );
  }
  if (tab === "model") return shell(side, open?.kind === "aps" ? <ApsViewer urn={open.urn} name={open.name} /> : null, true);
  return shell(
    side,
    <>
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
      {tab === "issues" && project && <IssuesBoard project={project} />}
      {tab === "zones" && zonesOff && <FeatureOff row={zonesOff} onOpen={() => { location.hash = "features"; setView("settings"); }} />}
      {tab === "zones" && !zonesOff && project && <ZonesPanel projectId={project.id} hasFolder={!!project.rootFolder} />}
    </>,
  );
}
