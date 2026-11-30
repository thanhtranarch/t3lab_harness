import { useEffect, useState } from "react";
import type { AgentDescriptor } from "@t3lab/protocol";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { AgentPresetsPanel } from "./AgentPresetsPanel";
import { PipelinesPanel } from "./PipelinesPanel";
import { UserToolsPanel } from "./UserToolsPanel";

type Tab = "agents" | "tools" | "pipelines";

/** Builder (11 screen 15): the agent wizard, tools the user makes (HTTP and script) and the pipeline editor. */
export function BuilderView() {
  const core = useCore();
  const t = useT();
  const [tab, setTab] = useState<Tab>("agents");
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let mounted = true;
    void core.call("agents.list", {}).then(
      (list) => { if (mounted) setAgents(list); },
      (e: Error) => { if (mounted) setError(e.message); },
    );
    return () => { mounted = false; };
    // Agents made in the Agents tab are steps the pipeline editor can pick.
  }, [core, tab]);

  return (
    <main className="main-span t3-tile scroll-view">
      <h1 className="t3-display">{t("app.railAgents")}</h1>
      <div className="t3-tabs builder-tabs" role="tablist" aria-label={t("app.railAgents")}>
        <button role="tab" aria-selected={tab === "agents"} onClick={() => setTab("agents")}>{t("apreset.tabAgents")}</button>
        <button role="tab" aria-selected={tab === "tools"} onClick={() => setTab("tools")}>{t("utool.tabTools")}</button>
        <button role="tab" aria-selected={tab === "pipelines"} onClick={() => setTab("pipelines")}>{t("apreset.tabPipelines")}</button>
      </div>
      {tab === "agents" && <AgentPresetsPanel />}
      {tab === "tools" && <UserToolsPanel />}
      {tab === "pipelines" && (
        <>
          {error && <p className="run-error notice" role="alert">{error}</p>}
          {agents ? <PipelinesPanel agents={agents} /> : !error && <p role="status">{t("common.loading")}</p>}
        </>
      )}
    </main>
  );
}
