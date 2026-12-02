import type { HostAddinId, HostAddinResult, HostAddinStatus } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

type Action = "install" | "check" | "uninstall";

/**
 * Connections → Autodesk add-ins (docs/architecture.md 6.7): the Revit and AutoCAD add-ins come from
 * their own repositories. One Install button per host downloads the release pinned in this build
 * (SHA-256 checked) and runs its installer; nothing happens without the click. Status shows the
 * installed version and whether Revit / AutoCAD answers right now.
 */
/** macOS and Linux builds: the Core reports the Autodesk desktop add-ins as Windows only. */
export function WindowsOnly() {
  const t = useT();
  return (
    <div className="addin-panel">
      <p><span className="t3-status t3-status--ring">{t("hosts.windowsOnly")}</span></p>
      <p className="t3-muted hint">{t("hosts.windowsOnlyHint")}</p>
    </div>
  );
}

export function HostAddinsPanel() {
  const t = useT();
  const core = useCore();
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [busy, setBusy] = useState<{ id: HostAddinId; action: Action }>();
  const [result, setResult] = useState<Partial<Record<HostAddinId, HostAddinResult & { action: Action }>>>({});
  const [confirmRemove, setConfirmRemove] = useState<HostAddinId>();
  const [error, setError] = useState<string>();

  // First what is on disk (at once), then the running Revit / AutoCAD windows (a health call each).
  const refresh = useCallback(() => {
    let probed = false;
    void core.call("hostAddins.status", { probe: false }).then((h) => { if (!probed) setHosts(h); }).catch(() => {});
    void core.call("hostAddins.status", {}).then((h) => { probed = true; setHosts(h); }).catch((e: Error) => setError(e.message));
  }, [core]);
  useEffect(refresh, [refresh]);
  // While a job runs, its stage (download, check, install) is polled.
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const run = async (id: HostAddinId, action: Action) => {
    setBusy({ id, action });
    setError(undefined);
    setConfirmRemove(undefined);
    try {
      const r = action === "install" ? await core.call("hostAddins.install", { id }) : await core.call(action === "check" ? "hostAddins.check" : "hostAddins.uninstall", { id });
      setResult((x) => ({ ...x, [id]: { ...r, action } }));
      setHosts((h) => h?.map((s) => (s.id === id ? r.status : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      refresh();
    } finally {
      setBusy(undefined);
    }
  };

  if (!hosts) return error ? <div className="run-error notice" role="alert">{error}</div> : <p className="t3-faint hint" role="status">{t("apps.checking")}</p>;
  if (hosts.length && hosts.every((h) => h.windowsOnly)) return <WindowsOnly />;

  return (
    <div className="addin-panel">
      <table className="t3-table">
        <thead>
          <tr>
            <th>{t("hosts.host")}</th>
            <th>{t("hosts.installed")}</th>
            <th>{t("common.status")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {hosts.map((h) => {
            const answering = h.running.filter((r) => r.supported).length;
            const status = h.probed === false
              ? ["t3-status--ring", t("apps.checking")]
              : h.running.some((r) => !r.supported)
              ? ["t3-status--warn", t("hosts.updateAddin")]
              : answering
                ? ["t3-status--ok", t("hosts.answering", { app: h.app, count: answering })]
                : ["t3-status--ring", t("hosts.notAnswering", { app: h.app })];
            const r = result[h.id];
            const mine = busy?.id === h.id;
            const job = mine ? h.job : undefined;
            // The one main action of the row: install, or update when a newer tested release is pinned.
            const primary = !h.installed || h.updateAvailable;
            return (
              <Fragment key={h.id}>
                <tr>
                  <td>
                    {h.app}
                    <details className="row-details">
                      <summary>{t("summary.details")}</summary>
                      <p className="t3-faint hint">
                        {t("hosts.from")} <span className="t3-data">{h.pinned.repo}</span> {h.pinned.tag}, {t("hosts.pinned")} <span className="t3-data">{h.pinned.version}</span>, SHA-256 <span className="t3-data" title={h.pinned.sha256}>{h.pinned.sha256.slice(0, 12)}…</span>
                      </p>
                    </details>
                  </td>
                  <td className="t3-data">
                    {h.installed ? h.installed.version : <span className="t3-faint">{t("settings.notInstalled")}</span>}
                    {h.updateAvailable ? <> <span className="t3-tag">{t("hosts.updateAvailable")}</span></> : null}
                  </td>
                  <td><span className={`t3-status ${status[0]}`}>{status[1]}</span></td>
                  <td className="row-actions">
                    <button className={`t3-btn t3-btn--sm${primary ? " t3-btn--primary" : ""}`} disabled={!h.canInstall || !!busy} title={h.detail} onClick={() => void run(h.id, "install")}>
                      {mine && busy?.action === "install" ? t("ocr.installing") : h.installed ? (h.updateAvailable ? t("hosts.update") : t("hosts.reinstall")) : t("hosts.install")}
                    </button>
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => void run(h.id, "check")}>{mine && busy?.action === "check" ? t("hosts.checking") : t("hosts.check")}</button>
                    {h.installed &&
                      (confirmRemove === h.id ? (
                        <>
                          <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void run(h.id, "uninstall")}>{t("hosts.removeConfirm", { app: h.app })}</button>
                          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(undefined)}>{t("conn.keep")}</button>
                        </>
                      ) : (
                        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => setConfirmRemove(h.id)}>{t("hosts.remove")}</button>
                      ))}
                  </td>
                </tr>
                {(h.versionNote || (h.detail && !h.canInstall) || job || r) && (
                  <tr className="addin-more">
                    <td colSpan={4}>
                      {h.versionNote && <p className="t3-status t3-status--warn" role="alert">{h.versionNote}</p>}
                      {h.detail && !h.canInstall && <p className="t3-muted hint">{h.detail}</p>}
                      {job && <p className="t3-muted hint" role="status">{job.message}</p>}
                      {r && (
                        <div className="addin-result" role="status">
                          <p className={r.ok ? "t3-muted hint" : "hint err"}>{r.ok ? t(r.action === "install" ? "hosts.installedOk" : r.action === "check" ? "hosts.checkedOk" : "hosts.removedOk", { app: h.app }) : t("hosts.failed")}</p>
                          {r.restartHost && <div className="notice addin-restart" role="alert">{t.rich("hosts.restart", { b: <b>{t("hosts.restartB", { app: h.app })}</b> })}</div>}
                          {(r.sha256 || r.output) && (
                            <details className="row-details" open={!r.ok}>
                              <summary>{t("summary.details")}</summary>
                              {r.sha256 && <p className="t3-faint hint">SHA-256 <span className="t3-data">{r.sha256}</span></p>}
                              {r.output && <pre className="t3-data addin-output">{r.output}</pre>}
                            </details>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>{t("hosts.refresh")}</button>
      </div>
    </div>
  );
}
