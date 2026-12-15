import type { HostAddinId, HostAppCheck, HostAppId, HostAppStatus, HostAddinResult, HostAddinStatus, HostAddinLatest, McpCatalogItem, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { CopyButton } from "./CopyButton";
import { ToolPerms } from "./McpCatalogPanel";

type Action = "install" | "check" | "uninstall";

/**
 * Connections → Apps & MCP, the Design apps group (docs/architecture.md 6.7). The Revit and AutoCAD add-ins come from
 * their own repositories: one Install button per host downloads the newest release (checked against
 * the SHA-256 GitHub publishes), or the fallback release built into this app when GitHub cannot be
 * used, and runs its installer; nothing happens without the click. Status shows the
 * installed version and whether Revit / AutoCAD answers right now. The other design apps with a
 * T3Lab MCP server (SketchUp, Archicad, Tekla) come from the MCP catalogue, in the same list, with their
 * real state (not released yet, not installed, connected).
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

/** Catalogue entries for design apps other than Revit and AutoCAD: T3Lab bridges whose repository is not an add-in's. */
export function designAppEntries(items: McpCatalogItem[], hosts: Pick<HostAddinStatus, "pinned">[]): McpCatalogItem[] {
  const repos = hosts.map((h) => h.pinned.repo.toLowerCase());
  return items.filter((s) => s.runtime === "bridge" && s.publisher === "T3Lab" && !repos.some((r) => s.repoUrl.toLowerCase().endsWith(r)));
}

/** The T3Lab bridge of the Revit or AutoCAD add-in (same repository): what external agents connect to. */
export function bridgeOf(items: McpCatalogItem[], h: Pick<HostAddinStatus, "pinned">): McpCatalogItem | undefined {
  const repo = h.pinned.repo.toLowerCase();
  return items.find((s) => s.runtime === "bridge" && s.publisher === "T3Lab" && s.repoUrl.toLowerCase().endsWith(repo));
}

/** "T3Lab SketchUp MCP" → "SketchUp". */
export const appName = (name: string) => name.replace(/^T3Lab\s+/, "").replace(/\s+MCP$/, "");

export function HostAddinsPanel({ more, tools }: {
  /** Rows after the design apps in the same list (Autodesk Docs). */
  more?: ReactNode;
  tools?: ToolInfo[];
}) {
  const t = useT();
  const core = useCore();
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [busy, setBusy] = useState<{ id: HostAddinId; action: Action }>();
  const [result, setResult] = useState<Partial<Record<HostAddinId, HostAddinResult & { action: Action }>>>({});
  const [confirmRemove, setConfirmRemove] = useState<HostAddinId>();
  const [error, setError] = useState<string>();
  /** The newest release of each add-in on GitHub (asked when the page opens; kept an hour by the Core). */
  const [latest, setLatest] = useState<Partial<Record<HostAddinId, HostAddinLatest>>>({});
  /** The MCP catalogue, for SketchUp, Archicad, Tekla and any later design app. */
  const [catalog, setCatalog] = useState<McpCatalogItem[]>([]);
  const loadLatest = useCallback((force = false) => {
    void core.call("hostAddins.latest", force ? { force: true } : {}).then((l) => {
      setLatest(Object.fromEntries(l.map((x) => [x.id, x])));
      // The status now knows the newest release: the button names it and "update available" compares with it.
      void core.call("hostAddins.status", { probe: false }).then((h) => setHosts((cur) => cur?.map((s) => {
        const n = h.find((x) => x.id === s.id);
        if (!n) return s;
        const { newest: _old, ...rest } = s;
        return { ...rest, updateAvailable: n.updateAvailable, ...(n.newest ? { newest: n.newest } : {}) };
      }) ?? cur)).catch(() => {});
    }).catch(() => {});
  }, [core]);
  useEffect(() => loadLatest(), [loadLatest]);
  /** SketchUp, Tekla and Archicad: installed (their descriptor) and running, from the Core. */
  const [apps, setApps] = useState<HostAppStatus[]>([]);
  const [appCheck, setAppCheck] = useState<Partial<Record<HostAppId, HostAppCheck>>>({});
  const [appBusy, setAppBusy] = useState<HostAppId>();
  const loadApps = useCallback(() => {
    let probed = false;
    void core.call("hostApps.status", { probe: false }).then((h) => { if (!probed) setApps(h); }).catch(() => {});
    void core.call("hostApps.status", {}).then((h) => { probed = true; setApps(h); }).catch(() => {});
  }, [core]);
  useEffect(loadApps, [loadApps]);
  const checkApp = async (id: HostAppId) => {
    setAppBusy(id);
    try {
      const r = await core.call("hostApps.check", { id });
      setAppCheck((x) => ({ ...x, [id]: r }));
      setApps((xs) => xs.map((x) => (x.id === id ? r.status : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAppBusy(undefined);
    }
  };
  const loadCatalog = useCallback(() => void core.call("mcpCatalog.list", {}).then(setCatalog).catch(() => {}), [core]);
  useEffect(loadCatalog, [loadCatalog]);

  // First what is on disk (at once), then the running Revit / AutoCAD windows (a health call each).
  const refresh = useCallback(() => {
    let probed = false;
    void core.call("hostAddins.status", { probe: false }).then((h) => { if (!probed) setHosts(h); }).catch(() => {});
    void core.call("hostAddins.status", {}).then((h) => { probed = true; setHosts(h); }).catch((e: Error) => setError(e.message));
  }, [core]);
  useEffect(refresh, [refresh]);
  // While a job runs, its stage (download, check, install) is polled.
  useActiveInterval(refresh, 1000, !!busy);

  const run = async (id: HostAddinId, action: Action) => {
    setBusy({ id, action });
    setError(undefined);
    setConfirmRemove(undefined);
    try {
      const r = action === "install" ? await core.call("hostAddins.install", { id }) : await core.call(action === "check" ? "hostAddins.check" : "hostAddins.uninstall", { id });
      setResult((x) => ({ ...x, [id]: { ...r, action } }));
      setHosts((h) => h?.map((s) => (s.id === id ? r.status : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      refresh();
    } finally {
      setBusy(undefined);
    }
  };

  const toolbar = (
    <div className="mcp-bar">
      <h3 className="t3-label">{t("nav.designApps")}</h3>
      <span className="grow" />
      <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => (refresh(), loadLatest(true), loadCatalog(), loadApps())}>{t("hosts.refresh")}</button>
    </div>
  );
  // While the add-ins are not known yet (or could not be read), the rows after them stay reachable.
  if (!hosts) return (
    <div className="addin-panel">
      {toolbar}
      {error ? <div className="run-error notice" role="alert">{error}</div> : <p className="t3-faint hint" role="status">{t("apps.checking")}</p>}
      {more && <ul className="conn-list t3-card" aria-label={t("nav.designApps")}>{more}</ul>}
    </div>
  );
  const windowsOnly = hosts.length > 0 && hosts.every((h) => h.windowsOnly);
  const others = designAppEntries(catalog, hosts);
  // One connect call for every bridge on this page (Revit's and AutoCAD's, SketchUp, Archicad, Tekla).
  const actOn = (id: string) => async (action: "connect" | "disconnect") => {
    const item = await core.call(action === "connect" ? "mcpCatalog.connect" : "mcpCatalog.disconnect", { id });
    setCatalog((xs) => xs.map((x) => (x.id === item.id ? item : x)));
    return item;
  };

  return (
    <div className="addin-panel">
      {toolbar}
      <ul className="conn-list t3-card" aria-label={t("nav.designApps")}>
        {/* Not Windows: Revit and AutoCAD keep their row, with no action, so the list is the same everywhere. */}
        {windowsOnly && hosts.map((h) => (
          <li key={h.id} className="conn-row addin-row" data-host={h.id}>
            <span className="conn-name"><span>{h.app}</span></span>
            <span className="conn-state"><span className="t3-status t3-status--ring">{t("hosts.windowsOnly")}</span></span>
            <span className="conn-actions" />
          </li>
        ))}
        {!windowsOnly && hosts.map((h) => {
          const b = bridgeOf(catalog, h);
          return <AddinRow key={h.id} h={h} busy={busy} result={result[h.id]} confirmRemove={confirmRemove === h.id} {...(latest[h.id] ? { latest: latest[h.id]! } : {})}
            {...(b ? { bridge: <BridgeSwitch s={b} app={h.app} onAct={actOn(b.id)} {...(tools ? { tools } : {})} /> } : {})}
            onRun={(action) => void run(h.id, action)} onConfirmRemove={(on) => setConfirmRemove(on ? h.id : undefined)} />;
        })}
        {others.map((s) => {
          const hid = hostAppIdOf(s);
          const host = hid ? apps.find((a) => a.id === hid) : undefined;
          return <DesignAppRow key={s.id} s={s} {...(tools ? { tools } : {})} onAct={actOn(s.id)}
            {...(host ? { host, checking: appBusy === host.id, onCheck: () => void checkApp(host.id), ...(appCheck[host.id] ? { checked: appCheck[host.id]! } : {}) } : {})} />;
        })}
        {more}
      </ul>
      {windowsOnly && <p className="t3-muted hint">{t("hosts.windowsOnlyHint")}</p>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
    </div>
  );
}

const MCP_STATE: Record<McpCatalogItem["state"], [string, MessageKey]> = {
  unsupported: ["t3-status--ring", "mcp.unsupported"],
  "not-installed": ["t3-status--ring", "settings.notInstalled"],
  ready: ["t3-status--ring", "mcp.ready"],
  connected: ["t3-status--ok", "conn.connected"],
  error: ["t3-status--err", "common.error"],
};

/**
 * Inside the details of the Revit or AutoCAD row: the add-in's own bridge (bridge.py) as an MCP
 * server for agents outside T3Lab, on or off, with its tools and whether each asks first. The
 * assistant here talks to the add-in directly and does not need it. Shown once the bridge is on this PC.
 */
export function BridgeSwitch({ s, app, tools, onAct }: { s: McpCatalogItem; app: string; tools?: ToolInfo[]; onAct: (action: "connect" | "disconnect") => Promise<McpCatalogItem> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Only once its files are on this PC (ready, connected or failed); before that the add-in's Install brings it.
  if (s.state !== "connected" && s.state !== "ready" && s.state !== "error") return null;
  const on = s.state === "connected";
  const locked = s.fromMcpJson ? t("mcp.fromMcp") : s.managed ? t("policy.agentManaged") : undefined;
  const canConnect = s.state === "ready" || (s.state === "error" && !s.fromMcpJson);
  const flip = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const item = await onAct(on ? "disconnect" : "connect");
      if (item.state === "error" && item.detail) setError(item.detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const line = error ?? (s.state === "error" ? s.detail : undefined);
  return (
    <div className="addin-bridge" data-bridge={s.id}>
      <div className="addin-bridge-head">
        <span className="t3-label">{t("mcp.bridgeRow")}</span>
        {on && <span className="t3-faint">{t("nav.nTools", { count: s.toolCount })}</span>}
        <span className="grow" />
        <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("mcp.switchFor", { name: `${t("mcp.bridgeRow")} (${app})` })} title={locked}
          disabled={busy || !!locked || (!on && !canConnect)} onClick={() => void flip()} />
      </div>
      <p className="t3-faint hint">{t("mcp.bridgeRowHint", { app })}</p>
      {line && <p className="hint err" role="alert">{line}</p>}
      {on && tools && <ToolPerms tools={tools.filter((x) => x.server === s.id)} />}
    </div>
  );
}

/** The catalogue id of SketchUp, Tekla or Archicad's bridge → the host the Core starts from its descriptor. */
export function hostAppIdOf(s: Pick<McpCatalogItem, "id">): HostAppId | undefined {
  const id = s.id.replace(/^t3lab-/, "");
  return id === "sketchup" || id === "tekla" || id === "archicad" ? id : undefined;
}

/** The row's status once the program's bridge is on this PC (installed, or answering); undefined = the catalogue's state. */
export function hostAppState(host: HostAppStatus | undefined): { cls: string; key: MessageKey; vars?: Record<string, string | number> } | undefined {
  if (!host || host.windowsOnly || (!host.installed && !host.running.length)) return undefined;
  if (host.probed === false) return { cls: "t3-status--ring", key: "apps.checking" };
  if (host.running.some((r) => !r.supported)) return { cls: "t3-status--warn", key: "hosts.updateAddin" };
  const n = host.running.length;
  return n ? { cls: "t3-status--ok", key: "hosts.answering", vars: { count: n } } : { cls: "t3-status--ring", key: "hosts.notAnswering" };
}

/** The line a Check leaves in the row: answering (with the version) or not running. */
export function hostAppLine(host: HostAppStatus, c: HostAppCheck, t: (k: MessageKey, v?: Record<string, string | number>) => string): { text: string; tone: "ok" | "muted" } {
  const on = c.status.running.filter((x) => x.supported);
  return on.length ? { text: t("addin.answering", { app: host.app, version: on[0]!.version || "?" }), tone: "ok" } : { text: t("addin.notRunning", { app: host.app }), tone: "muted" };
}

/**
 * A design app served by a T3Lab MCP bridge (SketchUp, Archicad, Tekla): the same row as Revit and
 * AutoCAD. Its part inside the host program is installed there by the user; this row connects the
 * bridge once it is on this PC, and says plainly when the server is not released yet. Set up opens
 * the row's details: what to install and where.
 */
export function DesignAppRow({ s, onAct, tools, host, checked, checking, onCheck }: {
  s: McpCatalogItem; onAct: (action: "connect" | "disconnect") => Promise<McpCatalogItem>; tools?: ToolInfo[];
  /** The Core's view of the program (installed from its descriptor, running): the row's state when it is on this PC. */
  host?: HostAppStatus; checked?: HostAppCheck; checking?: boolean; onCheck?: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const hostState = hostAppState(host);
  const [cls, key] = hostState ? [hostState.cls, hostState.key] : s.state === "unsupported" ? ["t3-status--ring", "hosts.windowsOnly" as MessageKey] : s.planned && s.state !== "connected" ? ["t3-status--ring", "mcp.planned" as MessageKey] : MCP_STATE[s.state];
  const act = async (action: "connect" | "disconnect") => {
    setBusy(true);
    setError(undefined);
    try {
      const item = await onAct(action);
      if (item.state === "error" && item.detail) setError(item.detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const canConnect = !s.managed && (s.state === "ready" || (s.state === "error" && !s.fromMcpJson));
  const line = error ?? (host?.note) ?? (s.state === "error" ? s.detail : undefined);
  const version = host?.installed ? (host.installed.version === "unknown" ? t("hosts.versionUnknown") : host.installed.version) : undefined;
  const checkLine = checked && host ? hostAppLine(host, checked, t) : undefined;
  return (
    <li className="conn-row" data-app={s.id} {...(host ? { "data-host-app": host.id } : {})}>
      <span className="conn-name">
        <span>{appName(s.name)}</span>
        {(version || (s.state === "connected" && s.toolCount > 0)) && (
          <span className="conn-name-sub t3-data">{[version, s.state === "connected" && s.toolCount > 0 ? t("nav.nTools", { count: s.toolCount }) : ""].filter(Boolean).join(" ")}</span>
        )}
      </span>
      <span className="conn-state"><span className={`t3-status ${cls}`} title={s.detail}>{hostState ? t(key, hostState.vars) : s.state === "connected" && s.detail ? s.detail : t(key)}</span></span>
      <span className="conn-actions">
        {host && onCheck && <button className="t3-btn t3-btn--sm addin-check-btn" disabled={busy || checking} onClick={onCheck}>{checking ? t("hosts.checking") : t("hosts.check")}</button>}
        {s.state === "connected" && !s.fromMcpJson && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void act("disconnect")}>{t("mcp.disconnect")}</button>}
        {canConnect && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void act("connect")}>{busy ? t("mcp.connecting") : s.state === "error" ? t("common.retry") : t("mcp.connect")}</button>}
        {!canConnect && s.state !== "connected" && s.state !== "unsupported" && !s.planned && <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t("hosts.setUp")}</button>}
      </span>
      <div className="conn-sub" role="status">
        {line && <span className={`conn-line ${error || s.state === "error" ? "conn-line--err" : "conn-line--warn"}`} title={line}>{line}</span>}
        {!line && checkLine && <span className="conn-line" title={checkLine.text}>{checkLine.text}</span>}
        <details className="row-details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{s.planned ? t("mcp.plannedWhat") : t("summary.details")}</summary>
          <div className="conn-details">
            {host?.installed && <p className="t3-faint hint">{host.installed.descriptor === "installed" ? t("hosts.descInstalled") : t("hosts.descBuiltin")} <span className="t3-data">{host.installed.folder}</span></p>}
            {checked?.output && <pre className="t3-data addin-output">{checked.output}</pre>}
            <p className="t3-muted hint">{s.description}</p>
            <p className="t3-faint hint">{s.needs}</p>
            {s.installNote && <p className="t3-faint hint">{s.installNote}</p>}
            {s.hostPart && <p className="t3-faint hint"><span className="t3-label">{t("mcp.inHost")}</span> {s.hostPart}</p>}
            {s.repoUrl && <p className="t3-faint hint"><a href={s.repoUrl} target="_blank" rel="noreferrer">{s.repoUrl.replace(/^https:\/\/github\.com\//, "")}</a></p>}
            {s.state === "connected" && tools && <ToolPerms tools={tools.filter((x) => x.server === s.id)} />}
          </div>
        </details>
      </div>
    </li>
  );
}

/**
 * The one main action of a host: install, update, or (quiet) reinstall, with the version Install
 * takes: the newest release when the last check found one, else the fallback built into this app.
 */
export function addinAction(h: Pick<HostAddinStatus, "installed" | "updateAvailable" | "pinned" | "newest">): { label: MessageKey; vars: Record<string, string>; primary: boolean } {
  const version = h.newest?.version ?? h.pinned.version;
  if (!h.installed) return { label: "addin.installV", vars: { version }, primary: true };
  if (h.updateAvailable) return { label: "addin.updateTo", vars: { version }, primary: true };
  return { label: "addin.reinstall", vars: {}, primary: false };
}

/**
 * When Install will take the fallback instead of the newest release, why: GitHub publishes no
 * checksum for it, or GitHub could not be reached. Nothing when update checks are off (IT's choice).
 */
export function latestNote(l: HostAddinLatest | undefined, fallback: string, t: (k: MessageKey, v?: Record<string, string | number>) => string): string | undefined {
  if (!l) return undefined;
  if (l.state === "error") return t("addin.unreachable", { fallback });
  if (l.state === "checked" && l.version && !l.digest) return t("addin.newerNoDigest", { version: l.version, fallback });
  return undefined;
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
export function AddinRow({ h, busy, result: r, confirmRemove, latest, bridge, onRun, onConfirmRemove }: {
  h: HostAddinStatus; busy: { id: HostAddinId; action: Action } | undefined; result: (HostAddinResult & { action: Action }) | undefined; confirmRemove: boolean;
  latest?: HostAddinLatest;
  /** The add-in's bridge for external agents (BridgeSwitch), in the details. */
  bridge?: ReactNode;
  onRun: (a: Action) => void; onConfirmRemove: (on: boolean) => void;
}) {
  const t = useT();
  const answering = h.running.filter((x) => x.supported).length;
  const status = h.probed === false
    ? ["t3-status--ring", t("apps.checking")]
    : h.running.some((x) => !x.supported)
      ? ["t3-status--warn", t("hosts.updateAddin")]
      : answering
        ? ["t3-status--ok", t("hosts.answering", { count: answering })]
        : ["t3-status--ring", t("hosts.notAnswering")];
  const mine = busy?.id === h.id;
  const job = mine ? h.job : undefined;
  const main = addinAction(h);
  const line = addinLine(h, r, job, t);
  const note = latestNote(latest, h.pinned.version, t);
  return (
    <li className="conn-row addin-row" data-host={h.id}>
      <span className="conn-name">
        <span>{h.app}</span>
        <span className="conn-name-sub t3-data">
          {h.installed ? h.installed.version : t("settings.notInstalled")}
          {h.updateAvailable ? <span className="t3-tag">{t("hosts.updateAvailable")}</span> : null}
        </span>
      </span>
      <span className="conn-state"><span className={`t3-status ${status[0]}`} title={status[1]}>{status[1]}</span></span>
      <span className="conn-actions">
        <button className={`t3-btn t3-btn--sm addin-main-btn${main.primary ? " t3-btn--primary" : ""}`} disabled={!h.canInstall || !!busy} title={h.detail} onClick={() => onRun("install")}>
          {mine && busy?.action === "install" ? t("ocr.installing") : t(main.label, main.vars)}
        </button>
        <button className="t3-btn t3-btn--sm addin-check-btn" disabled={!!busy} onClick={() => onRun("check")}>{mine && busy?.action === "check" ? t("hosts.checking") : t("hosts.check")}</button>
        {h.installed && (confirmRemove ? (
          <>
            <button className="t3-btn t3-btn--sm t3-btn--danger" disabled={!!busy} onClick={() => onRun("uninstall")}>{t("hosts.removeConfirm", { app: h.app })}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onConfirmRemove(false)}>{t("conn.keep")}</button>
          </>
        ) : (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => onConfirmRemove(true)}>{t("hosts.remove")}</button>
        ))}
      </span>
      <div className="conn-sub" role="status">
        {line && <span className={`conn-line${line.tone === "warn" || line.tone === "err" ? ` conn-line--${line.tone}` : ""}`} title={line.text}>{line.text}</span>}
        {r?.restartHost && <span className="conn-line conn-line--warn">{t("hosts.restartB", { app: h.app })}</span>}
        {!line && !r?.restartHost && note && <span className="conn-line" title={note}>{note}</span>}
        <details className="row-details">
          <summary>{t("summary.details")}</summary>
          <div className="conn-details">
            <p className="t3-faint hint">
              {t("hosts.from")} <span className="t3-data">{h.pinned.repo}</span>
              {h.newest && <>, {t("hosts.newest")} <span className="t3-data">{h.newest.tag}</span></>}
              ; {t("hosts.pinned")} <span className="t3-data">{h.pinned.tag}</span>, SHA-256 <span className="t3-data" title={h.pinned.sha256}>{h.pinned.sha256.slice(0, 12)}…</span>
            </p>
            {r?.release && <p className="t3-faint hint">{r.release.source === "newest" ? t("hosts.newest") : t("hosts.pinned")} <span className="t3-data">{r.release.tag}</span>{r.release.reason ? `: ${r.release.reason}` : ""}</p>}
            {h.versionNote && <p className="hint">{h.versionNote}</p>}
            {r?.sha256 && <p className="t3-faint hint">SHA-256 <span className="t3-data">{r.sha256}</span></p>}
            {r?.output && (
              <>
                <div className="tool-result-head"><span className="t3-label">{t("chat.result")}</span><CopyButton text={r.output} /></div>
                <pre className="t3-data addin-output">{r.output}</pre>
              </>
            )}
            {bridge}
          </div>
        </details>
      </div>
    </li>
  );
}
