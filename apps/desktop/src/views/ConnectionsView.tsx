import { ProvidersPanel } from "./ProvidersPanel";
import { OtherApps } from "./OtherApps";
import type { AgentDescriptor, HostAddinStatus, McpClientInfo, ProviderAccount, Results, ToolInfo, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import { Details, Lead, SectionedView, type Section } from "./Sections";
import { AGENT_CLI_GUIDE } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { AgentsPanel } from "./AgentsPanel";
import { PublishAgentsPanel } from "./PublishAgentsPanel";
import { useLabs } from "../core/labs";
import { STATE as WEB_STATE, WebChatsPanel } from "./WebChatsPanel";
import { AutodeskPanel } from "./AutodeskPanel";
import { ChatGptPlanPanel } from "./ChatGptPlanPanel";
import { McpServersPanel } from "./McpServersPanel";
import { PolicyNote } from "./PolicyNote";
import { usePolicy } from "../core/policy";
import { OcrEngine } from "./OcrEngine";
import { HostAddinsPanel } from "./HostAddinsPanel";
import { TeamsPanel } from "./TeamsPanel";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useViewShown } from "../core/viewActive";
import type { MessageKey } from "../i18n";
import { useT, t } from "../i18n";

const SERVER_STATUS: Record<ToolServerInfo["status"], [string, MessageKey]> = {
  ready: ["t3-status--ok", "conn.ready"],
  starting: ["t3-status--run", "conn.starting"],
  error: ["t3-status--err", "conn.failedStart"],
  stopped: ["t3-status--ring", "common.stopped"],
};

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
  // undefined until the Core answers: the section list shows "…", never a wrong 0.
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [apps_, setApps] = useState<McpClientInfo[]>();
  const [teamsSet, setTeamsSet] = useState<number>();
  const [web, setWeb] = useState<WebConnectorState>();
  const [loaded, setLoaded] = useState({ accounts: false, tools: false });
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

  // What the section list shows without opening a section; again when the user moves between sections.
  const loadSummary = useCallback(() => {
    // Installed and pinned versions are enough here: no health calls to running windows.
    core.call("hostAddins.status", { probe: false }).then(setHosts).catch(() => {});
    core.call("agents.list", {}).then(setAgents).catch(() => {});
    core.call("mcpClients.list", {}).then(setApps).catch(() => {});
    core.call("notify.teams.status", {}).then((s) => setTeamsSet(s.webhooks.length)).catch(() => {});
    core.call("webConnector.status", {}).then((w) => setWeb(w.state)).catch(() => {});
  }, [core]);
  useEffect(loadSummary, [loadSummary, policy]);
  useViewShown(loadSummary);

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

  const installed = (hosts ?? []).filter((h) => h.installed);
  const readyAgents = agents?.filter((a) => a.source !== "builtin" && a.status === "ready" && (labs || a.kind !== "remote")).length;
  const connectedApps = apps_?.filter((a) => a.connected).length;
  const mcpServers = servers.filter((s) => s.kind !== "builtin");
  const mcpReady = mcpServers.filter((s) => s.status === "ready").length;
  const wait = "…";
  const sections: Section[] = [
    { id: "providers", label: t("conn.providers"), meta: loaded.accounts ? t("nav.nAccounts", { count: accounts.length }) : wait, render: providers },
    {
      id: "addins",
      label: t("nav.designApps"),
      meta: !hosts ? wait : hosts.length ? (installed.length ? installed.map((h) => h.app).join(", ") : t("nav.notInstalled")) : undefined,
      status: hosts?.length ? (installed.some((h) => h.updateAvailable || h.versionNote) ? "warn" : installed.length ? "ok" : "ring") : undefined,
      render: addins,
    },
    { id: "mcp", label: t("nav.mcpServers"), meta: loaded.tools ? t("nav.nConnected", { count: mcpReady }) : wait, ...(loaded.tools ? { status: mcpReady ? "ok" as const : "ring" as const } : {}), render: mcpSection },
    { id: "agents", label: t("conn.agents"), meta: readyAgents === undefined ? wait : t("nav.nReady", { count: readyAgents }), ...(readyAgents === undefined ? {} : { status: readyAgents ? "ok" as const : "ring" as const }), render: agentsSection },
    {
      id: "web",
      label: t("web.title"),
      meta: web ? t(WEB_STATE[web][1]) : wait,
      ...(web ? { status: web === "ready" ? "ok" as const : web === "unreachable" ? "err" as const : web === "needs-address" ? "warn" as const : "ring" as const } : {}),
      render: () => <WebChatsPanel />,
    },
    { id: "apps", label: t("apps.title"), meta: connectedApps === undefined ? wait : t("nav.nConnected", { count: connectedApps }), ...(connectedApps === undefined ? {} : { status: connectedApps ? "ok" as const : "ring" as const }), render: apps },
    { id: "teams", label: t("teamsPost.nav"), meta: teamsSet === undefined ? wait : t("teamsPost.nSet", { count: teamsSet }), ...(teamsSet === undefined ? {} : { status: teamsSet ? "ok" as const : "ring" as const }), render: () => <TeamsPanel /> },
    { id: "tools", label: t("run.tools"), meta: loaded.tools ? t("nav.nTools", { count: tools.length }) : wait, render: toolsSection },
  ];

  return (
    <SectionedView
      id="connections"
      title={t("app.railConnections")}
      sections={sections}
      aliases={{ autodesk: "addins", design: "addins", publish: "agents", extensions: "mcp", catalog: "mcp", cli: "apps" }}
      onPick={loadSummary}
    />
  );
}
