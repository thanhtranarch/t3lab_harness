import { Component, Suspense, lazy, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { describeError, logToShell, shellDiag, type DiagInfo } from "../core/shell";
import { useT } from "../i18n";

const SetupCheckDialog = lazy(() => import("./SetupCheck").then((m) => ({ default: m.SetupCheckDialog })));

/**
 * What the window shows when the app cannot start: the Core did not start, or the UI itself threw.
 * It says what happened, where the log is, and offers Try again, Open log folder and Open DevTools
 * (when allowed). The details also go to %LOCALAPPDATA%\T3Lab\Harness\logs.
 */
export function StartupError({ kind, detail }: { kind: "core" | "ui"; detail: string }) {
  const t = useT();
  const shell = shellDiag();
  const [diag, setDiag] = useState<DiagInfo>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    shell?.info().then(setDiag, () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = async () => {
    setBusy(true);
    // The Core is restarted by the Shell; the page then asks for it again from the start.
    if (kind === "core" && shell) await shell.restartCore().catch(() => {});
    location.reload();
  };
  const run = (f: () => Promise<void>) => f().catch((e: unknown) => setNote(typeof e === "string" ? e : describeError(e)));

  return (
    <main className="main-span t3-tile startup-error" role="alert">
      <div className="startup-error-box">
        <h1 className="t3-title">{kind === "core" ? t("startup.coreTitle") : t("startup.uiTitle")}</h1>
        <p className="t3-muted">{kind === "core" ? t("startup.coreLead") : t("startup.uiLead")}</p>
        <pre className="startup-error-detail t3-data">{detail}</pre>
        <p className="t3-faint hint">
          {shell ? t("startup.logIn", { dir: diag?.logDir ?? "%LOCALAPPDATA%\\T3Lab\\Harness\\logs" }) : t("startup.browser")}
        </p>
        <div className="startup-error-actions">
          <button className="t3-btn t3-btn--primary" disabled={busy} onClick={() => void retry()}>
            {kind === "core" ? t("startup.retryCore") : t("startup.reload")}
          </button>
          {shell && kind === "core" && (
            <button className="t3-btn" onClick={() => setChecking(true)}>
              {t("startup.checkSetup")}
            </button>
          )}
          {shell && (
            <button className="t3-btn" onClick={() => run(shell.openLogs)}>
              {t("startup.openLogs")}
            </button>
          )}
          {shell && diag?.devtoolsAllowed && (
            <button className="t3-btn" onClick={() => run(shell.openDevtools)}>
              {t("startup.openDevtools")}
            </button>
          )}
        </div>
        {shell && diag && !diag.devtoolsAllowed && <p className="t3-faint hint">{t("startup.devtoolsHow")}</p>}
        {note && <p className="hint err">{note}</p>}
        {checking && <Suspense fallback={null}><SetupCheckDialog onClose={() => setChecking(false)} /></Suspense>}
      </div>
    </main>
  );
}

/** Catches a render error anywhere below it: the error screen instead of an empty window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};

  static getDerivedStateFromError(err: unknown) {
    return { error: describeError(err) };
  }

  componentDidCatch(err: unknown, info: ErrorInfo) {
    // A lazy screen of an older build that is no longer on the server: reload once (public/boot.js).
    if (window.__t3Boot?.reloadForNewBuild?.(describeError(err))) return;
    logToShell("error", `render error: ${describeError(err)}${info.componentStack ? `\ncomponent stack:${info.componentStack}` : ""}`);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app app--error">
          <StartupError kind="ui" detail={this.state.error} />
        </div>
      );
    }
    return this.props.children;
  }
}
