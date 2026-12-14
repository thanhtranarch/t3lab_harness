import type { AgentDescriptor, AgentInstallJob, HealthResult } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";
import { agentGroup } from "./agentGroups";
import { isOn } from "./AgentsPanel";
import { DOT } from "./Dots";

/**
 * The one status line under a name in Connections → Providers and → Agents (Appendix H.6): a dot,
 * a short state, then DOT and a detail. `cls` is the dot's class (harness.css), `key` the
 * state's text, `detail` text from the Core (shown as it comes, never translated) and `count` a
 * model count shown as "12 models". The state is always text, never colour alone.
 */
export interface ConnStatus {
  cls: "t3-status--ok" | "t3-status--err" | "t3-status--run" | "t3-status--ring" | "t3-status--warn";
  key: MessageKey;
  detail?: string;
  count?: number;
}

/**
 * A model account. `health` is the last `provider.health` answer, "checking" while it runs and
 * undefined before the first check. `hasKey` is false only for an API-key account with no key;
 * accounts that need no key pass true.
 */
export function accountStatus(health: HealthResult | "checking" | undefined, modelCount: number | undefined, hasKey: boolean): ConnStatus {
  if (!hasKey) return { cls: "t3-status--ring", key: "conn.credNone" };
  if (health === "checking") return { cls: "t3-status--run", key: "prov.checking" };
  if (health === undefined) return { cls: "t3-status--ring", key: "conn.notChecked" };
  if (!health.ok) return { cls: "t3-status--err", key: "common.failed", detail: health.detail };
  return { cls: "t3-status--ok", key: "conn.connected", count: modelCount };
}

/** An agent, with its install job when there is one. */
export function agentStatus(agent: AgentDescriptor, job?: AgentInstallJob): ConnStatus {
  if (job?.state === "running") return { cls: "t3-status--run", key: "prov.installing", detail: `${job.step + 1}/${job.steps}` };
  // A finished install is checked again by the Core: its answer replaces the one we hold.
  const a = job?.state === "done" && job.agent ? job.agent : agent;
  if (agentGroup(a) === "missing") {
    return job?.state === "failed" ? { cls: "t3-status--err", key: "common.failed", detail: job.error } : { cls: "t3-status--ring", key: "settings.notInstalled" };
  }
  if (a.status === "ready") return { cls: "t3-status--ok", key: "conn.ready" };
  if (a.managed) return { cls: "t3-status--ring", key: "prov.itOff" };
  if (isOn(a)) return { cls: "t3-status--warn", key: "agents.unavailable", detail: a.detail };
  return { cls: "t3-status--ring", key: "mcp.off" };
}
