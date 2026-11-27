import type { RevitAddinChange, RevitAddinResult, RevitAddinStatus, RevitAddinYear } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<RevitAddinYear["state"], [string, string]> = {
  current: ["t3-status--ok", "Installed"],
  older: ["t3-status--warn", "Older version installed"],
  newer: ["t3-status--ring", "Newer version installed"],
  broken: ["t3-status--err", "Files missing"],
  "not-installed": ["t3-status--ring", "Not installed"],
  "no-revit": ["t3-status--ring", "Revit not found"],
};

const ACTION: Record<RevitAddinChange["action"], string> = {
  installed: "Installed",
  updated: "Updated",
  "side-by-side": "Put next to the version in use",
  unchanged: "Already up to date",
  removed: "Removed",
  skipped: "Skipped",
  failed: "Failed",
};

/**
 * The T3Lab Revit add-in, per Windows user (docs/architecture.md 6.7). The installer does this on
 * install and update; this panel is for the portable build and for a repair. It only writes our
 * manifest and the T3Lab folder in %APPDATA%\Autodesk\Revit\Addins\<year>\ and never closes Revit.
 */
export function RevitAddinPanel() {
  const core = useCore();
  const [status, setStatus] = useState<RevitAddinStatus>();
  const [result, setResult] = useState<RevitAddinResult & { kind: "install" | "uninstall" }>();
  const [busy, setBusy] = useState<"install" | "uninstall">();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = useCallback(() => void core.call("revitAddin.status", {}).then(setStatus).catch((e: Error) => setError(e.message)), [core]);
  useEffect(refresh, [refresh]);

  const run = async (kind: "install" | "uninstall") => {
    setBusy(kind);
    setError(undefined);
    setConfirmRemove(false);
    try {
      const r = await core.call(kind === "install" ? "revitAddin.install" : "revitAddin.uninstall", {});
      setResult({ ...r, kind });
      setStatus(r.status);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  if (!status) return error ? <div className="run-error notice" role="alert">{error}</div> : null;
  const canInstall = status.available && !!status.addinsDir && status.years.some((y) => y.revitFound);
  const anyInstalled = status.years.some((y) => y.installed);
  const shown = result?.changes.filter((c) => c.action !== "skipped") ?? [];

  return (
    <div className="addin-panel">
      <table className="t3-table">
        <thead>
          <tr>
            <th>Revit</th>
            <th>Found by</th>
            <th>Add-in</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {status.years.map((y) => {
            const [cls, label] = STATE[y.state];
            return (
              <tr key={y.year}>
                <td>Revit {y.year}</td>
                <td className="t3-muted">{y.foundBy ?? "Not found"}</td>
                <td className="t3-data">{y.installed ? `${y.installed.version}` : ""}</td>
                <td><span className={`t3-status ${cls}`}>{label}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {status.detail && <p className="t3-muted hint">{status.detail}</p>}
      {status.addinsDir && <p className="t3-faint hint">Folder: <span className="t3-data">{status.addinsDir}</span>{status.version ? <> · this app has add-in <span className="t3-data">{status.version}</span></> : null}</p>}
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm" disabled={!canInstall || !!busy} onClick={() => void run("install")}>{busy === "install" ? "Installing" : "Install / repair add-in"}</button>
        {anyInstalled &&
          (confirmRemove ? (
            <>
              <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void run("uninstall")}>Remove the add-in from every Revit year</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(false)}>Keep</button>
            </>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => setConfirmRemove(true)}>Remove add-in</button>
          ))}
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>Check again</button>
      </div>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {result && (
        <div className="addin-result" role="status">
          {shown.length === 0 && <p className="t3-muted hint">{result.kind === "install" ? "No Revit 2024–2027 was found for this Windows user, so nothing was installed." : "Nothing to remove."}</p>}
          {shown.map((c) => (
            <p key={c.year} className={c.action === "failed" ? "hint err" : "t3-muted hint"}>
              <b>Revit {c.year}:</b> {ACTION[c.action]}{c.folder ? <> (<span className="t3-data">T3Lab\{c.folder}</span>)</> : null}{c.detail ? `. ${c.detail}` : ""}
              {c.leftover?.length ? ` ${c.leftover.length} old file${c.leftover.length > 1 ? "s are" : " is"} in use by Revit and will be removed next time.` : ""}
            </p>
          ))}
          {result.restartRevit && (
            <div className="notice addin-restart" role="alert"><b>Restart Revit</b> to load the new add-in. Revit is open and keeps the old one until it restarts; the app does not close it.</div>
          )}
        </div>
      )}
    </div>
  );
}
