import type { McpCatalogItem, McpCatalogSources, Project } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<McpCatalogItem["state"], [string, string]> = {
  unsupported: ["t3-status--ring", "Not for this system"],
  "not-installed": ["t3-status--ring", "Not installed"],
  ready: ["t3-status--ring", "Ready to connect"],
  connected: ["t3-status--ok", "Connected"],
  error: ["t3-status--err", "Error"],
};

const RUNTIME: Record<McpCatalogItem["runtime"], string> = { bridge: "T3Lab bridge", uvx: "Python · uv", npx: "Node · npm" };
const NETWORK: Record<McpCatalogItem["network"], string> = { none: "No network", localhost: "This PC only", internet: "Uses the internet" };

const short = (h: string | undefined) => (h ? `${h.replace(/^sha512-/, "sha512-").slice(0, 22)}…` : "");

/**
 * The MCP catalogue (docs/architecture.md 6.2–6.4). T3Lab's own servers are installed by their own
 * installers; the app finds them. Package servers (uvx / npx) are installed by the app, into its
 * data folder, only on a click, after showing the exact commands, from a lock in which every
 * package has a hash. Project servers run in the project folder chosen at Connect.
 */
export function McpCatalogPanel({ onChange }: { onChange: () => void }) {
  const core = useCore();
  const [items, setItems] = useState<McpCatalogItem[]>([]);
  const [sources, setSources] = useState<McpCatalogSources>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string>();
  const [pathFor, setPathFor] = useState<string>();
  const [path, setPath] = useState("");
  const [confirmInstall, setConfirmInstall] = useState<string>();
  const [projectFor, setProjectFor] = useState<Record<string, string>>({});

  const refresh = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setItems).catch(() => {});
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

  return (
    <>
      <table className="t3-table catalog" data-testid="mcp-catalog">
        <thead>
          <tr>
            <th>Server</th>
            <th>Runs with</th>
            <th>Status</th>
            <th className="n">Tools</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((s) => {
            const [cls, label] = STATE[s.state];
            const error = errors[s.id];
            const pkg = s.runtime !== "bridge";
            const project = projectFor[s.id] ?? s.projectId ?? projects[0]?.id ?? "";
            const canConnect = (s.state === "ready" || (s.state === "error" && !s.fromMcpJson)) && (!s.projectScoped || !!project);
            const showInstall = !pkg && (s.state === "not-installed" || s.state === "unsupported");
            const isBusy = !!busy?.endsWith(`:${s.id}`);
            return (
              <Fragment key={s.id}>
                <tr>
                  <td>
                    {s.name} <span className="t3-data t3-faint">{s.id}</span>
                    <div className="t3-faint hint">{s.description}</div>
                    <div className="catalog-badges">
                      <span className={`t3-chip ${s.network === "internet" ? "chip-warn" : ""}`}>{NETWORK[s.network]}</span>
                      {s.license && <span className="t3-chip">{s.license}</span>}
                      <span className="t3-chip">{s.trust}</span>
                      {s.source === "signed" && <span className="t3-chip">signed catalogue</span>}
                    </div>
                  </td>
                  <td className="t3-muted">
                    {RUNTIME[s.runtime]}
                    {s.package && <div className="t3-data t3-faint">{s.package.name}@{s.package.version}</div>}
                    {!pkg && <div className="t3-faint hint">{s.needs}</div>}
                  </td>
                  <td>
                    <span className={`t3-status ${cls}`}>{s.state === "connected" && s.detail ? s.detail : label}</span>
                    {s.fromMcpJson && <div className="t3-faint hint">From mcp.json</div>}
                    {s.state === "connected" && s.cwd && <div className="t3-faint hint">In <span className="t3-data">{s.cwd}</span></div>}
                  </td>
                  <td className="n">{s.state === "connected" ? `${s.toolCount} (${s.readTools} read)` : ""}</td>
                  <td className="row-actions">
                    {s.state === "connected" && !s.fromMcpJson && (
                      <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => void run(s.id, "disconnect")}>Disconnect</button>
                    )}
                    {pkg && s.state === "not-installed" && s.installCommands?.length ? (
                      <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => setConfirmInstall(confirmInstall === s.id ? undefined : s.id)}>Install…</button>
                    ) : null}
                    {pkg && s.projectScoped && s.installed && s.state !== "connected" && (
                      <select className="t3-select" value={project} onChange={(e) => setProjectFor((m) => ({ ...m, [s.id]: e.target.value }))} aria-label={`Project folder for ${s.name}`}>
                        {projects.length === 0 && <option value="">No project with a folder</option>}
                        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    )}
                    {canConnect && pathFor !== s.id && (
                      <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => void run(s.id, "connect", s.projectScoped ? { projectId: project } : {})}>{busy === `connect:${s.id}` ? "Connecting" : s.state === "error" ? "Retry" : "Connect"}</button>
                    )}
                    {!pkg && s.state === "not-installed" && pathFor !== s.id && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setPathFor(s.id); setPath(s.bridgePath ?? ""); }}>Bridge elsewhere</button>
                    )}
                    {pkg && s.installed && s.state !== "connected" && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={isBusy} onClick={() => void run(s.id, "uninstall")}>Remove</button>
                    )}
                  </td>
                </tr>
                {(showInstall || confirmInstall === s.id || pathFor === s.id || error || (s.detail && s.state !== "connected" && s.state !== "unsupported")) && (
                  <tr className="catalog-more">
                    <td colSpan={5}>
                      {s.state !== "connected" && s.state !== "unsupported" && s.detail && <p className={s.state === "error" ? "hint err" : "t3-muted hint"} role={s.state === "error" ? "alert" : undefined}>{s.detail}</p>}
                      {error && error !== s.detail && <p className="hint err" role="alert">{error}</p>}
                      {s.python && s.state !== "connected" && <p className="t3-faint hint">Python: <span className="t3-data">{s.python}</span></p>}
                      {confirmInstall === s.id && s.package && (
                        <div className="catalog-install" data-testid={`install-${s.id}`}>
                          <span className="t3-label">Install runs exactly this{s.network === "internet" ? " (downloads; the server also uses the internet)" : " (downloads once, then works offline)"}</span>
                          {s.installCommands!.map((c, i) => <code key={i} className="t3-data catalog-cmd">{c}</code>)}
                          <p className="t3-faint hint">
                            {s.package.name} <span className="t3-data">{s.package.version}</span>
                            {s.package.integrity ? <> · npm integrity <span className="t3-data">{short(s.package.integrity)}</span></> : null}
                            {s.package.wheelSha256 ? <> · wheel sha256 <span className="t3-data">{short(s.package.wheelSha256)}</span></> : null}
                            {" "}· lock sha256 <span className="t3-data">{short(s.package.lockSha256)}</span> with {s.package.lockedPackages} hash-pinned packages
                          </p>
                          {s.verified && <p className="t3-faint hint">Checked: {s.verified}</p>}
                          <div className="row-actions">
                            <button className="t3-btn t3-btn--sm" disabled={isBusy} onClick={() => void run(s.id, "install")}>{busy === `install:${s.id}` ? "Installing" : "Install now"}</button>
                            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => copy(s.id, s.installCommands!.join("\n"))}>{copied === s.id ? "Copied" : "Copy"}</button>
                            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmInstall(undefined)}>Cancel</button>
                          </div>
                        </div>
                      )}
                      {showInstall && (
                        <div className="catalog-install">
                          <span className="t3-label">Install on Windows</span>
                          <code className="t3-data">{s.installCommand}</code>
                          <button className="t3-btn t3-btn--sm" onClick={() => copy(s.id, s.installCommand)}>{copied === s.id ? "Copied" : "Copy install command"}</button>
                          {s.installNote && <p className="t3-faint hint">{s.installNote}</p>}
                        </div>
                      )}
                      {pathFor === s.id && (
                        <div className="catalog-path">
                          <input className="t3-input t3-data" value={path} onChange={(e) => setPath(e.target.value)} placeholder={"C:\\path\\to\\bridge.py"} spellCheck={false} aria-label={`Bridge file for ${s.name}`} />
                          <button className="t3-btn t3-btn--sm" disabled={!path.trim() || isBusy} onClick={() => void run(s.id, "connect", { bridgePath: path.trim() })}>Connect</button>
                          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPathFor(undefined)}>Cancel</button>
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {sources && (
        <p className="t3-faint hint catalog-sources">
          Catalogue: built in{signed.length ? `, plus ${signed.filter((f) => f.state === "loaded").length} signed file(s)` : ""}.
          {sources.dir && <> Signed catalogue files are read from <span className="t3-data">{sources.dir}</span> ({sources.keys.length ? `${sources.keys.length} trusted key(s)` : "no catalogue key in this build yet"}).</>}
          {signed.filter((f) => f.state === "refused").map((f) => <span key={f.name} className="err"> {f.name}: {f.detail}</span>)}
        </p>
      )}
    </>
  );
}
