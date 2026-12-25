import type { McpCatalogItem, Project, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useAppState } from "../core/appState";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { SkeletonRows } from "./ViewSkeleton";
import { FolderField } from "./FolderField";
import { ConfirmRemove } from "./ConfirmRemove";
import { ConnectorTools } from "./ConnectorTools";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";
import { AccessChip } from "./AccessChip";
import {
  ACCESS_LABEL, TONE_CLASS, catalogCards, connectorAccess, connectorSource, connectorStatus, isOnThisPc, isUntrusted, sourceLine,
  type ConnectorBusy, type ConnectorStatus,
} from "./connectorCatalog";

const RUNTIME: Record<Exclude<McpCatalogItem["runtime"], "url">, string> = { bridge: "T3Lab bridge", uvx: "Python (uv)", npx: "Node (npm)" };
const NETWORK: Record<McpCatalogItem["network"], MessageKey> = { none: "mcp.netNone", localhost: "mcp.netLocal", internet: "mcp.netInternet" };

/**
 * On this PC: connected, or ready to connect (a T3Lab bridge found, or a package the app
 * installed). Such cards come first in the catalogue; the rest can be installed.
 */
export const isInstalledEntry = isOnThisPc;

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

/** The key of a state line: a new key mounts a new line, which fades in on a connector that just changed. */
export const statusKey = (st: ConnectorStatus) => `${st.tone}:${st.key ?? st.text ?? ""}`;

/** The dot and the words of a connector's state (Connecting… blue, Connected green, an error red). */
export function ConnectorStatusText({ st, title }: { st: ConnectorStatus; title?: string }) {
  const t = useT();
  const text = st.text ?? (st.key ? t(st.key) : "");
  return <span className={`t3-status connector-status ${TONE_CLASS[st.tone]}`} title={title ?? text}>{text}</span>;
}

/** Reads only or reads and writes (once its tools are known), official or community, and Untrusted for a community server. */
export function ConnectorChips({ s }: { s: Pick<McpCatalogItem, "state" | "toolCount" | "readTools" | "trust"> }) {
  const t = useT();
  const access = connectorAccess(s);
  return (
    <span className="connector-meta">
      {access !== "unknown" && <span className="t3-chip t3-chip--plain">{t(ACCESS_LABEL[access])}</span>}
      <span className="t3-chip t3-chip--plain">{t(connectorSource(s) === "official" ? "connector.official" : "connector.community")}</span>
      {isUntrusted(s) && <span className="t3-chip chip-untrusted" title={t("connector.untrustedHint")}>{t("connector.untrusted")}</span>}
    </span>
  );
}

/**
 * One catalogue entry as a row of the MCP servers list: name (and its tool count once known), its
 * state, and one or two buttons. Details (or Install…) opens the connector's own page; an error
 * stays on the row, with Retry.
 */
export function ConnectorRow({ s, status, error, live, onOpen, onConnect, onRetry }: {
  s: McpCatalogItem;
  status: ConnectorStatus;
  error?: string;
  /** Acted on in this visit: its state line fades in when it changes (never on the first draw). */
  live?: boolean;
  onOpen: () => void;
  /** Connects at once (shown only when nothing needs choosing first). */
  onConnect?: () => void;
  /** Repeats the step that failed; missing when there is nothing to retry. */
  onRetry?: () => void;
}) {
  const lock = useRoleLock("addListedConnector");
  const t = useT();
  const install = s.runtime !== "bridge" && !s.managed && s.state === "not-installed" && !!s.installCommands?.length;
  return (
    <li className={`conn-row${live ? " connector-live" : ""}`} data-id={s.id}>
      <span className="conn-name">
        <span title={s.description}>{s.name}</span>
        {s.state === "connected" && s.toolCount > 0 && <span className="conn-name-sub">{t("nav.nTools", { count: s.toolCount })}</span>}
      </span>
      <span className="conn-state">
        <ConnectorStatusText key={statusKey(status)} st={status} {...(s.detail ? { title: s.detail } : {})} />
        {isUntrusted(s) && <span className="t3-chip chip-untrusted" title={t("connector.untrustedHint")}>{t("connector.untrusted")}</span>}
        <AccessChip readOnly={connectorAccess(s) === "read"} />
      </span>
      <span className="conn-actions">
        {onRetry && <button type="button" className="t3-btn t3-btn--sm connector-retry" onClick={onRetry}>{t("common.retry")}</button>}
        {onConnect && <LockText lock={lock} />}
        {onConnect && <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!!lock} onClick={onConnect}>{t("mcp.connect")}</button>}
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" data-card={s.id} onClick={onOpen}>{install ? t("mcp.installDots") : t("summary.details")}</button>
      </span>
      {error && <div className="conn-sub"><span className="conn-line conn-line--err" title={error}>{error}</span></div>}
    </li>
  );
}

type Action = "connect" | "disconnect" | "install" | "uninstall";

/**
 * The MCP catalogue (docs/architecture.md 6.2–6.4) as Connections → Apps & MCP shows it: one row
 * per entry (on this PC first), filtered in place by `query`. A row opens the connector's own
 * page in the same main pane (Back returns to the list): what it is for, whether it reads or
 * writes, where it comes from, Connect, and its tools with Always allow / Ask / Block.
 * T3Lab's own servers are installed by their own installers; the app finds them. Package servers
 * (uvx / npx) are installed by the app, into its data folder, only on a click, after showing the
 * exact commands, from a lock in which every package has a hash. Project servers run in the
 * project folder chosen at Connect.
 */
export function McpCatalogPanel({ onChange, tools = [], hide, note, onPage, query = "", list }: {
  onChange: () => void;
  tools?: ToolInfo[];
  /** Entries listed elsewhere on the page (the design apps list): left out here. */
  hide?: (s: McpCatalogItem) => boolean;
  /** The IT policy note for the catalogue, above the list. */
  note?: ReactNode;
  /** A connector's page opened (true) or closed (false): the panel around it hides its other parts meanwhile. */
  onPage?: (open: boolean) => void;
  /** Filters the rows in place. */
  query?: string;
  /** Puts the rows in a list (with other rows before them); without it, a list of their own. */
  list?: (rows: ReactNode[]) => ReactNode;
}) {
  const t = useT();
  const lock = useRoleLock("addListedConnector");
  const core = useCore();
  const { projectId: currentProject } = useAppState();
  const [items, setItems] = useState<McpCatalogItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [busy, setBusy] = useState<{ id: string; action: Action }>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** The step that failed, per entry: Retry repeats it. */
  const [failed, setFailed] = useState<Record<string, Action>>({});
  /** Entries acted on in this visit: their state line fades in when it changes. */
  const [live, setLive] = useState<Record<string, true>>({});
  const [copied, setCopied] = useState<string>();
  const [pathFor, setPathFor] = useState<string>();
  const [path, setPath] = useState("");
  const [confirmInstall, setConfirmInstall] = useState<string>();
  const [projectFor, setProjectFor] = useState<Record<string, string>>({});
  /** The connector whose page is open; undefined: the grid. */
  const [openId, setOpenId] = useState<string>();
  /** The card that gets the focus back after Back. */
  const returnTo = useRef<string | undefined>(undefined);

  const refresh = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setItems).catch(() => {}).finally(() => setLoaded(true));
    void core.call("project.list", {}).then((p) => setProjects(p.filter((x) => !!x.rootFolder))).catch(() => {});
  }, [core]);
  useEffect(refresh, [refresh]);

  const open = openId ? items.find((s) => s.id === openId && !hide?.(s)) : undefined;
  const pageOpen = !!open;
  useEffect(() => onPage?.(pageOpen), [pageOpen, onPage]);
  // Back: the focus returns to the card that opened the page.
  useEffect(() => {
    if (pageOpen || !returnTo.current) return;
    document.querySelector<HTMLElement>(`[data-card="${CSS.escape(returnTo.current)}"]`)?.focus();
    returnTo.current = undefined;
  }, [pageOpen]);

  const run = async (id: string, action: Action, extra: { bridgePath?: string; projectId?: string } = {}) => {
    setBusy({ id, action });
    setLive((l) => ({ ...l, [id]: true }));
    setErrors(({ [id]: _old, ...rest }) => rest);
    setFailed(({ [id]: _old, ...rest }) => rest);
    const fail = (message: string) => {
      setErrors((e) => ({ ...e, [id]: message }));
      setFailed((f) => ({ ...f, [id]: action }));
    };
    try {
      const item =
        action === "connect" ? await core.call("mcpCatalog.connect", { id, ...extra })
        : action === "install" ? await core.call("mcpCatalog.install", { id })
        : action === "uninstall" ? await core.call("mcpCatalog.uninstall", { id })
        : await core.call("mcpCatalog.disconnect", { id });
      setItems((xs) => xs.map((x) => (x.id === id ? item : x)));
      if (item.state === "connected" || action === "disconnect") setPathFor(undefined);
      if (action === "install") setConfirmInstall(undefined);
      if ((item.state === "error" || (action === "install" && !item.installed)) && item.detail) fail(item.detail);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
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

  // The current project (project bar) when it has a folder, else the first project with one.
  const projectOf = (s: McpCatalogItem) => projectFor[s.id] ?? s.projectId ?? projects.find((p) => p.id === currentProject)?.id ?? projects[0]?.id ?? "";
  // Entries the IT policy does not allow (mcpCatalog) cannot be installed or connected.
  const canConnect = (s: McpCatalogItem) => !s.managed && (s.state === "ready" || (s.state === "error" && !s.fromMcpJson)) && (!s.projectScoped || !!projectOf(s));
  const connect = (s: McpCatalogItem) => void run(s.id, "connect", s.projectScoped ? { projectId: projectOf(s) } : {});
  const busyFor = (id: string): ConnectorBusy | undefined => (busy?.id === id ? busy.action : undefined);
  const errorOf = (s: McpCatalogItem) => errors[s.id] ?? (s.state === "error" ? s.detail : undefined);
  /** Retry repeats the step that failed; a server that stopped by itself connects again. */
  const retryOf = (s: McpCatalogItem): (() => void) | undefined => {
    if (busy) return undefined;
    const f = failed[s.id];
    if (f === "install" || f === "uninstall" || f === "disconnect") return () => void run(s.id, f);
    if ((f === "connect" || s.state === "error") && canConnect(s)) return () => connect(s);
    return undefined;
  };
  const openPage = (s: McpCatalogItem) => {
    returnTo.current = s.id;
    setOpenId(s.id);
    // Install… on the row opens the page with the install summary already showing.
    if (s.runtime !== "bridge" && !s.managed && s.state === "not-installed" && s.installCommands?.length) setConfirmInstall(s.id);
  };
  const close = () => {
    setOpenId(undefined);
    setConfirmInstall(undefined);
    setPathFor(undefined);
  };

  if (open) return page(open);

  const cards = catalogCards(items, "all", query, hide);
  const rows = loaded ? cards.map((s) => {
    const error = errorOf(s);
    const retry = retryOf(s);
    // Connect from the row only when nothing needs choosing first (a project folder, an install).
    const quick = !busy && !error && !s.projectScoped && canConnect(s);
    return (
      <ConnectorRow key={s.id} s={s} status={connectorStatus(s, busyFor(s.id), errors[s.id])} live={!!live[s.id]} onOpen={() => openPage(s)}
        {...(error ? { error } : {})} {...(retry ? { onRetry: retry } : {})} {...(quick ? { onConnect: () => connect(s) } : {})} />
    );
  }) : [];
  return (
    <div className="connector-catalog" data-testid="mcp-catalog">
      {note}
      {list ? list(rows) : rows.length > 0 && <ul className="conn-list t3-card" aria-label={t("conn.mcpCat")}>{rows}</ul>}
      {!loaded && <SkeletonRows rows={3} />}
      {loaded && !cards.length && query.trim() && <p className="t3-muted hint connector-empty">{t("connector.noMatch", { query: query.trim() })}</p>}
    </div>
  );

  /** A connector's own page, in the main pane where the list was. */
  function page(s: McpCatalogItem) {
    const st = connectorStatus(s, busyFor(s.id), errors[s.id]);
    const error = errorOf(s);
    const retry = retryOf(s);
    const pkg = s.runtime !== "bridge" && s.runtime !== "url";
    const on = s.state === "connected";
    const isBusy = busy?.id === s.id;
    const project = projectOf(s);
    const lockedWhy = s.fromMcpJson ? t("mcp.fromMcp") : s.managed ? t("policy.agentManaged") : undefined;
    const showInstall = s.runtime === "bridge" && (s.state === "not-installed" || s.state === "unsupported");
    const access = connectorAccess(s);
    const projectPick = s.projectScoped && !on && (!pkg || !!s.installed);
    return (
      <div className={`connector-page${live[s.id] ? " connector-live" : ""}`} data-testid={`page-${s.id}`} data-id={s.id}>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost connector-back" autoFocus onClick={close}>
          <i className="codicon codicon-arrow-left" aria-hidden="true" />{t("connector.back")}
        </button>
        <div className="connector-page-head">
          <div className="connector-page-title">
            <h2 className="t3-title">{s.name}</h2>
            <ConnectorChips s={s} />
          </div>
          <span className="grow" />
          <span className="connector-page-state" role="status">
            <ConnectorStatusText key={statusKey(st)} st={st} {...(s.detail ? { title: s.detail } : {})} />
          </span>
          <span className="conn-actions">
            {!on && <LockText lock={lock} />}
            {projectPick && (
              <select className="t3-select" value={project} onChange={(e) => setProjectFor((m) => ({ ...m, [s.id]: e.target.value }))} aria-label={t("mcp.folderFor", { name: s.name })}>
                {projects.length === 0 && <option value="">{t("mcp.noProjFolder")}</option>}
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            {on && !s.fromMcpJson && <button type="button" className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => void run(s.id, "disconnect")}>{t("mcp.disconnect")}</button>}
            {pkg && !s.managed && s.state === "not-installed" && !!s.installCommands?.length && confirmInstall !== s.id && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={isBusy || !!lock} onClick={() => setConfirmInstall(s.id)}>{t("mcp.installDots")}</button>
            )}
            {/* Connect turns into the state line (Connecting…, then Connected) beside it; after an error, Retry sits with the error. */}
            {canConnect(s) && !isBusy && !error && pathFor !== s.id && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!!lock} onClick={() => connect(s)}>{t("mcp.connect")}</button>
            )}
            {s.runtime === "bridge" && !s.planned && s.state === "not-installed" && pathFor !== s.id && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setPathFor(s.id); setPath(s.bridgePath ?? ""); }}>{t("mcp.bridgeElse")}</button>
            )}
          </span>
        </div>
        {lockedWhy && !on && <p className="t3-faint hint">{lockedWhy}</p>}
        {error && (
          <div className="connector-page-err">
            <p className="hint err" role="alert">{error}</p>
            {retry && <button type="button" className="t3-btn t3-btn--sm connector-retry" onClick={retry}>{t("common.retry")}</button>}
          </div>
        )}

        {confirmInstall === s.id && s.package && (
          <div className="catalog-confirm" data-testid={`install-${s.id}`}>
            <p className="t3-muted hint">
              {t("nav.installSummary", { name: s.package.name, version: s.package.version, n: s.package.lockedPackages })}
              {s.network === "internet" ? ` ${t("nav.usesInternet")}` : ""}
            </p>
            <div className="conn-detail-actions">
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" autoFocus disabled={isBusy} onClick={() => void run(s.id, "install")}>{busy?.id === s.id && busy.action === "install" ? t("ocr.installing") : t("mcp.installNow")}</button>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={isBusy} onClick={() => setConfirmInstall(undefined)}>{t("common.cancel")}</button>
            </div>
            <details className="row-details">
              <summary>{t("summary.details")}</summary>
              <div className="catalog-install">
                <span className="t3-label">{t("mcp.runsExactly")} {s.network === "internet" ? t("mcp.dlInternet") : t("mcp.dlOnce")}</span>
                {s.installCommands!.map((c, i) => <code key={i} className="t3-data catalog-cmd">{c}</code>)}
                <p className="t3-faint hint">
                  {s.package.name} <span className="t3-data">{s.package.version}</span>
                  {s.package.integrity ? <>, npm integrity <span className="t3-data">{short(s.package.integrity)}</span></> : null}
                  {s.package.wheelSha256 ? <>, wheel sha256 <span className="t3-data">{short(s.package.wheelSha256)}</span></> : null}
                  {", "}lock sha256 <span className="t3-data">{short(s.package.lockSha256)}</span> {t("mcp.pinned", { n: s.package.lockedPackages })}
                </p>
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => copy(s.id, s.installCommands!.join("\n"))}>{copied === s.id ? t("common.copied") : t("common.copy")}</button>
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
                  <button type="button" className="t3-btn t3-btn--sm" onClick={() => copy(s.id, s.installCommand)}>{copied === s.id ? t("common.copied") : t("mcp.copyCmd")}</button>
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
            <button type="button" className="t3-btn t3-btn--sm" disabled={!path.trim() || isBusy} onClick={() => void run(s.id, "connect", { bridgePath: path.trim() })}>{t("mcp.connect")}</button>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPathFor(undefined)}>{t("common.cancel")}</button>
          </div>
        )}

        <section className="connector-facts" aria-label={t("connector.about")}>
          <h3 className="t3-label">{t("connector.about")}</h3>
          <p>{s.description}</p>
          {s.needs && <p className="t3-faint hint">{s.needs}</p>}
          <span className="catalog-badges">
            <span className="t3-faint">{s.runtime === "url" ? t("mcp.remote") : RUNTIME[s.runtime]}</span>
            {s.url && <span className="t3-data t3-faint">{s.url}</span>}
            {s.package && <span className="t3-data t3-faint">{s.package.name}@{s.package.version}</span>}
            <span className={`t3-chip ${s.network === "internet" ? "chip-warn" : ""}`}>{t(NETWORK[s.network])}</span>
            {s.license && <span className="t3-chip">{s.license}</span>}
            {s.source === "signed" && <span className="t3-chip">{t("mcp.signed")}</span>}
            {s.managed && <span className="t3-chip chip-warn" title={t("policy.agentManaged")}>{t("policy.managed")}</span>}
            {s.fromMcpJson && <span className="t3-chip">{t("mcp.fromMcp")}</span>}
          </span>
          {on && s.cwd && <p className="t3-faint hint">{t.rich("mcp.inDir", { dir: <span className="t3-data">{s.cwd}</span> })}</p>}
          {s.python && !on && <p className="t3-faint hint">Python: <span className="t3-data">{s.python}</span></p>}
        </section>

        <section className="connector-facts" aria-label={t("connector.access")}>
          <h3 className="t3-label">{t("connector.access")}</h3>
          <p>{access === "read" ? t("connector.accessRead") : access === "readwrite" ? t("connector.accessWrite", { write: s.toolCount - s.readTools, count: s.toolCount }) : t("connector.accessUnknownLong")}</p>
        </section>

        <section className="connector-facts" aria-label={t("connector.source")}>
          <h3 className="t3-label">{t("connector.source")}</h3>
          <p>{t(sourceLine(s), { publisher: s.publisher })}</p>
          {isUntrusted(s) && <p className="hint connector-untrusted">{t("connector.untrustedHint")}</p>}
          {s.verified && <p className="t3-faint hint">{t("mcp.checked", { what: s.verified })}</p>}
          {s.repoUrl && <a className="conn-link" href={s.repoUrl} target="_blank" rel="noreferrer">{s.repoUrl.replace(/^https:\/\/(www\.)?/, "")}</a>}
        </section>

        <section className="connector-facts" aria-label={t("connector.toolsTitle")}>
          <h3 className="t3-label">{t("connector.toolsTitle")}</h3>
          <ConnectorTools tools={on ? tools.filter((x) => x.server === s.id) : []} />
        </section>

        {pkg && s.installed && (
          <div className="conn-detail-actions">
            {on
              ? <span className="t3-faint hint">{t("mcp.offToRemove")}</span>
              : <ConfirmRemove name={s.name} disabled={isBusy} {...(busy?.id === s.id && busy.action === "uninstall" ? { busy: t("mcp.removing") } : {})} onRemove={() => void run(s.id, "uninstall")} />}
          </div>
        )}
      </div>
    );
  }
}
