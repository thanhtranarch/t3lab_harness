import type { ActiveRun } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { olderAddins, updates, type UpdateChannel, type UpdatesController, type UpdatesState } from "../core/updates";
import { useCore } from "../core/useCore";

type OldAddin = { app: string; version: string; addinVersion: string };

export interface UpdatesPanelViewProps {
  state: UpdatesState;
  /** The app version; the Core version in the browser build. */
  appVersion: string;
  /** Runs in progress that block the install, when the user asked to install. */
  blockingRuns: ActiveRun[];
  oldAddins: OldAddin[];
  onCheck: () => void;
  onDaily: (on: boolean) => void;
  onChannel: (c: UpdateChannel) => void;
  onOfflineCheck: (path: string) => void;
  onOfflineInstall: () => void;
  onDownloadAndInstall: () => void;
  onInstall: () => void;
  onStopRuns: () => void;
  onWait: () => void;
  onOpen: (url: string) => void;
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Install from offline pack: a folder or .zip path (pasted or typed), checked before anything runs. */
function OfflinePack(p: UpdatesPanelViewProps) {
  const o = p.state.offline;
  const [path, setPath] = useState(o?.path ?? "");
  const pack = o?.pack;
  const portable = !!p.state.info?.portable;
  return (
    <div className="updates-offline" data-testid="offline-pack">
      <h3 className="t3-label updates-sub">Install from offline pack</h3>
      <p className="t3-muted hint">
        For a PC without internet: the offline pack from the download page (a folder or its .zip, for example on a USB stick or a shared drive) has the installer, the add-ins and the OCR and
        embedding files. The app checks that its list of files is signed by T3Lab, every file against that list, and the installer's own signature, before it runs anything. It never installs an older version.
      </p>
      <div className="catalog-path">
        <input className="t3-input t3-data" value={path} onChange={(e) => setPath(e.target.value)} placeholder={"D:\T3Lab-Harness-0.2.0-offline-win-x64.zip"} spellCheck={false} aria-label="Offline pack folder or zip" />
        <button type="button" className="t3-btn t3-btn--sm" disabled={!path.trim() || o?.phase === "checking" || o?.phase === "installing"} onClick={() => p.onOfflineCheck(path)}>
          {o?.phase === "checking" ? "Checking…" : "Check pack"}
        </button>
      </div>
      {o?.phase === "error" && o.error ? <p className="hint err" role="alert">{o.error}</p> : null}
      {pack && (o?.phase === "ready" || o?.phase === "installing" || o?.phase === "done") ? (
        <div className="t3-card updates-release">
          <span className={`t3-status ${pack.newer ? "t3-status--warn" : "t3-status--ok"}`}>
            Verified: T3Lab Harness {pack.version} ({pack.channel}){pack.newer ? "" : " — not newer than this app"}
          </span>
          <p className="t3-faint hint">
            {pack.files} files, {mb(pack.bytes)}; {pack.knowledgeFiles} OCR / embedding files{pack.addins.length ? `; add-ins: ${pack.addins.map((a) => a.replace(/^addins\//, "")).join(", ")}` : ""}.
          </p>
          {o?.phase === "done" ? (
            <p className="t3-muted" role="status">{pack.newer ? "Installing. T3Lab Harness closes, installs the new version and starts again." : "The OCR and embedding files were copied; install them in Connections → OCR engine, without the internet."}</p>
          ) : (
            <div className="updates-actions">
              <button type="button" className="t3-btn t3-btn--primary" disabled={o?.phase === "installing" || (portable && pack.newer)} onClick={p.onOfflineInstall}>
                {o?.phase === "installing" ? "Installing…" : pack.newer ? "Install from offline pack" : "Copy the OCR and embedding files"}
              </button>
              <span className="t3-faint">{portable && pack.newer ? "The portable build does not install itself: unzip the new portable build instead." : pack.newer ? "The app closes, installs for your Windows user and starts again." : "This app is already this version or newer."}</span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function formatChecked(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return "Never";
  const min = Math.round((now - ms) / 60_000);
  const when = new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  if (min < 1) return `Just now (${when})`;
  if (min < 60) return `${min} min ago (${when})`;
  return when;
}

function resultText(s: UpdatesState): { text: string; tone: "ok" | "warn" | "err" | "ring" } {
  const last = s.info?.settings;
  switch (s.phase) {
    case "checking":
      return { text: "Checking…", tone: "ring" };
    case "uptodate":
      return { text: "Up to date", tone: "ok" };
    case "available":
    case "downloading":
    case "downloaded":
    case "installing":
      return { text: `Version ${s.result?.version ?? "?"} is available`, tone: "warn" };
    case "error":
      return { text: "The check failed", tone: "err" };
    default:
      if (last?.lastResult === "up_to_date") return { text: "Up to date at the last check", tone: "ok" };
      if (last?.lastResult === "available") return { text: `Version ${last.lastVersion ?? "?"} was available at the last check`, tone: "warn" };
      if (last?.lastResult === "error") return { text: "The last check failed", tone: "err" };
      return { text: "Not checked yet", tone: "ring" };
  }
}

/** Settings → Updates, without effects (tested with each state in UpdatesPanel.test.tsx). */
export function UpdatesPanelView(p: UpdatesPanelViewProps) {
  const { state: s } = p;
  const info = s.info;
  const enabled = !!info?.enabled;
  const busy = s.phase === "checking" || s.phase === "downloading" || s.phase === "installing";
  const r = resultText(s);
  const result = s.result;
  const showRelease = !!result?.available && ["available", "downloading", "downloaded", "installing", "error"].includes(s.phase);
  const pct = s.progress?.total ? Math.min(100, Math.round((s.progress.downloaded / s.progress.total) * 100)) : undefined;

  return (
    <div className="updates" data-phase={s.phase}>
      <table className="t3-table">
        <tbody>
          <tr>
            <td>Version</td>
            <td className="t3-data">{p.appVersion || "…"}</td>
          </tr>
          <tr>
            <td>Channel</td>
            <td className="updates-tags">
              <span className="t3-seg" role="group" aria-label="Update channel">
                {(["stable", "beta"] as const).map((c) => (
                  <button key={c} type="button" aria-pressed={(info?.channel ?? "stable") === c} disabled={busy || !info} onClick={() => (info?.channel ?? "stable") !== c && p.onChannel(c)}>
                    {c === "stable" ? "Stable" : "Beta"}
                  </button>
                ))}
              </span>
              {info?.portable ? <span className="t3-tag">portable</span> : null}
              <span className="t3-muted hint updates-channel-note">
                {(info?.channel ?? "stable") === "beta"
                  ? "Beta gets test versions first (tags like 0.3.0-beta.1). Use it on one PC before the office."
                  : "Stable gets tested versions only."}{" "}
                The app never installs an older version: switching from Beta back to Stable keeps the version you have until a newer stable one comes out.
              </span>
            </td>
          </tr>
          <tr>
            <td>Update address</td>
            <td>{info?.endpoint ? <span className="t3-data">{info.endpoint}</span> : <span className="t3-faint">None in this build</span>}</td>
          </tr>
          <tr>
            <td>Last checked</td>
            <td className="t3-data">{formatChecked(info?.settings.lastCheckedMs)}</td>
          </tr>
          <tr>
            <td>Result</td>
            <td>
              <span className={`t3-status t3-status--${r.tone}`}>{r.text}</span>
            </td>
          </tr>
          <tr>
            <td>Check once a day</td>
            <td>
              <span className="updates-switch">
                <button type="button" className="t3-switch" role="switch" aria-checked={!!info?.settings.checkDaily} aria-label="Check once a day" disabled={!enabled} onClick={() => p.onDaily(!info?.settings.checkDaily)} />
                <span className="t3-muted">
                  Off by default. When on, the app asks the update address once a day for a new version, also right after it starts. It never installs by itself.
                </span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>

      {info?.waitingForStable ? (
        <p className="t3-status t3-status--warn updates-waiting" role="note">
          You have the beta {p.appVersion}. On Stable, the next update comes when a stable version newer than {p.appVersion} is released; until then nothing changes.
        </p>
      ) : null}

      {!enabled && info ? (
        <p className="t3-muted hint" role="note">
          Updates are off: {info.disabledReason ?? "this build cannot check for updates."}
        </p>
      ) : null}

      <div className="updates-actions">
        <button type="button" className="t3-btn" disabled={!enabled || busy} onClick={p.onCheck}>
          {s.phase === "checking" ? "Checking…" : "Check for updates"}
        </button>
        {s.phase === "uptodate" ? <span className="t3-muted">You have the latest version.</span> : null}
      </div>

      {s.phase === "error" && s.error ? (
        <p className="hint err" role="alert">
          {s.error}
        </p>
      ) : null}

      {showRelease && result ? (
        <div className="t3-card updates-release">
          <div className="t3-label">New version</div>
          <h3 className="t3-title">
            T3Lab Harness {result.version} <span className="t3-faint t3-data">{result.date ? result.date.slice(0, 10) : ""}</span>
          </h3>
          {result.notes ? <pre className="updates-notes">{result.notes.replace(/\*\*(.+?)\*\*/g, "$1")}</pre> : <p className="t3-faint">No release notes.</p>}

          {info?.portable ? (
            <>
              <p className="t3-muted">
                This is the portable build, so it does not update itself. Download the new portable zip, close the app and unzip it over this folder (your data folder next to the exe is kept), or into a new folder.
              </p>
              <div className="updates-actions">
                {result.portableUrl ? (
                  <button type="button" className="t3-btn t3-btn--primary" onClick={() => p.onOpen(result.portableUrl!)}>
                    Download the portable zip
                  </button>
                ) : null}
                {result.pageUrl ? (
                  <button type="button" className="t3-btn t3-btn--ghost" onClick={() => p.onOpen(result.pageUrl!)}>
                    Open the download page
                  </button>
                ) : null}
              </div>
              {result.portableSha256 ? <p className="t3-faint hint">SHA-256 <span className="t3-data">{result.portableSha256}</span></p> : null}
            </>
          ) : (
            <>
              {s.phase === "available" || (s.phase === "error" && !s.progress) ? (
                <div className="updates-actions">
                  <button type="button" className="t3-btn t3-btn--primary" onClick={p.onDownloadAndInstall}>
                    Download and install
                  </button>
                  <span className="t3-faint">The app checks the signature, closes, installs for your Windows user and starts again.</span>
                </div>
              ) : null}
              {s.phase === "downloading" ? (
                <div className="updates-progress" aria-live="polite">
                  <div className="t3-meter" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0}>
                    <i style={{ width: `${pct ?? 0}%` }} />
                  </div>
                  <span className="t3-data t3-muted">
                    Downloading {s.progress ? mb(s.progress.downloaded) : ""}
                    {s.progress?.total ? ` of ${mb(s.progress.total)}` : ""}
                    {pct !== undefined ? ` · ${pct}%` : ""}
                  </span>
                </div>
              ) : null}
              {s.phase === "downloaded" && !p.blockingRuns.length ? (
                <div className="updates-actions">
                  <button type="button" className="t3-btn t3-btn--primary" onClick={p.onInstall}>
                    Install and restart
                  </button>
                  <span className="t3-faint">Downloaded and verified.</span>
                </div>
              ) : null}
              {s.phase === "installing" ? <p className="t3-muted" aria-live="polite">Installing. T3Lab Harness closes now, installs the update and starts again.</p> : null}
            </>
          )}
        </div>
      ) : null}

      {p.blockingRuns.length ? (
        <div className="t3-card updates-blocked" role="alert">
          <span className="t3-status t3-status--warn">
            {p.blockingRuns.length === 1 ? "An agent run is in progress" : `${p.blockingRuns.length} agent runs are in progress`}
          </span>
          <p className="t3-muted">Installing restarts the app and would cut the run off. Wait until it ends, or stop it now.</p>
          <div className="updates-actions">
            <button type="button" className="t3-btn t3-btn--danger" onClick={p.onStopRuns}>
              Stop {p.blockingRuns.length === 1 ? "the run" : "the runs"}
            </button>
            <button type="button" className="t3-btn t3-btn--ghost" onClick={p.onWait}>
              Wait
            </button>
          </div>
        </div>
      ) : null}

      <OfflinePack {...p} />

      <h3 className="t3-label updates-sub">Revit add-in</h3>
      {p.oldAddins.length ? (
        <p className="t3-status t3-status--warn" role="alert">
          {p.oldAddins.some((a) => a.app !== "Revit") ? "An add-in is" : "Revit add-in is"} older than the app ({p.oldAddins.map((a) => `${a.app} ${a.version}: ${a.addinVersion}`).join(", ")}; app {p.appVersion}). Restart {[...new Set(p.oldAddins.map((a) => a.app))].join(" and ")} after updating.
        </p>
      ) : null}
      <p className="t3-muted hint">
        Each update also updates the add-in in{" "}
        <span className="t3-data">%APPDATA%\Autodesk\Revit\Addins\&lt;year&gt;\</span> for every Revit year found. If Revit is open, the new add-in is put next to the old one and loads when you restart Revit.
        The portable build installs or repairs it from Connections → Revit add-in.
      </p>
    </div>
  );
}

/** Settings → Updates with the shared controller and the Core (runs in progress, add-in versions). */
export function UpdatesPanel({ controller = updates() }: { controller?: UpdatesController }) {
  const core = useCore();
  const [state, setState] = useState<UpdatesState>(controller.state);
  const [coreVersion, setCoreVersion] = useState("");
  const [hosts, setHosts] = useState<{ app: string; version: string; addinVersion?: string }[]>([]);
  const [blockingRuns, setBlockingRuns] = useState<ActiveRun[]>([]);

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    void controller.load();
    core.call("core.info", {}).then((i) => setCoreVersion(i.version)).catch(() => {});
    core
      .call("tools.servers", {})
      .then((s) => setHosts(s.flatMap((x) => x.hosts ?? [])))
      .catch(() => {});
  }, [controller, core]);

  const appVersion = state.info?.version || coreVersion;
  const activeRuns = useCallback(() => core.call("runs.active", {}).catch(() => [] as ActiveRun[]), [core]);

  const installIfFree = async () => {
    const runs = await activeRuns();
    setBlockingRuns(runs);
    if (!runs.length) await controller.install();
  };

  return (
    <UpdatesPanelView
      state={state}
      appVersion={appVersion}
      blockingRuns={blockingRuns}
      oldAddins={appVersion ? olderAddins(appVersion, hosts) : []}
      onCheck={() => void controller.check()}
      onDaily={(on) => void controller.setDaily(on)}
      onChannel={(c) => void controller.setChannel(c)}
      onOfflineCheck={(path) => void controller.inspectOffline(path)}
      onOfflineInstall={async () => {
        // Installing restarts the app: the same check for runs in progress as an online update.
        const runs = await activeRuns();
        setBlockingRuns(runs);
        if (!runs.length) await controller.installOffline();
      }}
      onDownloadAndInstall={async () => {
        const runs = await activeRuns();
        setBlockingRuns(runs);
        if (runs.length) return;
        // A run may start while the file downloads, so ask the Core again before installing.
        if (await controller.download()) await installIfFree();
      }}
      onInstall={() => void installIfFree()}
      onStopRuns={async () => {
        await Promise.all(blockingRuns.map((r) => core.call("run.cancel", { runId: r.runId }).catch(() => {})));
        setBlockingRuns(await activeRuns());
      }}
      onWait={() => setBlockingRuns([])}
      onOpen={(url) => void controller.bridge.openLink(url).catch(() => {})}
    />
  );
}
