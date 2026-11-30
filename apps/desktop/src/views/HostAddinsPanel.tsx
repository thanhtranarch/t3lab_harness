import type { HostAddinId, HostAddinResult, HostAddinStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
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
  const [connect, setConnect] = useState<Partial<Record<HostAddinId, boolean>>>({});
  const [confirmRemove, setConfirmRemove] = useState<HostAddinId>();
  const [error, setError] = useState<string>();

  const refresh = useCallback(() => void core.call("hostAddins.status", {}).then(setHosts).catch((e: Error) => setError(e.message)), [core]);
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
      const r = action === "install" ? await core.call("hostAddins.install", { id, connectClients: !!connect[id] }) : await core.call(action === "check" ? "hostAddins.check" : "hostAddins.uninstall", { id });
      setResult((x) => ({ ...x, [id]: { ...r, action } }));
      setHosts((h) => h?.map((s) => (s.id === id ? r.status : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      refresh();
    } finally {
      setBusy(undefined);
    }
  };

  if (!hosts) return error ? <div className="run-error notice" role="alert">{error}</div> : null;
  if (hosts.length && hosts.every((h) => h.windowsOnly)) return <WindowsOnly />;

  return (
    <div className="addin-panel">
      <table className="t3-table">
        <thead>
          <tr>
            <th>{t("hosts.host")}</th>
            <th>{t("hosts.installed")}</th>
            <th>{t("hosts.pinned")}</th>
            <th>{t("common.status")}</th>
          </tr>
        </thead>
        <tbody>
          {hosts.map((h) => {
            const answering = h.running.filter((r) => r.supported).length;
            const status = h.running.some((r) => !r.supported)
              ? ["t3-status--warn", t("hosts.updateAddin")]
              : answering
                ? ["t3-status--ok", t("hosts.answering", { app: h.app, count: answering })]
                : ["t3-status--ring", t("hosts.notAnswering", { app: h.app })];
            return (
              <tr key={h.id}>
                <td>{h.app}</td>
                <td className="t3-data">{h.installed ? h.installed.version : <span className="t3-faint">{t("settings.notInstalled")}</span>}</td>
                <td className="t3-data">
                  {h.pinned.version}
                  {h.updateAvailable ? <> <span className="t3-tag">{t("hosts.updateAvailable")}</span></> : null}
                </td>
                <td><span className={`t3-status ${status[0]}`}>{status[1]}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hosts.map((h) => {
        const r = result[h.id];
        const mine = busy?.id === h.id;
        const job = mine ? h.job : undefined;
        return (
          <div key={h.id} className="addin-host">
            <h4 className="t3-label">{h.app}</h4>
            {h.versionNote && <p className="t3-status t3-status--warn" role="alert">{h.versionNote}</p>}
            {h.detail && <p className="t3-muted hint">{h.detail}</p>}
            <p className="t3-faint hint">
              {t("hosts.from")} <span className="t3-data">{h.pinned.repo}</span> {h.pinned.tag} · SHA-256 <span className="t3-data" title={h.pinned.sha256}>{h.pinned.sha256.slice(0, 12)}…</span>
            </p>
            <label className="hint">
              <input type="checkbox" checked={!!connect[h.id]} disabled={!h.canInstall || !!busy} onChange={(e) => setConnect((c) => ({ ...c, [h.id]: e.target.checked }))} /> {t("hosts.connectClients")}
            </label>
            <div className="row-actions addin-actions">
              <button className="t3-btn t3-btn--sm" disabled={!h.canInstall || !!busy} onClick={() => void run(h.id, "install")}>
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
            </div>
            {job && <p className="t3-muted hint" role="status">{job.message}</p>}
            {r && (
              <div className="addin-result" role="status">
                <p className={r.ok ? "t3-muted hint" : "hint err"}>{r.ok ? t(r.action === "install" ? "hosts.installedOk" : r.action === "check" ? "hosts.checkedOk" : "hosts.removedOk", { app: h.app }) : t("hosts.failed")}</p>
                {r.sha256 && <p className="t3-faint hint">SHA-256 <span className="t3-data">{r.sha256}</span></p>}
                {r.output && <pre className="t3-data addin-output">{r.output}</pre>}
                {r.restartHost && <div className="notice addin-restart" role="alert">{t.rich("hosts.restart", { b: <b>{t("hosts.restartB", { app: h.app })}</b> })}</div>}
              </div>
            )}
          </div>
        );
      })}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>{t("hosts.refresh")}</button>
      </div>
    </div>
  );
}
