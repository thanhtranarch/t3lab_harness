import type { McpCatalogItem } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<McpCatalogItem["state"], [string, string]> = {
  unsupported: ["t3-status--ring", "Windows only"],
  "not-installed": ["t3-status--ring", "Not installed"],
  ready: ["t3-status--ring", "Ready to connect"],
  connected: ["t3-status--ok", "Connected"],
  error: ["t3-status--err", "Error"],
};

/**
 * T3Lab's own MCP servers (Revit, AutoCAD) from the built-in catalogue. The app only looks for
 * what their installers put on the PC; it never downloads or runs an installer.
 */
export function McpCatalogPanel({ onChange }: { onChange: () => void }) {
  const core = useCore();
  const [items, setItems] = useState<McpCatalogItem[]>([]);
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string>();
  const [pathFor, setPathFor] = useState<string>();
  const [path, setPath] = useState("");

  const refresh = useCallback(() => void core.call("mcpCatalog.list", {}).then(setItems).catch(() => {}), [core]);
  useEffect(refresh, [refresh]);

  const run = async (id: string, action: "connect" | "disconnect", bridgePath?: string) => {
    setBusy(id);
    setErrors(({ [id]: _old, ...rest }) => rest);
    try {
      const item = action === "connect" ? await core.call("mcpCatalog.connect", { id, ...(bridgePath ? { bridgePath } : {}) }) : await core.call("mcpCatalog.disconnect", { id });
      setItems((xs) => xs.map((x) => (x.id === id ? item : x)));
      if (item.state === "connected" || action === "disconnect") setPathFor(undefined);
      if (item.state === "error" && item.detail) setErrors((e) => ({ ...e, [id]: item.detail! }));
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

  return (
    <table className="t3-table catalog">
      <thead>
        <tr>
          <th>Server</th>
          <th>Needs</th>
          <th>Status</th>
          <th className="n">Tools</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {items.map((s) => {
          const [cls, label] = STATE[s.state];
          const error = errors[s.id];
          const canConnect = s.state === "ready" || (s.state === "error" && !s.fromMcpJson);
          const showInstall = s.state === "not-installed" || s.state === "unsupported";
          return (
            <Fragment key={s.id}>
              <tr>
                <td>
                  {s.name} <span className="t3-data t3-faint">{s.id}</span>
                  <div className="t3-data t3-faint catalog-repo">{s.repoUrl}</div>
                </td>
                <td className="t3-muted">{s.needs}</td>
                <td>
                  <span className={`t3-status ${cls}`}>{s.state === "connected" && s.detail ? s.detail : label}</span>
                  {s.fromMcpJson && <div className="t3-faint hint">From mcp.json</div>}
                </td>
                <td className="n">{s.state === "connected" ? `${s.toolCount} (${s.readTools} read)` : ""}</td>
                <td className="row-actions">
                  {s.state === "connected" && !s.fromMcpJson && (
                    <button className="t3-btn t3-btn--sm" disabled={busy === s.id} onClick={() => void run(s.id, "disconnect")}>Disconnect</button>
                  )}
                  {canConnect && pathFor !== s.id && (
                    <button className="t3-btn t3-btn--sm" disabled={busy === s.id} onClick={() => void run(s.id, "connect")}>{busy === s.id ? "Connecting" : s.state === "error" ? "Retry" : "Connect"}</button>
                  )}
                  {s.state === "not-installed" && pathFor !== s.id && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setPathFor(s.id); setPath(s.bridgePath ?? ""); }}>Bridge elsewhere</button>
                  )}
                </td>
              </tr>
              {(showInstall || pathFor === s.id || error || (s.detail && s.state !== "connected")) && (
                <tr className="catalog-more">
                  <td colSpan={5}>
                    {s.state !== "connected" && s.state !== "unsupported" && s.detail && <p className={s.state === "error" ? "hint err" : "t3-muted hint"} role={s.state === "error" ? "alert" : undefined}>{s.detail}</p>}
                    {error && error !== s.detail && <p className="hint err" role="alert">{error}</p>}
                    {s.python && s.state !== "connected" && <p className="t3-faint hint">Python: <span className="t3-data">{s.python}</span></p>}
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
                        <button className="t3-btn t3-btn--sm" disabled={!path.trim() || busy === s.id} onClick={() => void run(s.id, "connect", path.trim())}>Connect</button>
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
  );
}
