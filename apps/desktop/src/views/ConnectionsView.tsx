import { ProvidersPanel } from "./ProvidersPanel";
import { useOtherApps } from "./OtherApps";
import type { AgentDescriptor, HostAddinStatus, McpClientInfo, ProviderAccount, Results, ToolInfo, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import { Details, Lead, SectionedView, TabPanel, anchorId, type Section, type SectionAt } from "./Sections";
import { AGENT_CLI_GUIDE } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { AgentsPanel } from "./AgentsPanel";
import { PublishAgentsPanel } from "./PublishAgentsPanel";
import { useLabs } from "../core/labs";
import { WEB_TABS, WEB_TAB_LABEL, WebChatsPanel, type WebTab } from "./WebChatsPanel";
import { UNAVAILABLE, WEB_ROW, agentsStatus, aiServicesStatus, appsStatus, connectedHosts, designAppsStatus, designMcpStatus, mcpStatus, providersStatus, statusText, teamsStatus, type RowStatus } from "./connSummary";
import { AutodeskPanel } from "./AutodeskPanel";
import { ChatGptPlanPanel } from "./ChatGptPlanPanel";
import { McpServersPanel } from "./McpServersPanel";
import { isDesignApp } from "./connectorCatalog";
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

/**
 * Where a link to a part of a page lands: the page and the part of it to scroll to (`section#part`,
 * the part's id in `anchorId("connections", part)`). Old ids keep working (policy, welcome page,
 * agent picker and chat links use them). The rows, in three groups: AI: `ai` (AI services);
 * Tools: `design` (Design apps and MCP, one row with three tabs: Design apps, MCP servers and All
 * tools; the old `mcp` row opens its MCP servers tab); Sharing: `teams` and `web` (Desktop remote).
 */
export const CONNECTION_ALIASES: Record<string, string> = {
  providers: "ai#providers",
  chatgpt: "ai#chatgpt",
  agents: "ai#agents",
  publish: "ai#publish",
  apps: "ai#apps",
  otherApps: "ai#apps",
  cli: "ai#cli",
  addins: "design#addins",
  autodesk: "design#autodesk",
  mcpServices: "design",
  mcp: "design#servers",
  servers: "design#servers",
  extensions: "design#servers",
  catalog: "design#servers",
  tools: "design#tools",
  webChats: "web",
};


/** How often the section list asks the Core again while Connections is on screen. */
export const SUMMARY_EVERY_MS = 5000;

/** A new answer replaces the old one only when it differs, so a poll that finds nothing new redraws nothing. */
export const keep = <T,>(next: T) => <P,>(prev: P): T | P => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
/** A failed call: the last good answer stays; with none, the row says so instead of waiting for ever. */
export const orFailed = <P,>(prev: P): P | "failed" => prev ?? "failed";

/**
 * Everything the agents can connect to, in four rows and three groups, inside the usual view
 * (section list in the sidebar, one section in the main pane). AI: AI services (providers, agents
 * and the other apps that use T3Lab). Tools: Design apps and MCP, one row with three tabs: Design
 * apps (Revit, AutoCAD, SketchUp, Archicad, Tekla, every version each supports, one row per app,
 * plus Autodesk Docs), MCP servers (your servers and the catalogue) and All tools. Sharing: Teams
 * and Desktop remote. A T3Lab bridge is listed once, on the Design apps tab, never again under MCP
 * servers.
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
      <span id={anchorId("connections", "apps")} />
      <ProvidersPanel accounts={accounts} setAccounts={setAccounts} info={info} more={otherApps} />
      <ChatGptPlanPanel onChange={reloadAccounts} heading={<h3 className="t3-label subsection" id={anchorId("connections", "chatgpt")}>{t("cgpt.title")}</h3>} />
    </>
  );

  const autodesk = () => (
    <>
      <h3 className="t3-label subsection" id={anchorId("connections", "autodesk")}>{t("nav.apsTitle")}</h3>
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
          <h3 className="t3-label subsection" id={anchorId("connections", "publish")}>{t("publish.title")}</h3>
          <PublishAgentsPanel />
        </>
      )}
    </>
  );

  // The Agent CLI: an entry of the Other apps group in the Providers list.
  const cliPane = (
    <>
      <span id={anchorId("connections", "cli")} />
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
  const otherApps = useOtherApps({ onCliOn: () => core.call("core.info", {}).then(setInfo).catch(() => {}), cli: cliPane, cliOn: !!info?.cli.enabled });

  const mcpSection = () => (
    <>
      {info?.mcpConfigError && (
        <div className="run-error notice" role="alert"><b>{t("conn.mcpNotLoaded")}</b> {info.mcpConfigError}</div>
      )}
      <McpServersPanel tools={tools} onChange={loadTools} extensionsLocked={pol?.extensions === "off"} hide={isDesignApp}
        catalogNote={<PolicyNote state={policy} show={!!pol?.mcpCatalog && pol.mcpCatalog !== "on"}>
          {pol?.mcpCatalog === "off" ? t("policy.catalogOff") : Array.isArray(pol?.mcpCatalog) ? t("policy.catalogOnly", { list: listText(pol.mcpCatalog) }) : null}
        </PolicyNote>}
        ownNote={<PolicyNote state={policy} show={pol?.extensions === "off"}>{t("policy.extensionsOff")}</PolicyNote>} />
    </>
  );

  const toolsSection = () => (
    <>
      <span id={anchorId("connections", "ocr")} />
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
    return { id, meta: statusText(t, shown), status: shown.status, ...(st ? {} : { stale: true }) };
  };
  // The parts of the two combined pages, each with the one status rule of its own; the list row
  // combines them (problem first, else the counts side by side). A part still waiting keeps the
  // whole row on its last known status, so a row never shows half an answer.
  const stProviders = loaded.accounts ? providersStatus(accounts, info?.accountsError) : undefined;
  const stAgents = agents === "failed" ? UNAVAILABLE : agents && agentsStatus(agents, labs, info?.agentsConfigError);
  const stApps = apps_ === "failed" ? UNAVAILABLE : apps_ && appsStatus(apps_);
  const stDesign = hosts === "failed" ? UNAVAILABLE : hosts && designAppsStatus(hosts, connectedHosts(servers));
  const stMcp = loaded.tools ? mcpStatus(servers, info?.mcpConfigError) : undefined;
  const stAi = stProviders && stAgents && stApps ? aiServicesStatus(stProviders, stAgents, stApps) : undefined;
  const stTools = stDesign && stMcp ? designMcpStatus(stDesign, stMcp) : undefined;

  /**
   * AI services: model accounts, agents and the apps that use T3Lab, one page with a tab each, so
   * every part fits the screen. The parts keep their ids (`anchorId("connections", part)`): a link
   * to one opens its tab.
   */
  const aiTabs = [
    { id: "providers", label: t("conn.providersApps"), anchors: ["chatgpt", "apps", "cli"] },
    { id: "agents", label: t("conn.agents"), anchors: ["publish"] },
  ];
  const aiPage = (_go: (id: string) => void, at: SectionAt) => (
    <>
      <TabPanel id={anchorId("connections", "providers")} label={t("conn.providersApps")} on={at.tab === "providers"}>{providers()}</TabPanel>
      <TabPanel id={anchorId("connections", "agents")} label={t("conn.agents")} on={at.tab === "agents"}>{agentsSection()}</TabPanel>
    </>
  );
  /**
   * Design apps and MCP: one row, a tab each. Design apps: one row per app for every version it
   * supports (the add-in or bridge finds the version that runs); Revit and AutoCAD carry their
   * bridge for external agents in their details, SketchUp, Archicad and Tekla connect on their row,
   * Autodesk Docs (APS) follows. MCP servers: your servers and the catalogue (T3Lab's bridges left
   * out, they are on the Design apps tab). All tools: every tool of every server.
   */
  const toolsTabs = [
    { id: "addins", label: t("nav.designApps"), anchors: ["autodesk"] },
    { id: "servers", label: t("nav.mcpServers"), anchors: ["extensions", "catalog"] },
    { id: "tools", label: t("nav.allTools"), ...(loaded.tools ? { count: tools.length } : {}), anchors: ["ocr"] },
  ];
  const toolsPage = (go: (id: string) => void, at: SectionAt) => (
    <>
      <TabPanel id={anchorId("connections", "addins")} label={t("nav.designApps")} on={at.tab !== "servers" && at.tab !== "tools"}>
        <HostAddinsPanel lead={<Lead text={t("conn.designLead")} more={t("conn.hostLead")} />} onOpenMcp={() => go("mcp")} tools={tools} />
        {autodesk()}
      </TabPanel>
      <TabPanel id={anchorId("connections", "servers")} label={t("nav.mcpServers")} on={at.tab === "servers"}>{mcpSection()}</TabPanel>
      <TabPanel id={anchorId("connections", "tools")} label={t("nav.allTools")} on={at.tab === "tools"}>{toolsSection()}</TabPanel>
    </>
  );
  const sections: Section[] = [
    { label: t("nav.aiServices"), group: t("nav.groupAi"), ...row("ai", stAi), tabs: aiTabs, render: aiPage },
    { label: t("nav.designAppsMcp"), group: t("nav.groupTools"), ...row("design", stTools), tabs: toolsTabs, render: toolsPage },
    { label: t("teamsPost.nav"), group: t("nav.groupSharing"), ...row("teams", teamsSet === undefined ? undefined : teamsSet === "failed" ? UNAVAILABLE : teamsStatus(teamsSet)), render: () => <TeamsPanel /> },
    { label: t("web.title"), group: t("nav.groupSharing"), ...row("web", web === "failed" ? UNAVAILABLE : web && WEB_ROW[web]), tabs: WEB_TABS.map((x) => ({ id: x, label: t(WEB_TAB_LABEL[x]) })), render: (_go, at) => <WebChatsPanel tab={at.tab as WebTab | undefined} /> },
  ];

  // What the Core answered is the last known status of the next visit and the next start.
  const liveKey = JSON.stringify(live);
  useEffect(() => keepConnRows(JSON.parse(liveKey) as ConnRows), [liveKey]);

  return (
    <SectionedView
      id="connections"
      title={t("app.railConnections")}
      sections={sections}
      aliases={CONNECTION_ALIASES}
      onPick={refresh}
      dots
    />
  );
}
