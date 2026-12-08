/**
 * Installing agents' CLIs from the UI (agents.install): one agent at a time, polling its job
 * until it ends. A failure does not stop the agents after it, unless `stopOnError` (Install all on
 * the Welcome page): then the agents after it do not start. Cancel stops the running one and the
 * rest do not start.
 */
import type { AgentDescriptor, AgentInstallJob, AgentInstallStep } from "@t3lab/protocol";
import type { CoreClient } from "./client";

/** The steps the app runs for this agent. */
export const runSteps = (a: Pick<AgentDescriptor, "installSteps">): AgentInstallStep[] => (a.installSteps ?? []).filter((s) => s.kind === "run");
/** The steps the user does themselves (sign-in, a vendor's installer). */
export const manualSteps = (a: Pick<AgentDescriptor, "installSteps">): AgentInstallStep[] => (a.installSteps ?? []).filter((s) => s.kind === "manual");
/** Install can do it here: there is at least one step the app runs. */
export const canInstall = (a: Pick<AgentDescriptor, "installSteps" | "managed">) => !a.managed && runSteps(a).length > 0;
/** The command line of a run step, as shown. */
export const stepLine = (s: AgentInstallStep) => [s.command, ...(s.args ?? [])].join(" ");

export interface InstallRun {
  /** Stops the running install; agents after it do not start. */
  cancel(): void;
  /** Every agent's last job, in order (null: it was not started). */
  done: Promise<Record<string, AgentInstallJob | null>>;
}

export function installInOrder(
  core: Pick<CoreClient, "call">,
  ids: readonly string[],
  onJob: (id: string, job: AgentInstallJob) => void,
  opts: { pollMs?: number; sleep?: (ms: number) => Promise<void>; stopOnError?: boolean } = {},
): InstallRun {
  let cancelled = false;
  let current: string | undefined;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const results: Record<string, AgentInstallJob | null> = Object.fromEntries(ids.map((id) => [id, null]));
  const done = (async () => {
    for (const id of ids) {
      if (cancelled) break;
      current = id;
      let job: AgentInstallJob;
      try {
        job = await core.call("agents.install", { id });
      } catch (e) {
        job = { id, state: "failed", step: 0, steps: 0, log: [], error: e instanceof Error ? e.message : String(e), startedAt: new Date().toISOString() };
      }
      onJob(id, job);
      while (job.state === "running") {
        await sleep(opts.pollMs ?? 500);
        const next = await core.call("agents.installStatus", { id }).catch(() => null);
        if (!next) break;
        job = next;
        onJob(id, job);
      }
      results[id] = job;
      // A step that never reports back again counts as an error too: nothing more is started.
      if (opts.stopOnError && job.state !== "done") break;
    }
    current = undefined;
    return results;
  })();
  return {
    cancel() {
      cancelled = true;
      if (current) void core.call("agents.installCancel", { id: current }).catch(() => {});
    },
    done,
  };
}
