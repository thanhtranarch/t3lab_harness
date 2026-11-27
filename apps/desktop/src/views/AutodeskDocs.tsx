import type { ApsNode, ApsStatus, Params, Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { fileSize } from "./ModelsView";

/** One level of the browser: what to list and the label in the breadcrumb. */
type Level = { label: string; params: Params<"aps.browse"> };

const ICON: Record<ApsNode["kind"], string> = { hub: "organization", project: "project", folder: "folder", item: "file", version: "history" };

interface Pending {
  node: ApsNode;
  versionId: string;
  info?: { name: string; size: number | null; target: string; exists: boolean };
  error?: string;
  overwrite: boolean;
  busy: boolean;
}

/**
 * Autodesk Docs (ACC / BIM 360 / Fusion Team) through Data Management, read-only:
 * hubs → projects → folders → files → versions. Every list is one click, one call.
 */
export function AutodeskDocs({ project, onOpenCloud, onDownloaded }: { project: Project; onOpenCloud: (m: { urn: string; name: string }) => void; onDownloaded: (path: string) => void }) {
  const core = useCore();
  const { setView } = useAppState();
  const [status, setStatus] = useState<ApsStatus>();
  const [path, setPath] = useState<Level[]>([{ label: "Hubs", params: { kind: "hubs" } }]);
  const [rows, setRows] = useState<ApsNode[]>();
  const [error, setError] = useState<string>();
  const [versions, setVersions] = useState<{ itemId: string; list?: ApsNode[]; error?: string }>();
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<Pending>();
  const [done, setDone] = useState<string>();

  useEffect(() => {
    core.call("aps.status", {}).then(setStatus).catch(() => {});
  }, [core]);
  const signedIn = status?.state === "signed-in";
  const level = path[path.length - 1]!;

  const load = useCallback(
    (lvl: Level) => {
      setRows(undefined);
      setError(undefined);
      setVersions(undefined);
      core.call("aps.browse", lvl.params).then(setRows, (e: Error) => setError(e.message));
    },
    [core],
  );
  // One call when the user opens a level (and the first one after the view opens while signed in).
  useEffect(() => {
    if (signedIn) load(level);
  }, [signedIn, level, load]);

  const enter = (n: ApsNode) => {
    const p: Params<"aps.browse"> | undefined =
      n.kind === "hub" ? { kind: "projects", hubId: n.id }
      : n.kind === "project" ? { kind: "folders", hubId: n.hubId!, projectId: n.id }
      : n.kind === "folder" ? { kind: "contents", projectId: n.projectId!, folderId: n.id, ...(n.hubId ? { hubId: n.hubId } : {}) }
      : undefined;
    if (p) {
      setSearch("");
      setPath((x) => [...x, { label: n.name, params: p }]);
    }
  };
  const showVersions = (n: ApsNode) => {
    if (versions?.itemId === n.id) return setVersions(undefined);
    setVersions({ itemId: n.id });
    core.call("aps.browse", { kind: "versions", projectId: n.projectId!, itemId: n.id }).then(
      (list) => setVersions({ itemId: n.id, list }),
      (e: Error) => setVersions({ itemId: n.id, error: e.message }),
    );
  };
  const runSearch = () => {
    const p = level.params;
    if (p.kind !== "contents" || !search.trim()) return;
    setRows(undefined);
    setError(undefined);
    core.call("aps.search", { projectId: p.projectId!, folderId: p.folderId!, text: search.trim() }).then(setRows, (e: Error) => setError(e.message));
  };
  const askDownload = (node: ApsNode, versionId: string) => {
    setDone(undefined);
    const st: Pending = { node, versionId, overwrite: false, busy: false };
    setPending(st);
    core.call("aps.downloadInfo", { projectId: node.projectId!, versionId, t3ProjectId: project.id }).then(
      (info) => setPending((p) => (p?.versionId === versionId ? { ...p, info } : p)),
      (e: Error) => setPending((p) => (p?.versionId === versionId ? { ...p, error: e.message } : p)),
    );
  };
  const download = async () => {
    if (!pending?.info) return;
    setPending({ ...pending, busy: true, error: undefined });
    try {
      const r = await core.call("aps.download", { projectId: pending.node.projectId!, versionId: pending.versionId, t3ProjectId: project.id, confirm: true, overwrite: pending.overwrite });
      setPending(undefined);
      setDone(`Downloaded ${r.path} (${fileSize(r.size)}) into the project folder.`);
      onDownloaded(r.path);
    } catch (err) {
      setPending((p) => p && { ...p, busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  if (status && !signedIn) {
    return (
      <section className="t3-tile empty-view mdl-docs">
        <div>
          <h1 className="t3-display">Autodesk Docs</h1>
          <p className="t3-muted">Sign in to Autodesk in Connections to browse ACC and BIM 360 projects. Nothing is sent to Autodesk before that.</p>
          <p><button className="t3-btn t3-btn--sm" onClick={() => { location.hash = "autodesk"; setView("connections"); }}>Open Connections → Autodesk</button></p>
        </div>
      </section>
    );
  }

  const row = (n: ApsNode, sub = false) => {
    const versionId = n.kind === "version" ? n.id : n.tipVersionId;
    return (
      <tr key={`${n.kind}:${n.id}`} className={sub ? "aps-sub" : undefined}>
        <td>
          {n.kind === "hub" || n.kind === "project" || n.kind === "folder" ? (
            <button className="aps-name" onClick={() => enter(n)}>
              <i className={`codicon codicon-${ICON[n.kind]}`} aria-hidden="true" /> {n.name}
            </button>
          ) : (
            <span className="aps-name aps-name--file"><i className={`codicon codicon-${ICON[n.kind]}`} aria-hidden="true" /> {n.kind === "version" ? `Version ${n.versionNumber ?? ""}` : n.name}</span>
          )}
        </td>
        <td className="t3-data t3-muted">{n.extension ?? n.fileType ?? ""}</td>
        <td className="t3-data n">{n.versionNumber !== undefined ? `v${n.versionNumber}` : ""}</td>
        <td className="t3-data n">{n.size !== undefined ? fileSize(n.size) : ""}</td>
        <td className="t3-data t3-muted">{n.modified ? n.modified.slice(0, 10) : ""}{n.modifiedBy ? ` · ${n.modifiedBy}` : ""}</td>
        <td className="row-actions">
          {n.kind === "item" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => showVersions(n)}>{versions?.itemId === n.id ? "Hide versions" : "Versions"}</button>}
          {(n.kind === "item" || n.kind === "version") && n.derivativeUrn && (
            <button className="t3-btn t3-btn--sm" onClick={() => onOpenCloud({ urn: n.derivativeUrn!, name: n.kind === "version" ? `${n.name} v${n.versionNumber ?? ""}` : n.name })}>Open in viewer</button>
          )}
          {(n.kind === "item" || n.kind === "version") && versionId && <button className="t3-btn t3-btn--sm" onClick={() => askDownload(n, versionId)}>Download</button>}
        </td>
      </tr>
    );
  };

  return (
    <section className="t3-tile scroll-view mdl-docs" aria-label="Autodesk Docs">
      <div className="aps-crumbs">
        {path.map((l, i) => (
          <span key={i} className="aps-crumb">
            {i > 0 && <i className="codicon codicon-chevron-right t3-faint" aria-hidden="true" />}
            <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-current={i === path.length - 1} onClick={() => setPath((x) => x.slice(0, i + 1))}>{l.label}</button>
          </span>
        ))}
        <span className="grow" />
        {level.params.kind === "contents" && (
          <form className="aps-search" onSubmit={(e) => (e.preventDefault(), runSearch())}>
            <input className="t3-input" type="search" placeholder="Find files in this folder" aria-label="Find files" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="t3-btn t3-btn--sm" type="submit" disabled={!search.trim()}>Find</button>
          </form>
        )}
        <button className="t3-icon-btn" title="Load again" onClick={() => load(level)}><i className="codicon codicon-refresh" aria-hidden="true" /></button>
      </div>
      {pending && (
        <div className="t3-card aps-confirm" role="dialog" aria-label="Download from Autodesk Docs">
          {pending.info ? (
            <>
              <p>
                Download <b>{pending.info.name}</b> {pending.info.size !== null ? <span className="t3-data">({fileSize(pending.info.size)})</span> : "(size unknown)"} into{" "}
                <span className="t3-data">{pending.info.target}</span> in the project folder of <b>{project.name}</b>?
              </p>
              {pending.info.exists && (
                <label className="guard-switch">
                  <input type="checkbox" checked={pending.overwrite} onChange={(e) => setPending({ ...pending, overwrite: e.target.checked })} /> The file is already there. Replace it.
                </label>
              )}
              <div className="aps-confirm-actions">
                <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={pending.busy || (pending.info.exists && !pending.overwrite)} onClick={() => void download()}>{pending.busy ? "Downloading…" : "Download"}</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={pending.busy} onClick={() => setPending(undefined)}>Cancel</button>
              </div>
            </>
          ) : !pending.error ? (
            <p className="t3-muted">Asking Autodesk for the file size…</p>
          ) : null}
          {pending.error && (
            <p className="hint err" role="alert">{pending.error} <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPending(undefined)}>Close</button></p>
          )}
        </div>
      )}
      {done && <p className="t3-status t3-status--ok aps-done">{done}</p>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {!rows && !error && <p className="t3-muted">Loading from Autodesk…</p>}
      {rows && (
        <table className="t3-table aps-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th className="n">Version</th>
              <th className="n">Size</th>
              <th>Modified</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="t3-faint">{level.params.kind === "hubs" ? "No hubs. For ACC, an account admin must add your APS app as a custom integration." : "Nothing here."}</td></tr>
            )}
            {rows.flatMap((n) => [
              row(n),
              ...(versions?.itemId === n.id
                ? versions.list
                  ? versions.list.map((v) => row(v, true))
                  : [<tr key={`${n.id}:v`} className="aps-sub"><td colSpan={6} className={versions.error ? "hint err" : "t3-muted"}>{versions.error ?? "Loading versions…"}</td></tr>]
                : []),
            ])}
          </tbody>
        </table>
      )}
    </section>
  );
}
