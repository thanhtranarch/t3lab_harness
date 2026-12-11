import { repoName } from "./HostAddinsPanel";
import type { McpCatalogItem, McpCatalogSources, Project, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useAppState } from "../core/appState";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { SkeletonRows } from "./ViewSkeleton";
import { FolderField } from "./FolderField";
import { ConfirmRemove } from "./ConfirmRemove";

const STATE: Record<McpCatalogItem["state"], [string, MessageKey]> = {
  unsupported: ["t3-status--ring", "mcp.unsupported"],
  "not-installed": ["t3-status--ring", "settings.notInstalled"],
  ready: ["t3-status--ring", "mcp.ready"],
  connected: ["t3-status--ok", "conn.connected"],
  error: ["t3-status--err", "common.error"],
};

const RUNTIME: Record<McpCatalogItem["runtime"], string> = { bridge: "T3Lab bridge", uvx: "Python (uv)", npx: "Node (npm)" };
const NETWORK: Record<McpCatalogItem["network"], MessageKey> = { none: "mcp.netNone", localhost: "mcp.netLocal", internet: "mcp.netInternet" };

/**
 * Installed (Connections → MCP servers → Installed): connected, or on this PC ready to connect —
 * a T3Lab bridge found, or a package the app installed. Everything else is in Browse.
 */
export function isInstalledEntry(s: Pick<McpCatalogItem, "state" | "runtime" | "installed">): boolean {
  if (s.state === "connected") return true;
  return s.runtime === "bridge" ? s.state === "ready" || s.state === "error" : !!s.installed;
}

/** A server's tools and whether each runs at once or asks first (read tools run at once). */
export function ToolPerms({ tools }: { tools: Pick<ToolInfo, "id" | "name" | "risk" | "description">[] }) {
  const t = useT();
  if (!tools.length) return <p className="t3-faint hint">{t("mcp.noTools")}</p>;
  return (
    <div className="tool-perms">
      <span className="t3-label">{t("nav.nTools", { count: tools.length })}</span>
      <ul>
        {tools.map((x) => (
          <li key={x.id} title={x.description}>
            <span className="t3-data">{x.name}</span>
            <span className={x.risk === "read" ? "t3-faint" : "tool-perms-ask"}>{x.risk === "read" ? t("mcp.runsAtOnce") : t("mcp.asksFirst")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const short = (h: string | undefined) => (h ? `${h.replace(/^sha512-/, "sha512-").slice(0, 22)}…` : "");

/**
 * The MCP catalogue (docs/architecture.md 6.2–6.4). T3Lab's own servers are installed by their own
 * installers; the app finds them. Package servers (uvx / npx) are installed by the app, into its
 * data folder, only on a click, after showing the exact commands, from a lock in which every
 * package has a hash. Project servers run in the project folder chosen at Connect.
 */
export function McpCatalogPanel({ onChange, view = "browse", tools = [], hide }: {
  onChange: () => void; view?: "installed" | "browse"; tools?: ToolInfo[];
  /** Entries listed elsewhere on the page (the design apps list): left out here. */
  hide?: (s: McpCatalogItem) => boolean;
}) {
  const t = useT();
  const core = useCore();
  const { projectId: currentProject } = useAppState();
  const [items, setItems] = useState<McpCatalogItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [sources, setSources] = useState<McpCatalogSources>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string>();
  const [pathFor, setPathFor] = useState<string>();
  const [path, setPath] = useState("");
  const [confirmInstall, setConfirmInstall] = useState<string>();
  const [projectFor, setProjectFor] = useState<Record<string, string>>({});
  /** Installed rows whose details are open. */
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const refresh = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setItems).catch(() => {}).finally(() => setLoaded(true));
    void core.call("mcpCatalog.sources", {}).then(setSources).catch(() => {});
    void core.call("project.list", {}).then((p) => setProjects(p.filter((x) => !!x.rootFolder))).catch(() => {});
  }, [core]);
  useEffect(refresh, [refresh]);

  const run = async (id: string, action: "connect" | "disconnect" | "install" | "uninstall", extra: { bridgePath?: string; projectId?: string } = {}) => {
    setBusy(`${action}:${id}`);
    setErrors(({ [id]: _old, ...rest }) => rest);
    try {
      const item =
        action === "connect" ? await core.call("mcpCatalog.connect", { id, ...extra })
        : action === "install" ? await core.call("mcpCatalog.install", { id })
        : action === "uninstall" ? await core.call("mcpCatalog.uninstall", { id })
        : await core.call("mcpCatalog.disconnect", { id });
      setItems((xs) => xs.map((x) => (x.id === id ? item : x)));
      if (item.state === "connected" || action === "disconnect") setPathFor(undefined);
      if (action === "install") setConfirmInstall(undefined);
      if ((item.state === "error" || (action === "install" && !item.installed)) && item.detail) setErrors((e) => ({ ...e, [id]: item.detail! }));
    } catch (e) {
      setErrors((x) => ({ ...x, [id]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(undefined);
      onChange();
    }
  };
  const copy = (id: string, text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(id);
      setTimeout(() => setCopied(undefined), 1500);
    }).catch(() => {});

  const signed = sources?.files.filter((f) => f.source === "signed") ?? [];
  const shown = items.filter((s) => isInstalledEntry(s) === (view === "installed") && !hide?.(s));
  if (view === "installed" && !shown.length) return null;
  if (!loaded) return <SkeletonRows rows={3} />;

  return (
    <>
      <ul className="conn-list t3-card catalog" data-testid={view === "installed" ? "mcp-installed" : "mcp-catalog"} aria-label={view === "installed" ? t("mcp.installedTab") : t("conn.mcpCat")}>
          {shown.map((s) => {
            const [cls, labelKey] = STATE[s.state];
            const label = t(labelKey);
            const error = errors[s.id];
            const pkg = s.runtime !== "bridge";
            // The current project (project bar) when it has a folder, else the first project with one.
            const project = projectFor[s.id] ?? s.projectId ?? projects.find((p) => p.id === currentProject)?.id ?? projects[0]?.id ?? "";
            // Entries the IT policy does not allow (mcpCatalog) cannot be installed or connected.
            const canConnect = !s.managed && (s.state === "ready" || (s.state === "error" && !s.fromMcpJson)) && (!s.projectScoped || !!project);
            const showInstall = !pkg && (s.state === "not-installed" || s.state === "unsupported");
            const isBusy = !!busy?.endsWith(`:${s.id}`);
            if (view === "installed") {
              const on = s.state === "connected";
              const isOpen = !!open[s.id] || !!error;
              const lockedWhy = s.fromMcpJson ? t("mcp.fromMcp") : s.managed ? t("policy.agentManaged") : undefined;
              return (
                <li key={s.id} className="conn-row" data-id={s.id}>
                  <span className="conn-name">
                    <span title={s.name}>{s.name}</span>
                    <span className="conn-name-sub t3-data">{s.repoUrl ? repoName(s.repoUrl) : s.publisher}</span>
                  </span>
                  <span className="conn-state">
                    <span className={`t3-status ${cls}`} title={s.detail}>{on && s.detail ? s.detail : on ? label : s.state === "error" ? label : t("mcp.off")}</span>
                    {on && <span className="t3-faint">{t("nav.nTools", { count: s.toolCount })}</span>}
                  </span>
                  <span className="conn-actions">
                    <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("mcp.switchFor", { name: s.name })} title={lockedWhy}
                      disabled={isBusy || !!lockedWhy || (!on && !canConnect)}
                      onClick={() => void (on ? run(s.id, "disconnect") : run(s.id, "connect", s.projectScoped ? { projectId: project } : {}))} />
                    <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost conn-more-btn" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [s.id]: !isOpen }))}>
                      {t("summary.details")}<i className={`codicon codicon-chevron-${isOpen ? "up" : "down"}`} aria-hidden="true" />
                    </button>
                  </span>
                  <div className="conn-sub">
                    <span className="conn-line" title={s.description}>{s.description}</span>
                  </div>
                  {isOpen && (
                    <div className="conn-more catalog-more conn-detail" data-testid={`detail-${s.id}`}>
                      {error && <p className="hint err" role="alert">{error}</p>}
                      {!error && s.state === "error" && s.detail && <p className="hint err" role="alert">{s.detail}</p>}
                      <span className="catalog-badges">
                        <span className="t3-faint">{RUNTIME[s.runtime]}</span>
                        {s.package ? <span className="t3-data t3-faint">{s.package.name}@{s.package.version}</span> : <span className="t3-faint">{s.needs}</span>}
                        <span className={`t3-chip ${s.network === "internet" ? "chip-warn" : ""}`}>{t(NETWORK[s.network])}</span>
                        {s.license && <span className="t3-chip">{s.license}</span>}
                        <span className="t3-chip">{s.trust}</span>
                        {s.source === "signed" && <span className="t3-chip">{t("mcp.signed")}</span>}
                        {s.managed && <span className="t3-chip chip-warn" title={t("policy.agentManaged")}>{t("policy.managed")}</span>}
                        {s.fromMcpJson && <span className="t3-chip">{t("mcp.fromMcp")}</span>}
                      </span>
                      {on && s.cwd && <p className="t3-faint hint">{t.rich("mcp.inDir", { dir: <span className="t3-data">{s.cwd}</span> })}</p>}
                      {s.projectScoped && !on && (
                        <label className="conn-detail-field">
                          <span className="t3-label">{t("mcp.folderFor", { name: s.name })}</span>
                          <select className="t3-select" value={project} onChange={(e) => setProjectFor((m) => ({ ...m, [s.id]: e.target.value }))}>
                            {projects.length === 0 && <option value="">{t("mcp.noProjFolder")}</option>}
                            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </label>
                      )}
                      {on ? <ToolPerms tools={tools.filter((x) => x.server === s.id)} /> : <p className="t3-faint hint">{t("mcp.noTools")}</p>}
                      {s.python && !on && <p className="t3-faint hint">Python: <span className="t3-data">{s.python}</span></p>}
                      <div className="conn-detail-actions">
                        {pkg && s.installed && (on
                          ? <span className="t3-faint hint">{t("mcp.offToRemove")}</span>
                          : <ConfirmRemove name={s.name} disabled={isBusy} {...(busy === `uninstall:${s.id}` ? { busy: t("mcp.removing") } : {})} onRemove={() => void run(s.id, "uninstall")} />)}
                        {s.repoUrl && <a className="conn-link" href={s.repoUrl} target="_blank" rel="noreferrer">{s.repoUrl.replace(/^https:\/\/(www\.)?/, "")}</a>}
                      </div>
                    </div>
                  )}
                </li>
              );
            }
            return (
              <li key={s.id} className="conn-row" data-id={s.id}>
                <span className="conn-name">
                  <span title={s.name}>{s.name}</span>
                  <span className="conn-name-sub t3-data">{s.repoUrl ? repoName(s.repoUrl) : s.id}</span>
                </span>
                <span className="conn-state">
                  <span className={`t3-status ${cls}`} title={s.detail}>{s.state === "connected" && s.detail ? s.detail : s.planned && s.state !== "connected" ? t("mcp.planned") : label}</span>
                  {s.state === "connected" && <span className="t3-faint">{t("mcp.toolCount", { n: s.toolCount, read: s.readTools })}</span>}
                </span>
                <span className="conn-actions">
                  {s.state === "connected" && !s.fromMcpJson && (
                    <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => void run(s.id, "disconnect")}>{t("mcp.disconnect")}</button>
                  )}
                  {pkg && !s.managed && s.state === "not-installed" && s.installCommands?.length ? (
                    confirmInstall === s.id ? (
                      <>
                        <button className="t3-btn t3-btn--sm t3-btn--primary" autoFocus disabled={isBusy} onClick={() => void run(s.id, "install")}>{busy === `install:${s.id}` ? t("ocr.installing") : t("mcp.installNow")}</button>
                        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={isBusy} onClick={() => setConfirmInstall(undefined)}>{t("common.cancel")}</button>
                      </>
                    ) : (
                      <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => setConfirmInstall(s.id)}>{t("mcp.installDots")}</button>
                    )
                  ) : null}
                  {pkg && s.projectScoped && s.installed && s.state !== "connected" && (
                    <select className="t3-select" value={project} onChange={(e) => setProjectFor((m) => ({ ...m, [s.id]: e.target.value }))} aria-label={t("mcp.folderFor", { name: s.name })}>
                      {projects.length === 0 && <option value="">{t("mcp.noProjFolder")}</option>}
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  )}
                  {canConnect && pathFor !== s.id && (
                    <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={isBusy} onClick={() => void run(s.id, "connect", s.projectScoped ? { projectId: project } : {})}>{busy === `connect:${s.id}` ? t("mcp.connecting") : s.state === "error" ? t("common.retry") : t("mcp.connect")}</button>
                  )}
                  {!pkg && !s.planned && s.state === "not-installed" && pathFor !== s.id && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setPathFor(s.id); setPath(s.bridgePath ?? ""); }}>{t("mcp.bridgeElse")}</button>
                  )}
                  {pkg && s.installed && s.state !== "connected" && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={isBusy} onClick={() => void run(s.id, "uninstall")}>{t("common.remove")}</button>
                  )}
                </span>
                <div className="conn-sub">
                  <span className="conn-line" title={s.description}>{s.description}</span>
                  <span className="catalog-badges">
                    <span className="t3-faint">{RUNTIME[s.runtime]}</span>
                    {s.package ? <span className="t3-data t3-faint">{s.package.name}@{s.package.version}</span> : <span className="t3-faint" title={s.needs}>{s.needs}</span>}
                    <span className={`t3-chip ${s.network === "internet" ? "chip-warn" : ""}`}>{t(NETWORK[s.network])}</span>
                    {s.license && <span className="t3-chip">{s.license}</span>}
                    <span className="t3-chip">{s.trust}</span>
                    {s.source === "signed" && <span className="t3-chip">{t("mcp.signed")}</span>}
                    {s.managed && <span className="t3-chip chip-warn" title={t("policy.agentManaged")}>{t("policy.managed")}</span>}
                    {s.fromMcpJson && <span className="t3-chip">{t("mcp.fromMcp")}</span>}
                  </span>
                  {s.state === "connected" && s.cwd && <span className="conn-line t3-faint">{t.rich("mcp.inDir", { dir: <span className="t3-data">{s.cwd}</span> })}</span>}
                </div>
                {(showInstall || confirmInstall === s.id || pathFor === s.id || error || (s.detail && s.state !== "connected" && s.state !== "unsupported")) && (
                  <div className="conn-more catalog-more">
                      {s.state !== "connected" && s.state !== "unsupported" && s.detail && confirmInstall !== s.id && !(s.planned && showInstall) && <p className={s.state === "error" ? "hint err" : "t3-muted hint"} role={s.state === "error" ? "alert" : undefined}>{s.detail}</p>}
                      {error && error !== s.detail && <p className="hint err" role="alert">{error}</p>}
                      {s.python && s.state !== "connected" && <p className="t3-faint hint">Python: <span className="t3-data">{s.python}</span></p>}
                      {confirmInstall === s.id && s.package && (
                        <div className="catalog-confirm" data-testid={`install-${s.id}`}>
                          <p className="t3-muted hint">
                            {t("nav.installSummary", { name: s.package.name, version: s.package.version, n: s.package.lockedPackages })}
                            {s.network === "internet" ? ` ${t("nav.usesInternet")}` : ""}
                          </p>
                          <details className="row-details">
                            <summary>{t("summary.details")}</summary>
                            <div className="catalog-install">
                              <span className="t3-label">{t("mcp.runsExactly")} {s.network === "internet" ? t("mcp.dlInternet") : t("mcp.dlOnce")}</span>
                              {s.installCommands!.map((c, i) => <code key={i} className="t3-data catalog-cmd">{c}</code>)}
                              <p className="t3-faint hint">
                                {s.package.name} <span className="t3-data">{s.package.version}</span>
                                {s.package.integrity ? <> · npm integrity <span className="t3-data">{short(s.package.integrity)}</span></> : null}
                                {s.package.wheelSha256 ? <> · wheel sha256 <span className="t3-data">{short(s.package.wheelSha256)}</span></> : null}
                                {" "}· lock sha256 <span className="t3-data">{short(s.package.lockSha256)}</span> {t("mcp.pinned", { n: s.package.lockedPackages })}
                              </p>
                              {s.verified && <p className="t3-faint hint">{t("mcp.checked", { what: s.verified })}</p>}
                              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => copy(s.id, s.installCommands!.join("\n"))}>{copied === s.id ? t("common.copied") : t("common.copy")}</button>
                            </div>
                          </details>
                        </div>
                      )}
                      {showInstall && (
                        <details className="row-details" data-testid={`howto-${s.id}`}>
                          <summary>{s.planned ? t("mcp.plannedWhat") : t("mcp.installWin")}</summary>
                          <div className="catalog-install">
                            {s.installCommand && (
                              <>
                                <code className="t3-data">{s.installCommand}</code>
                                <button className="t3-btn t3-btn--sm" onClick={() => copy(s.id, s.installCommand)}>{copied === s.id ? t("common.copied") : t("mcp.copyCmd")}</button>
                              </>
                            )}
                            {s.installNote && <p className="t3-faint hint">{s.installNote}</p>}
                            {s.hostPart && <p className="t3-faint hint"><span className="t3-label">{t("mcp.inHost")}</span> {s.hostPart}</p>}
                            {s.hostPart && <p className="t3-faint hint">{t("mcp.changesAsk")}</p>}
                          </div>
                        </details>
                      )}
                      {pathFor === s.id && (
                        <div className="catalog-path">
                          <FolderField kind="file" filters={[{ name: "Python", extensions: ["py"] }]} className="grow" value={path} onChange={setPath} placeholder={"C:\\path\\to\\bridge.py"} spellCheck={false} aria-label={t("mcp.bridgeFor", { name: s.name })} />
                          <button className="t3-btn t3-btn--sm" disabled={!path.trim() || isBusy} onClick={() => void run(s.id, "connect", { bridgePath: path.trim() })}>{t("mcp.connect")}</button>
                          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPathFor(undefined)}>{t("common.cancel")}</button>
                        </div>
                      )}
                  </div>
                )}
              </li>
            );
          })}
      </ul>
      {view === "browse" && sources && (
        <p className="t3-faint hint catalog-sources">
          {t("mcp.catBuiltIn")}{signed.length ? `, ${t("mcp.plusSigned", { n: signed.filter((f) => f.state === "loaded").length })}` : ""}.
          {sources.dir && <> {t.rich("mcp.readFrom", { dir: <span className="t3-data">{sources.dir}</span>, keys: sources.keys.length ? t("mcp.keys", { n: sources.keys.length }) : t("mcp.noKey") })}</>}
          {signed.filter((f) => f.state === "refused").map((f) => <span key={f.name} className="err"> {f.name}: {f.detail}</span>)}
        </p>
      )}
    </>
  );
}
