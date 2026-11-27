import type { AutocadAddinResult, AutocadAddinStatus, ToolServerInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<AutocadAddinStatus["state"], [string, string]> = {
  current: ["t3-status--ok", "Installed"],
  older: ["t3-status--warn", "Older version installed"],
  newer: ["t3-status--ring", "Newer version installed"],
  broken: ["t3-status--err", "Files missing"],
  "not-installed": ["t3-status--ring", "Not installed"],
  "no-autocad": ["t3-status--ring", "AutoCAD not found"],
};

const ACTION: Record<AutocadAddinResult["action"], string> = {
  installed: "Installed",
  updated: "Updated",
  "side-by-side": "Put next to the version in use",
  unchanged: "Already up to date",
  removed: "Removed",
  skipped: "Nothing to do",
  failed: "Failed",
};

/**
 * The T3Lab AutoCAD plug-in, per Windows user (docs/architecture.md 6.7, AutoCAD): a bundle in
 * %APPDATA%\Autodesk\ApplicationPlugins that AutoCAD 2024–2027 loads at start, and the live
 * connection (the plug-in connects to the same pipe as the Revit add-in).
 */
export function AutocadAddinPanel() {
  const core = useCore();
  const [status, setStatus] = useState<AutocadAddinStatus>();
  const [server, setServer] = useState<ToolServerInfo>();
  const [result, setResult] = useState<AutocadAddinResult>();
  const [busy, setBusy] = useState<"install" | "uninstall">();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = useCallback(() => {
    void core.call("autocadAddin.status", {}).then(setStatus).catch((e: Error) => setError(e.message));
    void core.call("tools.servers", {}).then((s) => setServer(s.find((x) => x.id === "autocad"))).catch(() => {});
  }, [core]);
  useEffect(refresh, [refresh]);

  const run = async (kind: "install" | "uninstall") => {
    setBusy(kind);
    setError(undefined);
    setConfirmRemove(false);
    try {
      const r = await core.call(kind === "install" ? "autocadAddin.install" : "autocadAddin.uninstall", {});
      setResult(r);
      setStatus(r.status);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  if (!status) return error ? <div className="run-error notice" role="alert">{error}</div> : null;
  const [cls, label] = STATE[status.state];
  const hosts = server?.hosts?.filter((h) => h.app === "AutoCAD") ?? [];
  const canInstall = status.available && !!status.bundleDir && status.years.some((y) => y.autocadFound);

  return (
    <div className="addin-panel" data-testid="autocad-panel">
      <div className="acad-connection">
        <span className={`t3-status ${hosts.length ? "t3-status--ok" : "t3-status--ring"}`}>{hosts.length ? server?.detail ?? "Connected" : "Waiting for AutoCAD with the T3Lab plug-in"}</span>
        {hosts.map((h, i) => (
          <span key={i} className="t3-faint hint">AutoCAD {h.version}{h.addinVersion ? ` · plug-in ${h.addinVersion}` : ""}</span>
        ))}
      </div>
      <table className="t3-table">
        <thead>
          <tr>
            <th>AutoCAD</th>
            <th>Series</th>
            <th>Found by</th>
            <th>Plug-in</th>
          </tr>
        </thead>
        <tbody>
          {status.years.map((y) => (
            <tr key={y.year}>
              <td>AutoCAD {y.year}</td>
              <td className="t3-data">{y.series}</td>
              <td className="t3-muted">{y.foundBy ?? "Not found"}</td>
              <td>{y.installed ? <span className="t3-status t3-status--ok">Installed</span> : y.autocadFound ? <span className="t3-status t3-status--ring">Not installed</span> : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="t3-muted hint">
        <span className={`t3-status ${cls}`}>{label}</span>
        {status.installedVersion ? <> · installed <span className="t3-data">{status.installedVersion}</span></> : null}
        {status.version ? <> · this app has <span className="t3-data">{status.version}</span></> : null}
      </p>
      {status.detail && <p className="t3-muted hint">{status.detail}</p>}
      {status.bundleDir && <p className="t3-faint hint">Folder: <span className="t3-data">{status.bundleDir}</span></p>}
      <p className="t3-faint hint">AutoCAD LT has no .NET API, so it cannot load the plug-in. On the first start AutoCAD may ask whether to load it: choose <b>Always load</b>.</p>
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm" disabled={!canInstall || !!busy} onClick={() => void run("install")}>{busy === "install" ? "Installing" : "Install / repair plug-in"}</button>
        {status.installedVersion &&
          (confirmRemove ? (
            <>
              <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void run("uninstall")}>Remove the plug-in</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(false)}>Keep</button>
            </>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => setConfirmRemove(true)}>Remove plug-in</button>
          ))}
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>Check again</button>
      </div>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {result && (
        <div className="addin-result" role="status">
          <p className={result.action === "failed" ? "hint err" : "t3-muted hint"}>
            <b>{ACTION[result.action]}</b>
            {result.years.length ? ` for AutoCAD ${result.years.join(", ")}` : ""}
            {result.folder ? <> (<span className="t3-data">Contents\{result.folder}</span>)</> : null}
            {result.detail ? `. ${result.detail}` : ""}
          </p>
          {result.restartAutocad && <div className="notice addin-restart" role="alert"><b>Restart AutoCAD</b> to load the new plug-in. The app does not close it.</div>}
        </div>
      )}
    </div>
  );
}
