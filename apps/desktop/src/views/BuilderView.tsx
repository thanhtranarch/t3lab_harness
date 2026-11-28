import { useEffect, useState } from "react";
import type { AgentDescriptor } from "@t3lab/protocol";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { PipelinesPanel } from "./PipelinesPanel";

export function BuilderView() {
  const core = useCore();
  const t = useT();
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
      {error && <p className="run-error notice" role="alert">{error}</p>}
      {agents ? <PipelinesPanel agents={agents} /> : !error && <p role="status">{t("common.loading")}</p>}
    </main>
  );
}
