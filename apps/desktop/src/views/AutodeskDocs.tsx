import type { ApsNode, ApsStatus, Params, Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { formatDate, useT } from "../i18n";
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
  const t = useT();
  const core = useCore();
  const { setView } = useAppState();
  const [status, setStatus] = useState<ApsStatus>();
  const [path, setPath] = useState<Level[]>([{ label: t("aps.hubs"), params: { kind: "hubs" } }]);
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
      setDone(t("aps.downloaded", { path: r.path, size: fileSize(r.size) }));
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
          <p className="t3-muted">{t("aps.signInFirst")}</p>
          <p><button className="t3-btn t3-btn--sm" onClick={() => { location.hash = "autodesk"; setView("connections"); }}>{t("aps.openConn")}</button></p>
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
            <span className="aps-name aps-name--file"><i className={`codicon codicon-${ICON[n.kind]}`} aria-hidden="true" /> {n.kind === "version" ? t("aps.versionN", { n: n.versionNumber ?? "" }) : n.name}</span>
          )}
        </td>
        <td className="t3-data t3-muted">{n.extension ?? n.fileType ?? ""}</td>
        <td className="t3-data n">{n.versionNumber !== undefined ? `v${n.versionNumber}` : ""}</td>
        <td className="t3-data n">{n.size !== undefined ? fileSize(n.size) : ""}</td>
        <td className="t3-data t3-muted">{n.modified ? formatDate(n.modified) : ""}{n.modifiedBy ? ` · ${n.modifiedBy}` : ""}</td>
        <td className="row-actions">
          {n.kind === "item" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => showVersions(n)}>{versions?.itemId === n.id ? t("aps.hideVersions") : t("aps.versions")}</button>}
          {(n.kind === "item" || n.kind === "version") && n.derivativeUrn && (
            <button className="t3-btn t3-btn--sm" onClick={() => onOpenCloud({ urn: n.derivativeUrn!, name: n.kind === "version" ? `${n.name} v${n.versionNumber ?? ""}` : n.name })}>{t("aps.openViewer")}</button>
          )}
          {(n.kind === "item" || n.kind === "version") && versionId && <button className="t3-btn t3-btn--sm" onClick={() => askDownload(n, versionId)}>{t("aps.download")}</button>}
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
            <input className="t3-input" type="search" placeholder={t("aps.findPh")} aria-label={t("aps.findFiles")} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="t3-btn t3-btn--sm" type="submit" disabled={!search.trim()}>{t("aps.find")}</button>
          </form>
        )}
        <button className="t3-icon-btn" title={t("aps.loadAgain")} onClick={() => load(level)}><i className="codicon codicon-refresh" aria-hidden="true" /></button>
      </div>
      {pending && (
        <div className="t3-card aps-confirm" role="dialog" aria-label={t("aps.dlFrom")}>
          {pending.info ? (
            <>
              <p>
                {t.rich("aps.confirm", { name: <b>{pending.info.name}</b>, size: pending.info.size !== null ? <span className="t3-data">({fileSize(pending.info.size)})</span> : t("aps.sizeUnknown"), target: <span className="t3-data">{pending.info.target}</span>, project: <b>{project.name}</b> })}
              </p>
              {pending.info.exists && (
                <label className="guard-switch">
                  <input type="checkbox" checked={pending.overwrite} onChange={(e) => setPending({ ...pending, overwrite: e.target.checked })} /> {t("aps.replace")}
                </label>
              )}
              <div className="aps-confirm-actions">
                <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={pending.busy || (pending.info.exists && !pending.overwrite)} onClick={() => void download()}>{pending.busy ? t("aps.downloading") : t("aps.download")}</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={pending.busy} onClick={() => setPending(undefined)}>{t("common.cancel")}</button>
              </div>
            </>
          ) : !pending.error ? (
            <p className="t3-muted">{t("aps.asking")}</p>
          ) : null}
          {pending.error && (
            <p className="hint err" role="alert">{pending.error} <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPending(undefined)}>{t("common.close")}</button></p>
          )}
        </div>
      )}
      {done && <p className="t3-status t3-status--ok aps-done">{done}</p>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {!rows && !error && <p className="t3-muted">{t("aps.loadingAps")}</p>}
      {rows && (
        <table className="t3-table aps-table">
          <thead>
            <tr>
              <th>{t("common.name")}</th>
              <th>{t("aps.type")}</th>
              <th className="n">{t("aps.version")}</th>
              <th className="n">{t("aps.size")}</th>
              <th>{t("aps.modified")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="t3-faint">{level.params.kind === "hubs" ? t("aps.noHubs") : t("aps.nothing")}</td></tr>
            )}
            {rows.flatMap((n) => [
              row(n),
              ...(versions?.itemId === n.id
                ? versions.list
                  ? versions.list.map((v) => row(v, true))
                  : [<tr key={`${n.id}:v`} className="aps-sub"><td colSpan={6} className={versions.error ? "hint err" : "t3-muted"}>{versions.error ?? t("aps.loadingVersions")}</td></tr>]
                : []),
            ])}
          </tbody>
        </table>
      )}
    </section>
  );
}
