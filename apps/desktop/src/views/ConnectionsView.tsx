import { ProvidersPanel } from "./ProvidersPanel";
import { OtherApps } from "./OtherApps";
import type { AgentDescriptor, HostAddinStatus, McpClientInfo, ProviderAccount, Results, ToolInfo, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import { Details, Lead, SectionedView, type Section } from "./Sections";
import { AGENT_CLI_GUIDE } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { AgentsPanel } from "./AgentsPanel";
import { PublishAgentsPanel } from "./PublishAgentsPanel";
import { useLabs } from "../core/labs";
import { WebChatsPanel } from "./WebChatsPanel";
import { UNAVAILABLE, WEB_ROW, agentsStatus, appsStatus, connectedHosts, designAppsStatus, mcpStatus, providersStatus, teamsStatus, toolsStatus, type RowStatus } from "./connSummary";
import { AutodeskPanel } from "./AutodeskPanel";
import { ChatGptPlanPanel } from "./ChatGptPlanPanel";
import { McpServersPanel } from "./McpServersPanel";
import { PolicyNote } from "./PolicyNote";
import { usePolicy } from "../core/policy";
import { keepConnRows, lastConnRows, type ConnRows } from "./connRowsCache";
import { OcrEngine } from "./OcrEngine";
import { HostAddinsPanel } from "./HostAddinsPanel";
import { TeamsPanel } from "./TeamsPanel";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useActiveInterval, useViewShown } from "../core/viewActive";
import type { MessageKey } from "../i18n";
import { useT, t } from "../i18n";

const SERVER_STATUS: Record<ToolServerInfo["status"], [string, MessageKey]> = {
  ready: ["t3-status--ok", "conn.ready"],
  starting: ["t3-status--run", "conn.starting"],
  error: ["t3-status--err", "conn.failedStart"],
  stopped: ["t3-status--ring", "common.stopped"],
};

/** How often the section list asks the Core again while Connections is on screen. */
export const SUMMARY_EVERY_MS = 5000;

/** A new answer replaces the old one only when it differs, so a poll that finds nothing new redraws nothing. */
export const keep = <T,>(next: T) => <P,>(prev: P): T | P => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
/** A failed call: the last good answer stays; with none, the row says so instead of waiting for ever. */
export const orFailed = <P,>(prev: P): P | "failed" => prev ?? "failed";

/**
 * Everything the agents can connect to, one section at a time: providers, design apps (the Revit
 * and AutoCAD add-ins, SketchUp and Archicad, Autodesk Docs), MCP servers (the catalogue and the
 * user's own), agents, other apps that use T3Lab, and the tools they all add up to.
 */
export function ConnectionsView() {
  const t = useT();
  const core = useCore();
  /** Settings → Labs: A2A (remote agents, Publish agents) shows only when it is on. */
  const labs = useLabs();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [servers, setServers] = useState<ToolServerInfo[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [info, setInfo] = useState<Results["core.info"]>();
  const [copied, setCopied] = useState(false);
  // undefined until the Core answers (the section list shows "…", never a wrong 0); "failed" when
  // it answered with an error and there is no earlier answer to keep.
  const [hosts, setHosts] = useState<HostAddinStatus[] | "failed">();
  const [agents, setAgents] = useState<AgentDescriptor[] | "failed">();
  const [apps_, setApps] = useState<McpClientInfo[] | "failed">();
  const [teamsSet, setTeamsSet] = useState<number | "failed">();
  const [web, setWeb] = useState<WebConnectorState | "failed">();
  const [loaded, setLoaded] = useState({ accounts: false, tools: false });
  /** The rows as they were last known, read once: they show before the Core's first answer. */
  const [known] = useState(lastConnRows);
  /** The IT policy (docs/it-deployment.md): notes in the sections it limits. */
  const policy = usePolicy();
  const pol = policy?.policy;
  const listText = (v: string[]) => (v.length ? v.join(", ") : t("policy.nothing"));
  const copyGuide = () =>
    void navigator.clipboard.writeText(AGENT_CLI_GUIDE).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});

  const loadTools = useCallback(() => {
    core.call("tools.servers", {}).then(setServers).catch(() => setServers([]));
    core.call("tools.list", {}).then(setTools).catch(() => setTools([])).finally(() => setLoaded((l) => ({ ...l, tools: true })));
  }, [core]);
  // Again when the IT policy changes while the page is open: accounts, servers and the CLI state follow it.
  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts).catch(() => setAccounts([])).finally(() => setLoaded((l) => ({ ...l, accounts: true })));
    loadTools();
    core.call("core.info", {}).then(setInfo).catch(() => {});
  }, [core, loadTools, policy]);

  // What the section list shows without opening a section. Asked again when the user moves between
  // sections, when the view shows again, and every few seconds while it is on screen: a server that
  // finishes starting, an app connected on its page or a Revit window that opens shows here without
  // leaving the page. All of these are reads of what the Core already holds (no probe, no network).
  const loadSummary = useCallback(() => {
    // Installed and pinned versions are enough here: no health calls to running windows.
    core.call("hostAddins.status", { probe: false }).then((v) => setHosts(keep(v))).catch(() => setHosts(orFailed));
    core.call("agents.list", {}).then((v) => setAgents(keep(v))).catch(() => setAgents(orFailed));
    core.call("mcpClients.list", {}).then((v) => setApps(keep(v))).catch(() => setApps(orFailed));
    core.call("notify.teams.status", {}).then((s) => setTeamsSet(s.webhooks.length)).catch(() => setTeamsSet(orFailed));
    core.call("webConnector.status", {}).then((w) => setWeb(w.state)).catch(() => setWeb(orFailed));
    core.call("tools.servers", {}).then((v) => setServers(keep(v))).catch(() => {});
    core.call("providers.list", {}).then((v) => setAccounts(keep(v))).catch(() => {});
  }, [core]);
  useEffect(loadSummary, [loadSummary, policy]);
  const refresh = useCallback(() => {
    loadSummary();
    core.call("tools.list", {}).then((v) => setTools(keep(v))).catch(() => {});
    core.call("core.info", {}).then((v) => setInfo(keep(v))).catch(() => {});
  }, [core, loadSummary]);
  useViewShown(refresh);
  // Only while Connections is on screen (and the window is): a hidden view asks the Core nothing.
  useActiveInterval(() => {
    if (!document.hidden) loadSummary();
  }, SUMMARY_EVERY_MS);

  const reloadAccounts = useCallback(() => void core.call("providers.list", {}).then(setAccounts).catch(() => {}), [core]);
  const providers = () => (
    <>
      <ProvidersPanel accounts={accounts} setAccounts={setAccounts} info={info} />
      <h2 className="t3-title section" id="chatgpt">{t("cgpt.title")}</h2>
      <ChatGptPlanPanel onChange={reloadAccounts} />
    </>
  );

  const addins = (go: (id: string) => void) => (
    <>
      <HostAddinsPanel lead={<Lead text={t("conn.designLead")} more={t("conn.hostLead")} />} onOpenMcp={() => go("mcp")} />
      <h2 className="t3-title section" id="autodesk">{t("nav.apsTitle")}</h2>
      <Lead text={t("conn.apsLead")} />
      <AutodeskPanel />
    </>
  );

  const agentsSection = () => (
    <>
      <PolicyNote state={policy} show={!!pol?.externalAgents && pol.externalAgents !== "on"}>
        {pol?.externalAgents === "off" ? t("policy.agentsOff") : Array.isArray(pol?.externalAgents) ? t("policy.agentsOnly", { list: listText(pol.externalAgents) }) : null}
      </PolicyNote>
      <AgentsPanel {...(info?.hostName ? { hostName: info.hostName } : {})} {...(info?.agentsConfigPath ? { configPath: info.agentsConfigPath } : {})} {...(info?.agentsConfigError ? { configError: info.agentsConfigError } : {})} />
      {labs && (
        <>
          <h2 className="t3-title section" id="publish">{t("publish.title")}</h2>
          <PublishAgentsPanel />
        </>
      )}
    </>
  );

  const apps = () => (
    <>
      <OtherApps accounts={accounts} onCliOn={() => core.call("core.info", {}).then(setInfo).catch(() => {})} />
      <h2 className="t3-title section">{t("conn.cli")}</h2>
      <Lead text={t("nav.cliLead")} more={t.rich("conn.cliLead", { cmd: <span className="t3-data">t3lab</span>, chat: <span className="t3-data">Agent CLI</span> })} />
      <PolicyNote state={policy} show={pol?.cliAccess === "off"}>{t("policy.cliOff")}</PolicyNote>
      <div className="cli-state">
        {info?.cli.enabled ? (
          <span className="t3-status t3-status--ok">{t.rich("conn.cliOn", { file: <span className="t3-data">{info.cli.discoveryFile}</span> })}</span>
        ) : (
          <span className="t3-status t3-status--ring">{t.rich("conn.cliOff", { env: <span className="t3-data">T3_CLI_ACCESS=1</span> })}</span>
        )}
      </div>
      <Details summary={t("conn.noteFor")}>
        <div className="guide t3-card">
          <div className="guide-head">
            <span className="t3-label">{t("conn.noteFor")}</span>
            <button className="t3-btn t3-btn--sm" onClick={copyGuide}>{copied ? t("common.copied") : t("common.copy")}</button>
          </div>
          <pre className="t3-data">{AGENT_CLI_GUIDE}</pre>
        </div>
      </Details>
    </>
  );

  const mcpSection = () => (
    <>
      {info?.mcpConfigError && (
        <div className="run-error notice" role="alert"><b>{t("conn.mcpNotLoaded")}</b> {info.mcpConfigError}</div>
      )}
      <Lead text={t("nav.mcpLead")} more={t.rich("conn.mcpLead", { install: <b>{t("common.install")}</b> })} />
      <McpServersPanel tools={tools} onChange={loadTools} extensionsLocked={pol?.extensions === "off"}
        catalogNote={<PolicyNote state={policy} show={!!pol?.mcpCatalog && pol.mcpCatalog !== "on"}>
          {pol?.mcpCatalog === "off" ? t("policy.catalogOff") : Array.isArray(pol?.mcpCatalog) ? t("policy.catalogOnly", { list: listText(pol.mcpCatalog) }) : null}
        </PolicyNote>}
        ownNote={<PolicyNote state={policy} show={pol?.extensions === "off"}>{t("policy.extensionsOff")}</PolicyNote>} />
    </>
  );

  const toolsSection = () => (
    <>
      <Lead text={t("nav.toolsLead")} more={t.rich("conn.toolsLead", { path: <span className="t3-data">{info?.mcpConfigPath || "mcp.json"}</span> })} />
      {info?.mcpConfigError && (
        <div className="run-error notice" role="alert"><b>{t("conn.mcpNotLoaded")}</b> {info.mcpConfigError}</div>
      )}
      <ul className="conn-list t3-card" aria-label={t("conn.toolServers")}>
        {servers.map((s) => (
          <li key={s.id} className="conn-row">
            <span className="conn-name">
              <span title={s.label}>{s.label}</span>
              <span className="conn-name-sub">{s.kind === "builtin" ? t("conn.builtIn") : t("conn.mcpLocal")}</span>
            </span>
            <span className="conn-state"><span className={`t3-status ${SERVER_STATUS[s.status][0]}`} title={s.detail}>{s.detail ?? t(SERVER_STATUS[s.status][1])}</span></span>
            <span className="conn-actions t3-data t3-faint">{t("nav.nTools", { count: s.toolCount })}</span>
          </li>
        ))}
      </ul>

      <h2 className="t3-title section">{t("ocr.worker")}</h2>
      <Lead text={t("conn.workerLead")} />
      <OcrEngine />
    </>
  );

  // One status rule for every row (connSummary.ts). A row the Core has not answered for yet shows
  // its last known status (kept in memory and from the last run of the app), marked as such;
  // "…" only when there is none: the first start.
  const live: ConnRows = {};
  const row = (id: string, st: RowStatus | undefined) => {
    if (st && st !== UNAVAILABLE) live[id] = st;
    const shown = st ?? known[id];
    if (!shown) return { id, meta: "…" };
    return { id, meta: t(shown.key, shown.count === undefined ? undefined : { count: shown.count }), status: shown.status, ...(st ? {} : { stale: true }) };
  };
  const models = t("nav.groupModels");
  const toolsGroup = t("nav.groupTools");
  const outside = t("nav.groupOutside");
  const sections: Section[] = [
    // What the agents run on.
    { group: models, label: t("conn.providers"), ...row("providers", loaded.accounts ? providersStatus(accounts, info?.accountsError) : undefined), render: providers },
    { group: models, label: t("conn.agents"), ...row("agents", agents === "failed" ? UNAVAILABLE : agents && agentsStatus(agents, labs, info?.agentsConfigError)), render: agentsSection },
    // What the agents can reach.
    { group: toolsGroup, label: t("nav.designApps"), ...row("addins", hosts === "failed" ? UNAVAILABLE : hosts && designAppsStatus(hosts, connectedHosts(servers))), render: addins },
    { group: toolsGroup, label: t("nav.mcpServers"), ...row("mcp", loaded.tools ? mcpStatus(servers, info?.mcpConfigError) : undefined), render: mcpSection },
    { group: toolsGroup, label: t("teamsPost.nav"), ...row("teams", teamsSet === undefined ? undefined : teamsSet === "failed" ? UNAVAILABLE : teamsStatus(teamsSet)), render: () => <TeamsPanel /> },
    { group: toolsGroup, label: t("nav.allTools"), ...row("tools", loaded.tools ? toolsStatus(tools.length) : undefined), render: toolsSection },
    // What reaches T3Lab from outside.
    { group: outside, label: t("nav.otherApps"), title: t("apps.title"), ...row("apps", apps_ === "failed" ? UNAVAILABLE : apps_ && appsStatus(apps_)), render: apps },
    { group: outside, label: t("web.title"), ...row("web", web === "failed" ? UNAVAILABLE : web && WEB_ROW[web]), render: () => <WebChatsPanel /> },
  ];

  // What the Core answered is the last known status of the next visit and the next start.
  const liveKey = JSON.stringify(live);
  useEffect(() => keepConnRows(JSON.parse(liveKey) as ConnRows), [liveKey]);

  return (
    <SectionedView
      id="connections"
      title={t("app.railConnections")}
      sections={sections}
      aliases={{ autodesk: "addins", design: "addins", publish: "agents", extensions: "mcp", catalog: "mcp", cli: "apps" }}
      onPick={refresh}
      dots
    />
  );
}
