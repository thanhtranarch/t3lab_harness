import { MCP_CLIENTS } from "@t3lab/protocol";
import type { McpClientId, McpClientInfo } from "@t3lab/protocol";
import { useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import type { ListDetailGroup } from "./ListDetail";
import { APP_VENDOR, KIND_ICON } from "./providerVendors";
import { Lead } from "./Sections";
import { Dot } from "./Dots";

/**
 * "Use T3Lab in other apps": one Connect button per app. The Core writes the t3lab MCP server into
 * the app's own config (and turns CLI access on); the app keeps its own sign-in and plan, and gets
 * the Harness's tools and its agents (harness_ask_agent), so the apps can hand work to each other.
 *
 * The apps are a group in the Providers list (AI services): one entry per app on this PC, its
 * Connect button in the detail pane, and Agent CLI as the last entry.
 */

/** Connected first, then apps found on this PC, then the rest, in the catalogue's order. */
export function sortApps(list: McpClientInfo[]): McpClientInfo[] {
  const rank = (a: McpClientInfo) => (a.connected ? 0 : a.found ? 1 : 2);
  return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
}

/** An entry for every app on this PC, and for one that left a t3lab entry behind (it can be removed). */
export const shown = (a: McpClientInfo) => a.connected || a.found || !!a.leftover;

/** The id of an app's entry in the list; Agent CLI is `app:cli`. */
export const APP_PREFIX = "app:";
export const CLI_ENTRY = `${APP_PREFIX}cli`;

export interface OtherAppsPart {
  group: ListDetailGroup;
  /** The detail pane of an entry of the group; undefined for an id that is not one. */
  detail: (id: string | undefined) => ReactNode | undefined;
}

/** The apps group and its detail panes. `cli` is the Agent CLI pane; `cliOn` says whether CLI access is on. */
export function useOtherApps({ onCliOn, cli, cliOn }: { onCliOn?: () => void; cli?: ReactNode; cliOn?: boolean } = {}): OtherAppsPart {
  const t = useT();
  const core = useCore();
  /** undefined until the Core answers: the entries show at once, each "Checking…". */
  const [apps, setApps] = useState<McpClientInfo[]>();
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

  const state = (a: McpClientInfo) =>
    a.connected ? <span className="t3-status t3-status--ok">{t("apps.connected")}</span>
      : a.found ? <span className="t3-status t3-status--ring">{t("apps.notConnected")}</span>
      : <span className="t3-faint">{t("apps.leftover")}</span>;

  // Apps that are not on this PC have nothing to press: one line names them instead of an entry each.
  const missing = apps ? apps.filter((a) => !shown(a)) : [];
  const items = apps
    ? sortApps(apps).filter(shown).map((a) => ({ id: APP_PREFIX + a.id, title: a.name, icon: KIND_ICON[APP_VENDOR[a.id].kind], status: state(a) }))
    : MCP_CLIENTS.map((c) => ({ id: APP_PREFIX + c.id, title: c.name, icon: KIND_ICON[APP_VENDOR[c.id].kind], status: <span className="t3-faint">{t("apps.checking")}</span> }));
  if (cli) items.push({ id: CLI_ENTRY, title: t("conn.cli"), icon: "terminal", status: <span className={`t3-status t3-status--${cliOn ? "ok" : "ring"}`}>{cliOn ? t("apps.cliOn") : t("apps.cliOff")}</span> });

  const detail = (id: string | undefined): ReactNode | undefined => {
    if (!id?.startsWith(APP_PREFIX)) return undefined;
    if (id === CLI_ENTRY) return cli;
    const a = apps?.find((x) => APP_PREFIX + x.id === id);
    const name = a?.name ?? MCP_CLIENTS.find((c) => APP_PREFIX + c.id === id)?.name ?? "";
    return (
      <>
        <Lead text={t("apps.lead")} more={t("apps.together")} />
        <dl className="prov-rows">
          <div className="prov-row">
            <dt className="t3-label">{t("prov.status")}</dt>
            <dd>
              {a ? state(a) : <span className="t3-faint">{t("apps.checking")}</span>}
              {a && restart === a.id && <span className="t3-muted"><Dot />{t("apps.restart", { name })}</span>}
            </dd>
          </div>
          {a?.configPath && (
            <div className="prov-row"><dt className="t3-label">{t("apps.config")}</dt><dd className="t3-data t3-faint">{a.configPath}</dd></div>
          )}
        </dl>
        {a && (error?.id === a.id || a.error) && <p className="apps-error" role="alert">{error?.id === a.id ? error.text : a.error}</p>}
        <div className="row-actions">
          {!a ? (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled>{t("apps.connect")}</button>
          ) : a.connected || a.leftover ? (
            <button className="t3-btn t3-btn--sm" disabled={busy === a.id} onClick={() => void act(a)}>{a.connected ? t("apps.disconnect") : t("apps.removeEntry")}</button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy === a.id} onClick={() => void act(a)}>{t("apps.connect")}</button>
          )}
        </div>
        {missing.length > 0 && <p className="apps-missing t3-faint">{t("apps.notFoundList", { list: missing.map((x) => x.name).join(", ") })}</p>}
      </>
    );
  };

  return { group: { id: "apps", label: t("nav.otherApps"), items }, detail };
}
