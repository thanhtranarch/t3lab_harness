import { useEffect, useState } from "react";
import { useCoreData } from "../core/coreData";
import { useAppState } from "../core/appState";
import { useFeatureOff } from "../core/features";
import { useT } from "../i18n";
import { FeatureOff } from "./FeatureGate";
import { AgentPresetsPanel } from "./AgentPresetsPanel";
import { AgentTeamsPanel } from "./AgentTeamsPanel";
import { DisciplinesPanel } from "./DisciplinesPanel";
import { PipelinesPanel } from "./PipelinesPanel";
import { UserToolsPanel } from "./UserToolsPanel";
import { SkeletonRows } from "./ViewSkeleton";
import { SideNav } from "./Sections";
import { ViewBody, ViewHeader, ViewShell } from "./ViewShell";

type Tab = "agents" | "team" | "disciplines" | "tools" | "pipelines";
const TABS: Tab[] = ["agents", "team", "disciplines", "tools", "pipelines"];

/** Builder (11 screen 15): the agent wizard, the discipline profiles, tools the user makes (HTTP and script) and the pipeline editor. */
export function BuilderView() {
  const t = useT();
  const [tab, setTab] = useState<Tab>("agents");
  // Settings → Features: a tab whose function is off is not listed, and shows why if it is the open one.
  const { setView } = useAppState();
  const off: Partial<Record<Tab, ReturnType<typeof useFeatureOff>>> = { team: useFeatureOff("agentTeams"), tools: useFeatureOff("userTools") };
  const openFeatures = () => {
    location.hash = "features";
    setView("settings");
  };
  // The last known list at once (read at start), asked again in the background.
  const { data: agents, error, refresh } = useCoreData("agents.list", {});
  // Agents made in the Agents tab are steps the pipeline editor can pick.
  useEffect(() => {
    if (tab === "pipelines") void refresh();
  }, [tab, refresh]);

  const titles: Record<Tab, string> = { agents: t("apreset.tabAgents"), team: t("ateam.tab"), disciplines: t("disciplines.tab"), tools: t("utool.tabTools"), pipelines: t("apreset.tabPipelines") };
  const side = (
    <SideNav
      title={t("app.railAgents")} current={tab} onPick={(id) => setTab(id as Tab)}
      items={TABS.filter((id) => !off[id]).map((id) => ({ id, label: titles[id] }))}
    />
  );

  return (
    <ViewShell view="agents" label={t("app.railAgents")} side={side}>
      {/* The explanation of the open section is the header's sub-line: its first sentence, the rest behind Learn more. */}
      <ViewHeader
        title={titles[tab]}
        {...(tab === "agents" ? { lead: t("apreset.lead") } : tab === "team" ? { lead: t("ateam.lead") } : tab === "disciplines" ? { lead: t("disciplines.lead") } : tab === "tools" ? { lead: t("utool.lead") } : { lead: t("nav.pipeLead"), more: t.rich("pipe.lead", { cmd: <span className="t3-data">/pipeline</span> }) })}
      />
      <ViewBody>
      {tab === "agents" && <AgentPresetsPanel />}
      {off[tab] && <FeatureOff row={off[tab]!} onOpen={openFeatures} />}
      {tab === "team" && !off.team && <AgentTeamsPanel />}
      {tab === "disciplines" && <DisciplinesPanel />}
      {tab === "tools" && !off.tools && <UserToolsPanel />}
      {tab === "pipelines" && (
        <>
          {error && <p className="run-error notice" role="alert">{error}</p>}
          {agents ? <PipelinesPanel agents={agents} /> : !error && <SkeletonRows rows={4} />}
        </>
      )}
      </ViewBody>
    </ViewShell>
  );
}
