import type { RevitAddinChange, RevitAddinResult, RevitAddinStatus, RevitAddinYear } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";

const STATE: Record<RevitAddinYear["state"], [string, MessageKey]> = {
  current: ["t3-status--ok", "settings.installed"],
  older: ["t3-status--warn", "addin.older"],
  newer: ["t3-status--ring", "addin.newer"],
  broken: ["t3-status--err", "addin.broken"],
  "not-installed": ["t3-status--ring", "settings.notInstalled"],
  "no-revit": ["t3-status--ring", "addin.noRevit"],
};

const ACTION: Record<RevitAddinChange["action"], MessageKey> = {
  installed: "settings.installed",
  updated: "addin.updated",
  "side-by-side": "addin.sideBySide",
  unchanged: "addin.unchanged",
  removed: "addin.removed",
  skipped: "issues.skipped",
  failed: "common.failed",
};

/** macOS and Linux builds: the Core reports the Autodesk desktop add-ins as Windows only. */
export function WindowsOnly() {
  const t = useT();
  return (
    <div className="addin-panel">
      <p><span className="t3-status t3-status--ring">{t("addin.windowsOnly")}</span></p>
      <p className="t3-muted hint">{t("addin.windowsOnlyHint")}</p>
    </div>
  );
}

/**
 * The T3Lab Revit add-in, per Windows user (docs/architecture.md 6.7). The installer does this on
 * install and update; this panel is for the portable build and for a repair. It only writes our
 * manifest and the T3Lab folder in %APPDATA%\Autodesk\Revit\Addins\<year>\ and never closes Revit.
 */
export function RevitAddinPanel() {
  const t = useT();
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
  if (status.windowsOnly) return <WindowsOnly />;
  const canInstall = status.available && !!status.addinsDir && status.years.some((y) => y.revitFound);
  const anyInstalled = status.years.some((y) => y.installed);
  const shown = result?.changes.filter((c) => c.action !== "skipped") ?? [];

  return (
    <div className="addin-panel">
      <table className="t3-table">
        <thead>
          <tr>
            <th>Revit</th>
            <th>{t("addin.foundBy")}</th>
            <th>Add-in</th>
            <th>{t("common.status")}</th>
          </tr>
        </thead>
        <tbody>
          {status.years.map((y) => {
            const [cls, labelKey] = STATE[y.state];
            const label = t(labelKey);
            return (
              <tr key={y.year}>
                <td>Revit {y.year}</td>
                <td className="t3-muted">{y.foundBy ?? t("dwg.srcNone")}</td>
                <td className="t3-data">{y.installed ? `${y.installed.version}` : ""}</td>
                <td><span className={`t3-status ${cls}`}>{label}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {status.detail && <p className="t3-muted hint">{status.detail}</p>}
      {status.addinsDir && <p className="t3-faint hint">{t("batch.folder")}: <span className="t3-data">{status.addinsDir}</span>{status.version ? <> · {t("addin.appHasAddin")} <span className="t3-data">{status.version}</span></> : null}</p>}
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm" disabled={!canInstall || !!busy} onClick={() => void run("install")}>{busy === "install" ? t("ocr.installing") : t("addin.installRepair")}</button>
        {anyInstalled &&
          (confirmRemove ? (
            <>
              <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void run("uninstall")}>{t("addin.removeEvery")}</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(false)}>{t("conn.keep")}</button>
            </>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => setConfirmRemove(true)}>{t("addin.removeAddin")}</button>
          ))}
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>{t("addin.checkAgain")}</button>
      </div>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {result && (
        <div className="addin-result" role="status">
          {shown.length === 0 && <p className="t3-muted hint">{result.kind === "install" ? t("addin.noRevitFound") : t("addin.nothingRemove")}</p>}
          {shown.map((c) => (
            <p key={c.year} className={c.action === "failed" ? "hint err" : "t3-muted hint"}>
              <b>Revit {c.year}:</b> {t(ACTION[c.action])}{c.folder ? <> (<span className="t3-data">T3Lab\{c.folder}</span>)</> : null}{c.detail ? `. ${c.detail}` : ""}
              {c.leftover?.length ? ` ${t("addin.leftover", { count: c.leftover.length })}` : ""}
            </p>
          ))}
          {result.restartRevit && (
            <div className="notice addin-restart" role="alert">{t.rich("addin.restartRevit", { b: <b>{t("addin.restartRevitB")}</b> })}</div>
          )}
        </div>
      )}
    </div>
  );
}
