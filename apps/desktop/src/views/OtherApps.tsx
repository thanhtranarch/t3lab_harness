import type { McpClientId, McpClientInfo } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/**
 * "Use T3Lab in other apps": one Connect button per app. The Core writes the t3lab MCP server into
 * the app's own config (and turns CLI access on); the app keeps its own sign-in and plan, and gets
 * the Harness's tools and its agents (harness_ask_agent), so the apps can hand work to each other.
 */
export function OtherApps({ onCliOn }: { onCliOn?: () => void }) {
  const t = useT();
  const core = useCore();
  const [apps, setApps] = useState<McpClientInfo[]>([]);
  const [busy, setBusy] = useState<McpClientId>();
  const [restart, setRestart] = useState<McpClientId>();
  const [error, setError] = useState<{ id: McpClientId; text: string }>();

  useEffect(() => {
    core.call("mcpClients.list", {}).then(setApps).catch(() => {});
  }, [core]);

  const act = async (a: McpClientInfo) => {
    setBusy(a.id);
    setError(undefined);
    try {
      const next = await core.call(a.connected ? "mcpClients.disconnect" : "mcpClients.connect", { id: a.id });
      setApps((list) => list.map((x) => (x.id === a.id ? next : x)));
      setRestart(next.connected ? a.id : undefined);
      if (next.connected) onCliOn?.();
    } catch (e) {
      setError({ id: a.id, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <>
      <h2 className="t3-title section">{t("apps.title")}</h2>
      <p className="t3-muted lead">{t("apps.lead")}</p>
      <ul className="apps-list t3-card">
        {apps.map((a) => (
          <li key={a.id} className="apps-row">
            <span className="apps-name">{a.name}</span>
            <span className="apps-state">
              {a.connected ? <span className="t3-status t3-status--ok">{t("apps.connected")}</span>
                : a.found ? <span className="t3-status t3-status--ring">{t("apps.notConnected")}</span>
                : <span className="t3-faint">{t("apps.notFound")}</span>}
              {restart === a.id && <span className="t3-muted"> · {t("apps.restart", { name: a.name })}</span>}
              {(error?.id === a.id || a.error) && <span className="apps-error" role="alert">{error?.id === a.id ? error.text : a.error}</span>}
            </span>
            <button className={`t3-btn t3-btn--sm${a.connected ? "" : " t3-btn--primary"}`} disabled={busy === a.id} onClick={() => void act(a)} title={a.configPath}>
              {a.connected ? t("apps.disconnect") : t("apps.connect")}
            </button>
          </li>
        ))}
      </ul>
      <p className="t3-muted lead">{t("apps.together")}</p>
    </>
  );
}
