import { useEffect, useState } from "react";
import { shellDiag, type DiagInfo } from "../core/shell";
import { useT } from "../i18n";
import { Lead } from "./Sections";

/**
 * Settings → Diagnostics: where the logs are, and the DevTools switch of the installed app.
 * DevTools follow the setting from the next start; T3_DEVTOOLS=1 turns them on for one start.
 */
export function DiagnosticsSettings() {
  const t = useT();
  const shell = shellDiag();
  const [diag, setDiag] = useState<DiagInfo>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    shell?.info().then(setDiag, (e: unknown) => setError(String(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!shell) return <p className="t3-muted lead">{t("diagnostics.browser")}</p>;
  const run = (f: () => Promise<unknown>) => {
    setError(undefined);
    f().catch((e: unknown) => setError(String(e)));
  };
  const toggle = (on: boolean) => run(() => shell.setDevtools(on).then(setDiag));

  return (
    <>
      <Lead text={t("diagnostics.lead")} />
      <table className="t3-table">
        <tbody>
          <tr>
            <td>{t("diagnostics.logFolder")}</td>
            <td className="t3-data">{diag?.logDir ?? "…"}</td>
            <td className="row-actions">
              <button className="t3-btn t3-btn--sm" onClick={() => run(shell.openLogs)}>{t("diagnostics.openLogs")}</button>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={!!diag?.devtoolsSetting} aria-label={t("diagnostics.devtoolsLabel")} disabled={!diag} onClick={() => toggle(!diag?.devtoolsSetting)} />
        <span>{t("diagnostics.devtoolsLabel")}</span>
      </div>
      <p className="t3-faint hint">
        {diag?.devtoolsAllowed ? t("diagnostics.devtoolsNow") : t("diagnostics.devtoolsRestart")}
        {diag?.devtoolsEnv ? ` ${t("diagnostics.devtoolsEnv")}` : ""}
      </p>
      {diag?.devtoolsAllowed && (
        <p>
          <button className="t3-btn t3-btn--sm" onClick={() => run(shell.openDevtools)}>{t("diagnostics.openDevtools")}</button>
        </p>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );
}
