import type { ActiveRun, ItPolicyState } from "@t3lab/protocol";
import { usePolicy } from "../core/policy";
import { PolicyNote } from "./PolicyNote";
import { useCallback, useEffect, useState } from "react";
import { restartReady, updates, type UpdateChannel, type UpdatesController, type UpdatesState } from "../core/updates";
import { useCore } from "../core/useCore";
import { formatDate, useT, t } from "../i18n";
import { Segmented } from "./Segmented";
import { FolderField } from "./FolderField";
import { DOT } from "./Dots";


export interface UpdatesPanelViewProps {
  state: UpdatesState;
  /** The IT policy from the Core, when there is one. */
  policy?: ItPolicyState | undefined;
  /** The app version; the Core version in the browser build. */
  appVersion: string;
  /** Runs in progress that block the install, when the user asked to install. */
  blockingRuns: ActiveRun[];
  onCheck: () => void;
  onAuto: (on: boolean) => void;
  onChannel: (c: UpdateChannel) => void;
  onOfflineCheck: (path: string) => void;
  onOfflineInstall: () => void;
  onDownloadAndInstall: () => void;
  /** Restart to update: installs the downloaded package and relaunches (after the check for runs). */
  onRestart: () => void;
  onStopRuns: () => void;
  onWait: () => void;
  onOpen: (url: string) => void;
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Install from offline pack: a folder or .zip path (pasted or typed), checked before anything runs. */
function OfflinePack(p: UpdatesPanelViewProps) {
  const t = useT();
  const o = p.state.offline;
  const [path, setPath] = useState(o?.path ?? "");
  const pack = o?.pack;
  const portable = !!p.state.info?.portable;
  return (
    <div className="updates-offline" data-testid="offline-pack">
      <h3 className="t3-label updates-sub">{t("upd.offlineTitle")}</h3>
      <p className="t3-muted hint">
        {t("upd.offlineLead")}
      </p>
      <div className="catalog-path">
        <FolderField kind="file" filters={[{ name: "Zip", extensions: ["zip"] }]} className="grow" value={path} onChange={setPath} placeholder={"D:\T3Lab-Harness-0.2.0-offline-win-x64.zip"} spellCheck={false} aria-label={t("upd.packAria")} />
        <button type="button" className="t3-btn t3-btn--sm" disabled={!path.trim() || o?.phase === "checking" || o?.phase === "installing"} onClick={() => p.onOfflineCheck(path)}>
          {o?.phase === "checking" ? t("upd.checking") : t("upd.checkPack")}
        </button>
      </div>
      {o?.phase === "error" && o.error ? <p className="hint err" role="alert">{o.error}</p> : null}
      {pack && (o?.phase === "ready" || o?.phase === "installing" || o?.phase === "done") ? (
        <div className="t3-card updates-release">
          <span className={`t3-status ${pack.newer ? "t3-status--warn" : "t3-status--ok"}`}>
            {t("upd.verified", { version: pack.version, channel: pack.channel })}{pack.newer ? "" : ` — ${t("upd.notNewer")}`}
          </span>
          <p className="t3-faint hint">
            {t("upd.packFiles", { files: pack.files, size: mb(pack.bytes), kf: pack.knowledgeFiles })}{pack.addins.length ? `; ${t("upd.addins", { list: pack.addins.map((a) => a.replace(/^addins\//, "")).join(", ") })}` : ""}.
          </p>
          {o?.phase === "done" ? (
            <p className="t3-muted" role="status">{pack.newer ? t("upd.installingNew") : t("upd.copied")}</p>
          ) : (
            <div className="updates-actions">
              <button type="button" className="t3-btn t3-btn--primary" disabled={o?.phase === "installing" || (portable && pack.newer)} onClick={p.onOfflineInstall}>
                {o?.phase === "installing" ? t("upd.installingDots") : pack.newer ? t("upd.offlineTitle") : t("upd.copyFiles")}
              </button>
              <span className="t3-faint">{portable && pack.newer ? t("upd.portableNo") : pack.newer ? t("upd.closes") : t("upd.alreadyNewer")}</span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function formatChecked(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return t("upd.never");
  const min = Math.round((now - ms) / 60_000);
  const when = formatDate(ms, undefined, { dateStyle: "medium", timeStyle: "short" });
  if (min < 1) return t("upd.justNow", { when });
  if (min < 60) return t("upd.minAgo", { n: min, when });
  return when;
}

function resultText(s: UpdatesState): { text: string; tone: "ok" | "warn" | "err" | "ring" } {
  const last = s.info?.settings;
  switch (s.phase) {
    case "checking":
      return { text: t("upd.checking"), tone: "ring" };
    case "uptodate":
      return { text: t("upd.upToDate"), tone: "ok" };
    case "available":
    case "downloading":
    case "installing":
      return { text: t("upd.available", { v: s.result?.version ?? "?" }), tone: "warn" };
    case "ready":
      return { text: t("upd.ready", { v: s.result?.version ?? "?" }), tone: "warn" };
    case "error":
      return { text: t("upd.checkFailed"), tone: "err" };
    default:
      if (last?.lastResult === "up_to_date") return { text: t("upd.upToDateLast"), tone: "ok" };
      if (last?.lastResult === "available") return { text: t("upd.availableLast", { v: last.lastVersion ?? "?" }), tone: "warn" };
      if (last?.lastResult === "error") return { text: t("upd.lastFailed"), tone: "err" };
      return { text: t("upd.notChecked"), tone: "ring" };
  }
}

/** Settings → Updates, without effects (tested with each state in UpdatesPanel.test.tsx). */
export function UpdatesPanelView(p: UpdatesPanelViewProps) {
  const t = useT();
  const { state: s } = p;
  const info = s.info;
  const enabled = !!info?.enabled;
  const busy = s.phase === "checking" || s.phase === "downloading" || s.phase === "installing";
  const r = resultText(s);
  const result = s.result;
  const showRelease = !!result?.available && ["available", "downloading", "ready", "installing", "error"].includes(s.phase);
  const auto = !!info?.settings.autoUpdate;
  const pct = s.progress?.total ? Math.min(100, Math.round((s.progress.downloaded / s.progress.total) * 100)) : undefined;
  // The IT policy (docs/it-deployment.md): the Shell enforces it (info.managed); the Core's copy covers the browser build.
  const orgUpdates = p.policy?.policy.updates;
  const managed = !!info?.managed || (!!orgUpdates && orgUpdates !== "on");
  const channelLocked = !!info?.channelLocked || orgUpdates === "stable" || orgUpdates === "beta" || orgUpdates === "off";
  const updatesOff = orgUpdates === "off" || (!!info?.managed && !info.channelLocked);

  return (
    <div className="updates" data-phase={s.phase}>
      {managed && p.policy && (
        <PolicyNote state={p.policy}>{updatesOff ? t("policy.updatesOff") : t("policy.updatesChannel", { channel: (info?.channel ?? orgUpdates ?? "stable") === "beta" ? "Beta" : t("upd.stable") })}</PolicyNote>
      )}
      <table className="t3-table">
        <tbody>
          <tr>
            <td>{t("aps.version")}</td>
            <td className="t3-data">{p.appVersion || "…"}</td>
          </tr>
          <tr>
            <td>{t("upd.channel")}</td>
            <td className="updates-tags">
              <Segmented label={t("upd.channelAria")}>
                {(["stable", "beta"] as const).map((c) => (
                  <button key={c} type="button" aria-pressed={(info?.channel ?? "stable") === c} disabled={busy || !info || channelLocked} onClick={() => (info?.channel ?? "stable") !== c && p.onChannel(c)}>
                    {c === "stable" ? t("upd.stable") : "Beta"}
                  </button>
                ))}
              </Segmented>
              {info?.portable ? <span className="t3-tag">portable</span> : null}
              <span className="t3-muted hint updates-channel-note">
                {(info?.channel ?? "stable") === "beta"
                  ? t("upd.betaNote")
                  : t("upd.stableNote")}{" "}
                {t("upd.neverOlder")}
              </span>
            </td>
          </tr>
          <tr>
            <td>{t("upd.updateAddr")}</td>
            <td>{info?.endpoint ? <span className="t3-data">{info.endpoint}</span> : <span className="t3-faint">{t("upd.noneInBuild")}</span>}</td>
          </tr>
          <tr>
            <td>{t("upd.lastChecked")}</td>
            <td className="t3-data">{formatChecked(info?.settings.lastCheckedMs)}</td>
          </tr>
          <tr>
            <td>{t("chat.result")}</td>
            <td>
              <span className={`t3-status t3-status--${r.tone}`}>{r.text}</span>
            </td>
          </tr>
          <tr>
            <td>{t("upd.auto")}</td>
            <td>
              <span className="updates-switch">
                <button type="button" className="t3-switch" role="switch" aria-checked={enabled && auto} aria-label={t("upd.auto")} disabled={!enabled} onClick={() => p.onAuto(!auto)} />
                <span className="t3-muted">
                  {updatesOff ? t("upd.autoManaged") : info?.portable ? t("upd.autoPortable") : t("upd.autoHint")}
                </span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>

      {info?.waitingForStable ? (
        <p className="t3-status t3-status--warn updates-waiting" role="note">
          {t("upd.waitingStable", { v: p.appVersion })}
        </p>
      ) : null}

      {!enabled && info && !managed ? (
        <p className="t3-muted hint" role="note">
          {t("upd.off", { reason: info.disabledReason ?? t("upd.cannotCheck") })}
        </p>
      ) : null}

      <div className="updates-actions">
        <button type="button" className="t3-btn" disabled={!enabled || busy || s.phase === "ready"} onClick={p.onCheck}>
          {s.phase === "checking" ? t("upd.checking") : t("upd.check")}
        </button>
        {s.phase === "uptodate" ? <span className="t3-muted">{t("upd.latest")}</span> : null}
      </div>

      {s.phase === "error" && s.error ? (
        <p className="hint err" role="alert">
          {s.error}
        </p>
      ) : null}

      {showRelease && result ? (
        <div className="t3-card updates-release">
          <div className="t3-label">{t("upd.newVersion")}</div>
          <h3 className="t3-title">
            T3Lab Harness {result.version} <span className="t3-faint t3-data">{result.date ? result.date.slice(0, 10) : ""}</span>
          </h3>
          {result.notes ? <pre className="updates-notes">{result.notes.replace(/\*\*(.+?)\*\*/g, "$1")}</pre> : <p className="t3-faint">{t("upd.noNotes")}</p>}

          {info?.portable ? (
            <>
              <p className="t3-muted">
                {t("upd.portableLead")}
              </p>
              <div className="updates-actions">
                {result.portableUrl ? (
                  <button type="button" className="t3-btn t3-btn--primary" onClick={() => p.onOpen(result.portableUrl!)}>
                    {t("upd.dlPortable")}
                  </button>
                ) : null}
                {result.pageUrl ? (
                  <button type="button" className="t3-btn t3-btn--ghost" onClick={() => p.onOpen(result.pageUrl!)}>
                    {t("upd.openPage")}
                  </button>
                ) : null}
              </div>
              {result.portableSha256 ? <p className="t3-faint hint">SHA-256 <span className="t3-data">{result.portableSha256}</span></p> : null}
            </>
          ) : (
            <>
              {s.phase === "available" && auto ? <p className="t3-muted" aria-live="polite">{t("upd.autoDownloading")}</p> : null}
              {(s.phase === "available" && !auto) || s.phase === "error" ? (
                <div className="updates-actions">
                  <button type="button" className="t3-btn t3-btn--primary" onClick={p.onDownloadAndInstall}>
                    {t("upd.dlInstall")}
                  </button>
                  <span className="t3-faint">{t("upd.sigHint")}</span>
                </div>
              ) : null}
              {s.phase === "downloading" ? (
                <div className="updates-progress" aria-live="polite">
                  <div className="t3-meter" role="progressbar" aria-label={t("aps.download")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0}>
                    <i style={{ width: `${pct ?? 0}%` }} />
                  </div>
                  <span className="t3-data t3-muted">
                    {t("upd.downloading", { done: s.progress ? mb(s.progress.downloaded) : "" })}
                    {s.progress?.total ? ` ${t("upd.of", { total: mb(s.progress.total) })}` : ""}
                    {pct !== undefined ? `${DOT}${pct}%` : ""}
                  </span>
                </div>
              ) : null}
              {restartReady(s) && !p.blockingRuns.length ? (
                <div className="updates-actions">
                  <button type="button" className="t3-btn t3-btn--primary" onClick={p.onRestart}>
                    {t("updates.restart")}
                  </button>
                  <span className="t3-faint">{t("upd.verifiedDl")}</span>
                </div>
              ) : null}
              {s.phase === "installing" ? <p className="t3-muted" aria-live="polite">{t("upd.installingNow")}</p> : null}
            </>
          )}
        </div>
      ) : null}

      {p.blockingRuns.length ? (
        <div className="t3-card updates-blocked" role="alert">
          <span className="t3-status t3-status--warn">
            {t("upd.runsInProgress", { count: p.blockingRuns.length })}
          </span>
          <p className="t3-muted">{t("upd.cutOff")}</p>
          <div className="updates-actions">
            <button type="button" className="t3-btn t3-btn--danger" onClick={p.onStopRuns}>
              {t("upd.stopRuns", { count: p.blockingRuns.length })}
            </button>
            <button type="button" className="t3-btn t3-btn--ghost" onClick={p.onWait}>
              {t("upd.wait")}
            </button>
          </div>
        </div>
      ) : null}

      <OfflinePack {...p} />

    </div>
  );
}

/** Settings → Updates with the shared controller and the Core (runs in progress). */
export function UpdatesPanel({ controller = updates() }: { controller?: UpdatesController }) {
  const core = useCore();
  const [state, setState] = useState<UpdatesState>(controller.state);
  const [coreVersion, setCoreVersion] = useState("");
  const policy = usePolicy();

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    void controller.load();
    core.call("core.info", {}).then((i) => setCoreVersion(i.version)).catch(() => {});
  }, [controller, core]);

  const appVersion = state.info?.version || coreVersion;
  // Kept by the controller: the rail's Restart to update opens this panel when runs keep it waiting.
  const blockingRuns = state.blockingRuns ?? [];
  const activeRuns = useCallback(() => core.call("runs.active", {}).catch(() => [] as ActiveRun[]), [core]);

  return (
    <UpdatesPanelView
      state={state}
      policy={policy}
      appVersion={appVersion}
      blockingRuns={blockingRuns}
      onCheck={() => void controller.check()}
      onAuto={(on) => void controller.setAuto(on)}
      onChannel={(c) => void controller.setChannel(c)}
      onOfflineCheck={(path) => void controller.inspectOffline(path)}
      onOfflineInstall={async () => {
        // Installing restarts the app: the same check for runs in progress as an online update.
        const runs = await activeRuns();
        controller.setBlockingRuns(runs);
        if (!runs.length) await controller.installOffline();
      }}
      onDownloadAndInstall={async () => {
        const runs = await activeRuns();
        controller.setBlockingRuns(runs);
        if (runs.length) return;
        // A run may start while the file downloads, so ask the Core again before installing.
        if (await controller.download()) await controller.restart(activeRuns);
      }}
      onRestart={() => void controller.restart(activeRuns)}
      onStopRuns={async () => {
        await Promise.all(blockingRuns.map((r) => core.call("run.cancel", { runId: r.runId }).catch(() => {})));
        controller.setBlockingRuns(await activeRuns());
      }}
      onWait={() => controller.setBlockingRuns([])}
      onOpen={(url) => void controller.bridge.openLink(url).catch(() => {})}
    />
  );
}
