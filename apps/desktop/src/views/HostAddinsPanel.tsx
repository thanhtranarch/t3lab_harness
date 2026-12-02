import type { HostAddinId, HostAddinResult, HostAddinStatus, HostAddinLatest } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { CopyButton } from "./CopyButton";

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
  /** The newest release of each add-in on GitHub (asked when the page opens; kept an hour by the Core). */
  const [latest, setLatest] = useState<Partial<Record<HostAddinId, HostAddinLatest>>>({});
  const loadLatest = useCallback((force = false) => {
    void core.call("hostAddins.latest", force ? { force: true } : {}).then((l) => setLatest(Object.fromEntries(l.map((x) => [x.id, x])))).catch(() => {});
  }, [core]);
  useEffect(() => loadLatest(), [loadLatest]);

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

  const run = async (id: HostAddinId, action: Action, release?: "latest") => {
    setBusy({ id, action });
    setError(undefined);
    setConfirmRemove(undefined);
    try {
      const r = action === "install" ? await core.call("hostAddins.install", { id, ...(release ? { release } : {}) }) : await core.call(action === "check" ? "hostAddins.check" : "hostAddins.uninstall", { id });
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
      <ul className="addin-list" aria-label={t("nav.addins")}>
        {hosts.map((h) => <AddinRow key={h.id} h={h} busy={busy} result={result[h.id]} confirmRemove={confirmRemove === h.id} {...(latest[h.id] ? { latest: latest[h.id]! } : {})}
          onRun={(action, release) => void run(h.id, action, release)} onConfirmRemove={(on) => setConfirmRemove(on ? h.id : undefined)} />)}
      </ul>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <div className="row-actions addin-actions">
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => (refresh(), loadLatest(true))}>{t("hosts.refresh")}</button>
      </div>
    </div>
  );
}

/** The one main action of a host: install, update, or (quiet) reinstall, with the version. */
export function addinAction(h: Pick<HostAddinStatus, "installed" | "updateAvailable" | "pinned">): { label: MessageKey; vars: Record<string, string>; primary: boolean } {
  if (!h.installed) return { label: "addin.installV", vars: { version: h.pinned.version }, primary: true };
  if (h.updateAvailable) return { label: "addin.updateTo", vars: { version: h.pinned.version }, primary: true };
  return { label: "addin.reinstall", vars: {}, primary: false };
}

/** A newer release than the tested one: what to say, and whether it can be installed (digest, range). */
export function latestNote(l: HostAddinLatest | undefined, t: (k: MessageKey, v?: Record<string, string | number>) => string): { text: string; canInstall: boolean } | undefined {
  if (!l || l.state !== "checked" || !l.newer || !l.version) return undefined;
  if (!l.inRange) return { text: t("addin.newerOutOfRange", { version: l.version }), canInstall: false };
  if (!l.digest) return { text: t("addin.newerNoDigest", { version: l.version }), canInstall: false };
  return { text: t("addin.newerUntested", { version: l.version }), canInstall: true };
}

/** What the row's second line says: the job, the last result, or a warning, in one line. */
export function addinLine(h: HostAddinStatus, r: (HostAddinResult & { action: Action }) | undefined, job: HostAddinStatus["job"] | undefined, t: (k: MessageKey, v?: Record<string, string | number>) => string): { text: string; tone: "muted" | "warn" | "err" | "ok" } | undefined {
  if (job) return { text: job.message, tone: "muted" };
  if (r && !r.ok) return { text: t("hosts.failed"), tone: "err" };
  if (r?.action === "check") {
    const on = (r.status ?? h).running.filter((x) => x.supported);
    return on.length ? { text: t("addin.answering", { app: h.app, version: on[0]!.version || "?" }), tone: "ok" } : { text: t("addin.notRunning", { app: h.app }), tone: "muted" };
  }
  if (r) return { text: t(r.action === "install" ? "hosts.installedOk" : "hosts.removedOk", { app: h.app }), tone: "ok" };
  if (h.versionNote) return { text: h.versionNote, tone: "warn" };
  if (h.detail && !h.canInstall) return { text: h.detail, tone: "muted" };
  return undefined;
}

/**
 * One host, always one row of the same height: name and versions, status, actions, and a second
 * line that holds progress, the last result or a warning. Nothing is inserted between rows, and
 * the main button keeps its width while its label changes.
 */
export function AddinRow({ h, busy, result: r, confirmRemove, latest, onRun, onConfirmRemove }: {
  h: HostAddinStatus; busy: { id: HostAddinId; action: Action } | undefined; result: (HostAddinResult & { action: Action }) | undefined; confirmRemove: boolean;
  latest?: HostAddinLatest;
  onRun: (a: Action, release?: "latest") => void; onConfirmRemove: (on: boolean) => void;
}) {
  const t = useT();
  const answering = h.running.filter((x) => x.supported).length;
  const status = h.probed === false
    ? ["t3-status--ring", t("apps.checking")]
    : h.running.some((x) => !x.supported)
      ? ["t3-status--warn", t("hosts.updateAddin")]
      : answering
        ? ["t3-status--ok", t("hosts.answering", { app: h.app, count: answering })]
        : ["t3-status--ring", t("hosts.notAnswering", { app: h.app })];
  const mine = busy?.id === h.id;
  const job = mine ? h.job : undefined;
  const main = addinAction(h);
  const line = addinLine(h, r, job, t);
  const newer = latestNote(latest, t);
  return (
    <li className="addin-row" data-host={h.id}>
      <div className="addin-main">
        <span className="addin-name">{h.app}</span>
        <span className="t3-data addin-ver">
          {h.installed ? h.installed.version : <span className="t3-faint">{t("settings.notInstalled")}</span>}
          {h.updateAvailable ? <span className="t3-tag">{t("hosts.updateAvailable")}</span> : null}
        </span>
        <span className={`t3-status ${status[0]} addin-status`} title={status[1]}>{status[1]}</span>
        <span className="row-actions addin-buttons">
          <button className={`t3-btn t3-btn--sm addin-main-btn${main.primary ? " t3-btn--primary" : " t3-btn--ghost"}`} disabled={!h.canInstall || !!busy} title={h.detail} onClick={() => onRun("install")}>
            {mine && busy?.action === "install" ? t("ocr.installing") : t(main.label, main.vars)}
          </button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost addin-check-btn" disabled={!!busy} onClick={() => onRun("check")}>{mine && busy?.action === "check" ? t("hosts.checking") : t("hosts.check")}</button>
          {h.installed && (confirmRemove ? (
            <>
              <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => onRun("uninstall")}>{t("hosts.removeConfirm", { app: h.app })}</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onConfirmRemove(false)}>{t("conn.keep")}</button>
            </>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => onConfirmRemove(true)}>{t("hosts.remove")}</button>
          ))}
        </span>
      </div>
      <div className="addin-line" role="status">
        {line && <span className={`addin-line-text addin-line--${line.tone}`} title={line.text}>{line.text}</span>}
        {r?.restartHost && <span className="addin-line-text addin-line--warn">{t("hosts.restartB", { app: h.app })}</span>}
        {!line && !r?.restartHost && newer && (
          <>
            <span className="addin-line-text" title={newer.text}>{newer.text}</span>
            {newer.canInstall && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!h.canInstall || !!busy} onClick={() => onRun("install", "latest")}>{t("addin.installAnyway")}</button>}
          </>
        )}
        <span className="grow" />
        <details className="row-details addin-details">
          <summary>{t("summary.details")}</summary>
          <div className="addin-details-body">
            <p className="t3-faint hint">
              {t("hosts.from")} <span className="t3-data">{h.pinned.repo}</span> {h.pinned.tag}, {t("hosts.pinned")} <span className="t3-data">{h.pinned.version}</span>, SHA-256 <span className="t3-data" title={h.pinned.sha256}>{h.pinned.sha256.slice(0, 12)}…</span>
            </p>
            {h.versionNote && <p className="hint">{h.versionNote}</p>}
            {r?.sha256 && <p className="t3-faint hint">SHA-256 <span className="t3-data">{r.sha256}</span></p>}
            {r?.output && (
              <>
                <div className="tool-result-head"><span className="t3-label">{t("chat.result")}</span><CopyButton text={r.output} /></div>
                <pre className="t3-data addin-output">{r.output}</pre>
              </>
            )}
          </div>
        </details>
      </div>
    </li>
  );
}
