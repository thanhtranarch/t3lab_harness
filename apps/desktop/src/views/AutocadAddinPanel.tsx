import type { AutocadAddinResult, AutocadAddinStatus, ToolServerInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { WindowsOnly } from "./RevitAddinPanel";

const STATE: Record<AutocadAddinStatus["state"], [string, MessageKey]> = {
  current: ["t3-status--ok", "settings.installed"],
  older: ["t3-status--warn", "addin.older"],
  newer: ["t3-status--ring", "addin.newer"],
  broken: ["t3-status--err", "addin.broken"],
  "not-installed": ["t3-status--ring", "settings.notInstalled"],
  "no-autocad": ["t3-status--ring", "addin.noAutocad"],
};

const ACTION: Record<AutocadAddinResult["action"], MessageKey> = {
  installed: "settings.installed",
  updated: "addin.updated",
  "side-by-side": "addin.sideBySide",
  unchanged: "addin.unchanged",
  removed: "addin.removed",
  skipped: "addin.nothingToDo",
  failed: "common.failed",
};

/**
 * The T3Lab AutoCAD plug-in, per Windows user (docs/architecture.md 6.7, AutoCAD): a bundle in
 * %APPDATA%\Autodesk\ApplicationPlugins that AutoCAD 2024–2027 loads at start, and the live
 * connection (the plug-in connects to the same pipe as the Revit add-in).
 */
export function AutocadAddinPanel() {
  const t = useT();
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
  if (status.windowsOnly) return <WindowsOnly />;
  const [cls, labelKey] = STATE[status.state];
  const label = t(labelKey);
  const hosts = server?.hosts?.filter((h) => h.app === "AutoCAD") ?? [];
  const canInstall = status.available && !!status.bundleDir && status.years.some((y) => y.autocadFound);

  return (
    <div className="addin-panel" data-testid="autocad-panel">
      <div className="acad-connection">
        <span className={`t3-status ${hosts.length ? "t3-status--ok" : "t3-status--ring"}`}>{hosts.length ? server?.detail ?? t("conn.connected") : t("addin.waitingAcad")}</span>
        {hosts.map((h, i) => (
          <span key={i} className="t3-faint hint">AutoCAD {h.version}{h.addinVersion ? ` · plug-in ${h.addinVersion}` : ""}</span>
        ))}
      </div>
      <table className="t3-table">
        <thead>
          <tr>
            <th>AutoCAD</th>
            <th>{t("addin.series")}</th>
            <th>{t("addin.foundBy")}</th>
            <th>Plug-in</th>
          </tr>
        </thead>
        <tbody>
          {status.years.map((y) => (
            <tr key={y.year}>
              <td>AutoCAD {y.year}</td>
              <td className="t3-data">{y.series}</td>
              <td className="t3-muted">{y.foundBy ?? t("dwg.srcNone")}</td>
              <td>{y.installed ? <span className="t3-status t3-status--ok">{t("settings.installed")}</span> : y.autocadFound ? <span className="t3-status t3-status--ring">{t("settings.notInstalled")}</span> : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="t3-muted hint">
        <span className={`t3-status ${cls}`}>{label}</span>
        {status.installedVersion ? <> · {t("addin.installedLower")} <span className="t3-data">{status.installedVersion}</span></> : null}
        {status.version ? <> · {t("addin.appHas")} <span className="t3-data">{status.version}</span></> : null}
      </p>
      {status.detail && <p className="t3-muted hint">{status.detail}</p>}
      {status.bundleDir && <p className="t3-faint hint">{t("batch.folder")}: <span className="t3-data">{status.bundleDir}</span></p>}
      <p className="t3-faint hint">{t.rich("addin.lt", { b: <b>Always load</b> })}</p>
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm" disabled={!canInstall || !!busy} onClick={() => void run("install")}>{busy === "install" ? t("ocr.installing") : t("addin.installRepairPlugin")}</button>
        {status.installedVersion &&
          (confirmRemove ? (
            <>
              <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void run("uninstall")}>{t("addin.removeThePlugin")}</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(false)}>{t("conn.keep")}</button>
            </>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => setConfirmRemove(true)}>{t("addin.removePlugin")}</button>
          ))}
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={refresh}>{t("addin.checkAgain")}</button>
      </div>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {result && (
        <div className="addin-result" role="status">
          <p className={result.action === "failed" ? "hint err" : "t3-muted hint"}>
            <b>{t(ACTION[result.action])}</b>
            {result.years.length ? ` ${t("addin.forAcad", { years: result.years.join(", ") })}` : ""}
            {result.folder ? <> (<span className="t3-data">Contents\{result.folder}</span>)</> : null}
            {result.detail ? `. ${result.detail}` : ""}
          </p>
          {result.restartAutocad && <div className="notice addin-restart" role="alert">{t.rich("addin.restartAcad", { b: <b>{t("addin.restartAcadB")}</b> })}</div>}
        </div>
      )}
    </div>
  );
}
