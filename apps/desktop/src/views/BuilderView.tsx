import { useEffect, useState } from "react";
import { useCoreData } from "../core/coreData";
import { useT } from "../i18n";
import { AgentPresetsPanel } from "./AgentPresetsPanel";
import { AgentTeamsPanel } from "./AgentTeamsPanel";
import { DisciplinesPanel } from "./DisciplinesPanel";
import { PipelinesPanel } from "./PipelinesPanel";
import { UserToolsPanel } from "./UserToolsPanel";
import { SkeletonRows } from "./ViewSkeleton";
import { ViewBody, ViewHeader, ViewShell, ViewTabs } from "./ViewShell";

type Tab = "agents" | "team" | "disciplines" | "tools" | "pipelines";

/** Builder (11 screen 15): the agent wizard, the discipline profiles, tools the user makes (HTTP and script) and the pipeline editor. */
export function BuilderView() {
  const t = useT();
  const [tab, setTab] = useState<Tab>("agents");
  // The last known list at once (read at start), asked again in the background.
  const { data: agents, error, refresh } = useCoreData("agents.list", {});
  // Agents made in the Agents tab are steps the pipeline editor can pick.
  useEffect(() => {
    if (tab === "pipelines") void refresh();
  }, [tab, refresh]);

  return (
    <ViewShell view="agents" label={t("app.railAgents")}>
      {/* The explanation of the open tab is the header's sub-line. */}
      <ViewHeader
        title={tab === "agents" ? t("apreset.tabAgents") : tab === "team" ? t("ateam.tab") : tab === "disciplines" ? t("disciplines.tab") : tab === "tools" ? t("utool.tabTools") : t("apreset.tabPipelines")}
        {...(tab === "agents" ? { lead: t("apreset.lead") } : tab === "team" ? { lead: t("ateam.lead") } : tab === "disciplines" ? { lead: t("disciplines.lead") } : tab === "tools" ? { lead: t("utool.lead") } : { lead: t("nav.pipeLead"), more: t.rich("pipe.lead", { cmd: <span className="t3-data">/pipeline</span> }) })}
      />
      <ViewTabs>
          <div className="t3-tabs" role="tablist" aria-label={t("app.railAgents")}>
            <button role="tab" aria-selected={tab === "agents"} onClick={() => setTab("agents")}>{t("apreset.tabAgents")}</button>
            <button role="tab" aria-selected={tab === "team"} onClick={() => setTab("team")}>{t("ateam.tab")}</button>
            <button role="tab" aria-selected={tab === "disciplines"} onClick={() => setTab("disciplines")}>{t("disciplines.tab")}</button>
            <button role="tab" aria-selected={tab === "tools"} onClick={() => setTab("tools")}>{t("utool.tabTools")}</button>
            <button role="tab" aria-selected={tab === "pipelines"} onClick={() => setTab("pipelines")}>{t("apreset.tabPipelines")}</button>
          </div>
      </ViewTabs>
      <ViewBody>
      {tab === "agents" && <AgentPresetsPanel />}
      {tab === "team" && <AgentTeamsPanel />}
      {tab === "disciplines" && <DisciplinesPanel />}
      {tab === "tools" && <UserToolsPanel />}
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
