import { useEffect, useState } from "react";
import type { AgentDescriptor } from "@t3lab/protocol";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { PipelinesPanel } from "./PipelinesPanel";
import { UserToolsPanel } from "./UserToolsPanel";

type Tab = "tools" | "pipelines";

/** Builder (11 screen 15): tools the user makes (HTTP and script) and the pipeline editor. */
export function BuilderView() {
  const core = useCore();
  const t = useT();
  const [tab, setTab] = useState<Tab>("tools");
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let mounted = true;
    void core.call("agents.list", {}).then(
      (list) => { if (mounted) setAgents(list); },
      (e: Error) => { if (mounted) setError(e.message); },
    );
    return () => { mounted = false; };
  }, [core]);

  return (
    <main className="main-span t3-tile scroll-view">
      <h1 className="t3-display">{t("app.railAgents")}</h1>
      <div className="t3-tabs builder-tabs" role="tablist" aria-label={t("app.railAgents")}>
        <button role="tab" aria-selected={tab === "tools"} onClick={() => setTab("tools")}>{t("utool.tabTools")}</button>
        <button role="tab" aria-selected={tab === "pipelines"} onClick={() => setTab("pipelines")}>{t("utool.tabPipelines")}</button>
      </div>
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
