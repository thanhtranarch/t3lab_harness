import type { ProviderAccount } from "@t3lab/protocol";
import { isLocalWhere } from "@t3lab/protocol";
import { whereLabel } from "../i18n/labels";
import { useEffect, useMemo, useState } from "react";
import { useCoreData } from "../core/coreData";
import { useAppState } from "../core/appState";
import { AuditLogPanel } from "./AuditLogPanel";
import { ArtifactSettings } from "./ArtifactSettings";
import { ChangeSetSettings } from "./ChangeSetSettings";
import { DevicesSettings } from "./DevicesSettings";
import { PermissionsSettings } from "./PermissionsSettings";
import { SetupEverything } from "./SetupEverything";
import { TeamSettings } from "./TeamSettings";
import { KnowledgePacksSettings } from "./KnowledgePacksSettings";
import { LearningSettingsPanel } from "./LearningParts";
import { DesktopControlSettings } from "./DesktopControlSettings";
import { RamGuardSettings } from "./RamGuardSettings";
import { AssistantSettingsSection } from "./AssistantSettings";
import { RunGuardsSettings } from "./RunGuardsSettings";
import { PricesPanel } from "./PricesPanel";
import { LicensesPanel } from "./LicensesPanel";
import { UpdatesPanel } from "./UpdatesPanel";
import { updates, type UpdatesState } from "../core/updates";
import { LanguageSettings } from "./LanguageSettings";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { DiagnosticsSettings } from "./DiagnosticsSettings";
import { PolicySummary } from "./PolicyNote";
import { NetworkSettings } from "./NetworkSettings";
import { LabsSettings } from "./LabsSettings";
import { FeaturesSettings } from "./FeaturesSettings";
import { FeatureGate } from "./FeatureGate";
import { hiddenSurfaces } from "../core/featureSurfaces";
import { useFeatures } from "../core/features";
import { useLabs } from "../core/labs";
import { usePolicy } from "../core/policy";
import { settingNames } from "./settingsIndex";
import { Details, Info, type Section, SectionedView } from "./Sections";
import { TeamsNetworkRow } from "./TeamsPanel";
import { LocalModelSettings } from "./LocalModelSettings";
import { formatDateTime, formatTime, useT, type MessageKey } from "../i18n";
import { saveToolRows, useToolRows } from "../core/chatPrefs";
import { TOOL_ROWS_MODES, type ToolRowsMode } from "../core/steps";

/**
 * Settings, one section at a time. Network lists every call that can leave this PC
 * (docs/architecture.md 9.6), to where and when. The rule: nothing leaves without a user action.
 * No telemetry.
 */
/** An empty list, the same one each time (no new array per render). */
const NONE: never[] = [];
const formatDateTimeShort = (iso: string) => formatDateTime(iso);
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const TOOL_ROWS_LABEL: Record<ToolRowsMode, MessageKey> = { all: "settings.toolRowsAll", failed: "settings.toolRowsFailed", none: "settings.toolRowsNone" };

/** Tool rows in chat: all, only failed, or none. Kept on this PC; the open chat follows at once. */
export function ToolRowsSetting() {
  const t = useT();
  const mode = useToolRows();
  return (
    <label className="t3-field tool-rows-field">
      <span className="t3-label">{t("settings.toolRows")}<Info text={t("settings.toolRowsHint")} /></span>
      <select className="t3-select" value={mode} onChange={(e) => saveToolRows(e.target.value as ToolRowsMode)}>
        {TOOL_ROWS_MODES.map((m) => <option key={m} value={m}>{t(TOOL_ROWS_LABEL[m])}</option>)}
      </select>
    </label>
  );
}

export function SettingsView() {
  const t = useT();
  const { showWelcome } = useAppState();
  // Local reads, kept between visits and read at start: the last answers show at once and are
  // asked again in the background each time the view opens.
  const info = useCoreData("core.info", {}).data;
  const accounts = useCoreData("providers.list", {}).data ?? NONE;
  const servers = useCoreData("tools.servers", {}).data ?? NONE;
  const kbNet = useCoreData("knowledge.network", {}).data;
  const aps = useCoreData("aps.status", {}).data;
  const agents = useCoreData("agents.list", {}).data;
  const remotes = useMemo(() => agents?.filter((a) => a.remote) ?? [], [agents]);
  const userTools = useCoreData("userTools.list", {}).data?.tools ?? NONE;
  const [upd, setUpd] = useState<UpdatesState>(updates().state);
  const policy = usePolicy();
  const labs = useLabs();
  const hidden = hiddenSurfaces(useFeatures().rows).settings;
  useEffect(() => updates().subscribe(setUpd), []);


  const isCloud = (a: ProviderAccount) => (a.where ? a.where === "cloud" : a.credential === "env" || a.credential === "keychain");
  const cloud = accounts.filter(isCloud);
  const local = accounts.filter((a) => !isCloud(a));
  const custom = accounts.filter((a) => a.custom);
  const mcp = servers.filter((s) => s.kind === "mcp-stdio");
  const httpTools = userTools.flatMap((x) => (x.def.kind === "http" && x.def.enabled ? [x.def] : []));

  const [shown, setShown] = useState(0);
  /** A link in one section to another (Devices, Team) opens that section. */
  const go = (id: string) => {
    location.hash = id;
    setShown((n) => n + 1);
  };
  const updateMeta = upd.phase === "available" || upd.phase === "ready" ? t("nav.updateReady") : info?.version;

  const general = () => (
    <>
      <PolicySummary state={policy} />
      <SetupEverything />
      <h2 className="t3-title section" id="language">{t("language.title")}</h2>
      <LanguageSettings />
      <h2 className="t3-title section" id="chat">{t("settings.chat")}</h2>
      <ToolRowsSetting />
      <h2 className="t3-title section" id="project-defaults">{t("projectDefaults.title")}<Info text={t("projectDefaults.lead")} /></h2>
      <ProjectDefaultsSettings />
      <h2 className="t3-title section" id="run-guards">{t("settings.runGuards")}<Info text={t("guards.lead")} /></h2>
      <RunGuardsSettings />
      <h3 className="t3-label subsection" id="ram-guard">{t("ram.title")}<Info text={t("ram.lead")} /></h3>
      <RamGuardSettings />
      <h3 className="t3-label subsection" id="prices">{t("price.title")}<Info text={t("price.lead")} /></h3>
      <PricesPanel />
      <h2 className="t3-title section" id="change-sets">{t("settings.changeSets")}<Info text={t("changeSetSettings.lead")} /></h2>
      <ChangeSetSettings />
      <h2 className="t3-title section" id="artifacts">{t("artifact.settingsTitle")}<Info text={t("artifact.scriptsLead")} /></h2>
      <ArtifactSettings />
      <div className="welcome-reopen">
        <button type="button" className="t3-btn t3-btn--sm" onClick={showWelcome}>{t("welcome.showAgain")}</button>
        <Info text={t("welcome.showAgainHint")} />
      </div>
    </>
  );

  const network = () => (
    <>
      <NetworkSettings />
      <h2 className="t3-title section" id="network-calls">{t("settings.networkCalls")}<Info text={t("settings.lead")} /></h2>
      <table className="t3-table">
        <thead>
          <tr>
            <th>{t("settings.traffic")}</th>
            <th>{t("settings.goesTo")}</th>
            <th>{t("settings.when")}</th>
            <th>{t("settings.setUpNow")}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{t("settings.prompts")}</td>
            <td className="t3-muted">{t("settings.promptsTo")}</td>
            <td className="t3-muted">{t("settings.promptsWhen")}</td>
            <td>{cloud.length ? cloud.map((a) => a.label).join(", ") : <span className="t3-faint">{t("settings.noCloud")}</span>}</td>
          </tr>
          <tr>
            <td>{t("settings.modelList")}</td>
            <td className="t3-muted">{t("settings.sameProvider")}</td>
            <td className="t3-muted">{t("settings.modelListWhen")}</td>
            <td>{local.length ? <span className="t3-muted">{t("settings.localList", { list: local.map((a) => a.label).join(", ") })}</span> : null}</td>
          </tr>
          <tr>
            <td>{t("settings.servers")}</td>
            <td className="t3-muted">{t("settings.serversTo")}</td>
            <td className="t3-muted">{t("settings.serversWhen")}</td>
            <td>
              {custom.length ? (
                <ul className="net-list">
                  {custom.map((a) => (
                    <li key={a.id}>
                      {a.label} <span className="t3-data t3-faint">{a.baseUrl}</span> <span className="t3-tag">{isLocalWhere(a.where) ? t("common.local") : t("common.cloud")}</span>{" "}
                      <span className="t3-muted">{a.where ? whereLabel(a.where) : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="t3-faint">{t("common.none")}</span>
              )}
            </td>
          </tr>
          <tr>
            <td>{t("settings.mcp")}</td>
            <td className="t3-muted">{t("settings.mcpTo")}</td>
            <td className="t3-muted">{t("settings.mcpWhen")}</td>
            <td>{mcp.length ? mcp.map((s) => s.label).join(", ") : <span className="t3-faint">{t("common.none")}</span>}</td>
          </tr>
          <tr>
            <td>{t("settings.remoteAgents")}</td>
            <td className="t3-muted">{t("settings.remoteAgentsTo")}</td>
            <td className="t3-muted">{t("settings.remoteAgentsWhen")}</td>
            <td>
              {remotes.length ? (
                <ul className="net-list">
                  {remotes.map((a) => (
                    <li key={a.id}>
                      {a.name} <span className="t3-data t3-faint">{a.remote!.host}</span> <span className="t3-tag">{isLocalWhere(a.remote!.where) ? t("common.local") : t("common.cloud")}</span>{" "}
                      <span className="t3-muted">{a.status === "ready" ? t("conn.ready") : a.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="t3-faint">{t("common.none")}</span>
              )}
            </td>
          </tr>
          <TeamsNetworkRow />
          <tr>
            <td>{t("settings.userTools")}</td>
            <td className="t3-muted">{t("settings.userToolsTo")}</td>
            <td className="t3-muted">{t("settings.userToolsWhen")}</td>
            <td>{httpTools.length ? <ul className="net-list">{httpTools.map((d) => <li key={d.id}>{d.title} <span className="t3-data t3-faint">{hostOf(d.url)}</span></li>)}</ul> : <span className="t3-faint">{t("common.none")}</span>}</td>
          </tr>
          <tr>
            <td>{t("settings.updates")}</td>
            <td className="t3-muted">{t("settings.updatesTo")}</td>
            <td className="t3-muted">{t("settings.updatesWhen")}</td>
            <td>
              {upd.info?.endpoint ? (
                <>
                  <span className="t3-data t3-faint">{hostOf(upd.info.endpoint)}</span>{" "}
                  {upd.info.settings.autoUpdate ? <span className="t3-tag">{t("settings.onceADay")}</span> : <span className="t3-tag">{t("settings.manual")}</span>}
                </>
              ) : (
                <span className="t3-faint">{t("settings.offInBuild")}</span>
              )}
            </td>
          </tr>
          <tr>
            <td>{t("settings.phones")}</td>
            <td className="t3-muted">{t("settings.phonesTo")}</td>
            <td className="t3-muted">{t("settings.phonesWhen")}</td>
            <td><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => go("devices")}>{t("settings.devices")}</button></td>
          </tr>
          <tr>
            <td>{t("settings.web")}</td>
            <td className="t3-muted">{t("settings.webTo")}</td>
            <td className="t3-muted">{t("settings.webWhen")}</td>
            <td>
              {kbNet?.pages.length ? (
                <ul className="net-list">
                  {kbNet.pages.slice(0, 20).map((p) => (
                    <li key={p.url}>
                      <span className="t3-data">{p.url}</span> <span className="t3-muted">{p.kbName}</span>{p.fetchedAt ? <span className="t3-data t3-faint"> {formatDateTimeShort(p.fetchedAt)}</span> : null}
                    </li>
                  ))}
                  {kbNet.pages.length > 20 && <li className="t3-faint">{t("common.more", { count: kbNet.pages.length - 20 })}</li>}
                </ul>
              ) : (
                <span className="t3-faint">{t("common.none")}</span>
              )}
            </td>
          </tr>
          <tr>
            <td>{t("settings.embed")}</td>
            <td className="t3-muted">{t("settings.embedTo", { host: kbNet?.localModel.host ?? "huggingface.co" })}</td>
            <td className="t3-muted">{t("settings.embedWhen")}</td>
            <td>{kbNet?.localModel.installed ? <span className="t3-muted">{t("settings.installed")}</span> : <span className="t3-faint">{t("settings.notInstalled")}</span>}</td>
          </tr>
          <tr>
            <td>{t("settings.aps")}</td>
            <td className="t3-muted">{t("settings.apsTo")}</td>
            <td className="t3-muted">{t("settings.apsWhen")}</td>
            <td>
              {aps?.calls.length ? (
                <ul className="net-list">
                  {aps.calls.slice(0, 12).map((c, i) => (
                    <li key={i}>
                      <span className="t3-data">{c.method} {c.host}{c.path.length > 48 ? `${c.path.slice(0, 48)}…` : c.path}</span> <span className="t3-muted">{c.purpose}</span>{" "}
                      <span className="t3-data t3-faint">{c.status} {formatTime(c.at)}</span>
                    </li>
                  ))}
                  {aps.calls.length > 12 && <li className="t3-faint">{t("common.more", { count: aps.calls.length - 12 })}</li>}
                </ul>
              ) : (
                <span className="t3-faint">{aps?.state === "signed-in" ? t("settings.apsNoCall") : t("settings.apsNotSignedIn")}</span>
              )}
            </td>
          </tr>
          <tr>
            <td>{t("settings.teamSync")}</td>
            <td className="t3-muted">{t("settings.teamSyncTo")}</td>
            <td className="t3-muted">{t("settings.teamSyncWhen")}</td>
            <td><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => go("team")}>{t("settings.team")}</button></td>
          </tr>
          <tr>
            <td>{t("addin.netRow")}</td>
            <td className="t3-muted">api.github.com, github.com</td>
            <td className="t3-muted">{t("addin.netWhen")}</td>
            <td><span className="t3-faint">{t("addin.netNote")}</span></td>
          </tr>
          <tr>
            <td>{t("settings.external")}</td>
            <td className="t3-muted">{t("settings.externalTo")}</td>
            <td className="t3-muted">{t("settings.externalWhen")}</td>
            <td><span className="t3-faint">{t("settings.notBuilt")}</span></td>
          </tr>
        </tbody>
      </table>
      <p className="t3-faint hint note">{t("settings.testNote")}</p>
    </>
  );

  const about = () => (
    <>
      <UpdatesPanel />
      <LicensesPanel />
      <h2 className="t3-title section" id="diagnostics">{t("diagnostics.title")}</h2>
      <DiagnosticsSettings />
      <h2 className="t3-title section">{t("settings.data")}</h2>
      <Details summary={t("nav.showPaths")}>
      <table className="t3-table">
        <tbody>
          <tr>
            <td>{t("settings.dataFolder")}</td>
            <td className="t3-data">{info?.dataDir ?? "…"}</td>
          </tr>
          <tr>
            <td>{t("settings.mcpConfig")}</td>
            <td className="t3-data">{info?.mcpConfigPath ?? "…"}</td>
          </tr>
          <tr>
            <td>{t("settings.modelServers")}</td>
            <td className="t3-data">{info ? (info.accountsPath ?? t("settings.inMemory")) : "…"}</td>
          </tr>
          <tr>
            <td>{t("settings.cliAccess")}</td>
            <td>{info?.cli.enabled ? <span className="t3-status t3-status--ok">{t("common.on")}</span> : <span className="t3-status t3-status--ring">{t("common.off")}</span>}</td>
          </tr>
          <tr>
            <td>{t("settings.coreVersion")}</td>
            <td className="t3-data">{info?.version ?? "…"}</td>
          </tr>
        </tbody>
      </table>
      </Details>
    </>
  );

  const sections: Section[] = [
    { id: "general", label: t("settings.general"), render: general },
    { id: "features", label: t("features.section"), render: () => <FeaturesSettings go={go} /> },
    { id: "permissions", label: t("settings.permissions"), render: () => <PermissionsSettings /> },
    { id: "desktop-control", label: t("desk.section"), render: () => <DesktopControlSettings /> },
    { id: "learning", label: t("learn.section"), render: () => <LearningSettingsPanel /> },
    { id: "local-model", label: t("lm.section"), info: <Info text={t("lm.lead")} />, render: () => <LocalModelSettings /> },
    { id: "network", label: t("settings.network"), render: network },
    { id: "devices", label: t("settings.devices"), info: <Info text={t("dev.lead")} />, render: () => <DevicesSettings /> },
    { id: "assistant", label: t("asst.section"), info: <Info text={t("asst.lead")} />, render: () => <AssistantSettingsSection /> },
    { id: "team", label: t("settings.team"), info: <Info text={t("team.lead")} />, render: () => <TeamSettings /> },
    { id: "packs", label: t("settings.packs"), info: <Info text={t("kpacks.lead")} />, render: () => <KnowledgePacksSettings /> },
    { id: "audit", label: t("audit.section"), info: <Info text={t("audit.lead")} />, render: () => <AuditLogPanel /> },
    { id: "labs", label: t("labs.section"), info: <Info text={t("labs.lead")} />, meta: labs ? t("common.on") : t("common.off"), render: () => <LabsSettings /> },
    { id: "about", label: t("settings.about"), meta: updateMeta, ...(upd.phase === "available" || upd.phase === "ready" ? { status: "warn" as const } : {}), render: about },
  ];

  return (
    <SectionedView
      key={shown}
      id="settings"
      title={t("settings.title")}
      sections={sections.map((s) => {
        const off = hidden.get(s.id);
        // Turned off in Settings → Features: not listed, and a link to it shows why.
        return off ? { ...s, hidden: true, render: () => <FeatureGate row={off} onOpen={() => go("features")}>{null}</FeatureGate> } : { ...s, names: settingNames(s.id) };
      })}
      aliases={{ updates: "about", diagnostics: "about", language: "general", "run-guards": "general", prices: "general", "change-sets": "general", artifacts: "general", "network-calls": "network" }}
    />
  );
}
