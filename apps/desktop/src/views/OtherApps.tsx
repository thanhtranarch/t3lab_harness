import { MCP_CLIENTS } from "@t3lab/protocol";
import type { HealthResult, McpClientId, McpClientInfo, ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Lead } from "./Sections";

/**
 * "Use T3Lab in other apps": one Connect button per app. The Core writes the t3lab MCP server into
 * the app's own config (and turns CLI access on); the app keeps its own sign-in and plan, and gets
 * the Harness's tools and its agents (harness_ask_agent), so the apps can hand work to each other.
 */
/** Connected first, then apps found on this PC, then the rest, in the catalogue's order. */
export function sortApps(list: McpClientInfo[]): McpClientInfo[] {
  const rank = (a: McpClientInfo) => (a.connected ? 0 : a.found ? 1 : 2);
  return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
}

/** Model servers on this PC or the office network (Ollama, LM Studio, llama.cpp…): they give the Harness models. */
export const localServers = (accounts: ProviderAccount[]) => accounts.filter((a) => a.kind !== "mock" && (a.kind === "ollama" || a.where === "this-pc" || a.where === "lan"));

export function OtherApps({ onCliOn, accounts = [] }: { onCliOn?: () => void; accounts?: ProviderAccount[] }) {
  const t = useT();
  const core = useCore();
  /** undefined until the Core answers: the rows show at once, each "Checking…". */
  const [apps, setApps] = useState<McpClientInfo[]>();
  const [busy, setBusy] = useState<McpClientId>();
  const [restart, setRestart] = useState<McpClientId>();
  const [error, setError] = useState<{ id: McpClientId; text: string }>();
  const [health, setHealth] = useState<Record<string, HealthResult | "checking">>({});
  const local = localServers(accounts);
  const check = async (id: string) => {
    setHealth((h) => ({ ...h, [id]: "checking" }));
    const r = await core.call("provider.health", { accountId: id }).catch((e: Error) => ({ ok: false, detail: e.message }));
    setHealth((h) => ({ ...h, [id]: r }));
  };
  // Local servers are checked once when the page opens: they cost nothing to ask.
  const localIds = local.map((a) => a.id).join(",");
  useEffect(() => {
    for (const id of localIds ? localIds.split(",") : []) void check(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localIds]);

  useEffect(() => {
    core.call("mcpClients.list", {}).then(setApps).catch(() => {});
  }, [core]);

  const act = async (a: McpClientInfo) => {
    setBusy(a.id);
    setError(undefined);
    try {
      const next = await core.call(a.connected || a.leftover ? "mcpClients.disconnect" : "mcpClients.connect", { id: a.id });
      setApps((list) => list?.map((x) => (x.id === a.id ? next : x)));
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
      <Lead text={t("apps.lead")} />
      <ul className="apps-list t3-card" aria-busy={!apps}>
        {!apps && MCP_CLIENTS.map((c) => (
          <li key={c.id} className="apps-row">
            <span className="apps-name">{c.name}</span>
            <span className="apps-state"><span className="t3-faint">{t("apps.checking")}</span></span>
            <button className="t3-btn t3-btn--sm" disabled>{t("apps.connect")}</button>
          </li>
        ))}
        {apps && sortApps(apps).map((a) => (
          <li key={a.id} className="apps-row">
            <span className="apps-name">{a.name}</span>
            <span className="apps-state">
              {a.connected ? <span className="t3-status t3-status--ok">{t("apps.connected")}</span>
                : a.found ? <span className="t3-status t3-status--ring">{t("apps.notConnected")}</span>
                : <span className="t3-faint">{a.leftover ? t("apps.leftover") : t("apps.notFound")}</span>}
              {restart === a.id && <span className="t3-muted"> · {t("apps.restart", { name: a.name })}</span>}
              {(error?.id === a.id || a.error) && <span className="apps-error" role="alert">{error?.id === a.id ? error.text : a.error}</span>}
            </span>
            {a.connected || a.leftover ? (
              <button className="t3-btn t3-btn--sm" disabled={busy === a.id} onClick={() => void act(a)} title={a.configPath}>
                {a.connected ? t("apps.disconnect") : t("apps.removeEntry")}
              </button>
            ) : (
              <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy === a.id || !a.found} onClick={() => void act(a)} title={a.found ? a.configPath : t("apps.installFirst", { name: a.name })}>
                {t("apps.connect")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <Lead text={t("apps.together")} />

      <h3 className="t3-label apps-sub">{t("apps.localTitle")}</h3>
      <Lead text={t("apps.localLead")} />
      {local.length > 0 && (
        <ul className="apps-list t3-card">
          {local.map((a) => {
            const h = health[a.id];
            return (
              <li key={a.id} className="apps-row">
                <span className="apps-name">{a.label}</span>
                <span className="apps-state">
                  {h === "checking" || !h ? <span className="t3-faint">{t("apps.checking")}</span>
                    : h.ok ? <span className="t3-status t3-status--ok">{t("apps.localReady")}</span>
                    : <span className="t3-status t3-status--ring">{a.kind === "ollama" ? t("apps.ollamaOff") : t("apps.localOff")}</span>}
                  {a.baseUrl && <span className="t3-data t3-faint"> · {a.baseUrl}</span>}
                </span>
                <button className="t3-btn t3-btn--sm" disabled={h === "checking"} onClick={() => void check(a.id)}>{t("apps.checkAgain")}</button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
