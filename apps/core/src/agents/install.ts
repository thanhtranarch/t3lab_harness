/**
 * Install for known agents (Connections → AI services → Agents, agents.install). Runs only the fixed
 * package-manager steps of the agent's entry in known.ts (npm / uv with fixed package names),
 * one after another, on the user's click. Nothing here is built from a request: the request
 * names an agent id, and the steps come from that agent. Sign-in steps ("manual") are never
 * run; the UI shows them for the user to run in their own terminal. After the steps the agent
 * looks for its program again, so it moves to Installed without a restart.
 */
import type { ChildProcess } from "node:child_process";
import type { AgentDescriptor, AgentInstallJob, AgentInstallStep, AgentInstallTools, AgentInstaller } from "@t3lab/protocol";
import { findProgram } from "./acp.js";
import type { OwnTools } from "./ownTools.js";
import { agentEnv, killTree, spawnAgent } from "./spawn.js";

/** What an agent offers to Install (AcpAgent.installTarget). */
export interface AgentInstallTarget {
  name: string;
  steps: readonly AgentInstallStep[];
  /** Whether `program` is on PATH now as the real thing (not a stand-in). */
  found(program: string): boolean;
  /** The descriptor after looking for the program again. */
  recheck(): AgentDescriptor;
}

export interface AgentInstallerOptions {
  /** The agent's install target, or undefined (unknown agent, no steps). */
  target(id: string): AgentInstallTarget | undefined;
  /** The environment npm / uv run with (tests point PATH at fakes). */
  env?: () => NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The app's own npm and uv, for a PC that has none (ownTools.ts). */
  own?: OwnTools;
  /** Lines kept per job. */
  logLines?: number;
  /** Longest a step may run. */
  stepTimeoutMs?: number;
}

const INSTALLERS: readonly AgentInstaller[] = ["npm", "uv"];
const HOW_TO_GET: Record<AgentInstaller, string> = {
  npm: "npm was not found. Install Node.js (it includes npm) from nodejs.org, then restart T3Lab Harness and try again.",
  uv: "uv was not found. Install uv (docs.astral.sh/uv), then restart T3Lab Harness and try again.",
};

interface Running {
  job: AgentInstallJob;
  child?: ChildProcess;
  cancelled: boolean;
  done: Promise<AgentInstallJob>;
}

export class AgentInstallService {
  private readonly jobs = new Map<string, Running>();
  private readonly max: number;

  constructor(private readonly o: AgentInstallerOptions) {
    this.max = o.logLines ?? 200;
  }

  private env(): NodeJS.ProcessEnv {
    return this.o.env ? this.o.env() : agentEnv();
  }

  private get platform(): NodeJS.Platform {
    return this.o.platform ?? process.platform;
  }

  /** Where npm and uv are now. */
  tools(): AgentInstallTools {
    const env = this.env();
    return Object.fromEntries(INSTALLERS.map((t) => [t, this.usersOwn(t, env) ?? this.o.own?.tool(t) ?? null])) as AgentInstallTools;
  }

  /** The npm or uv the user installed; the one in the app's folder does not count. */
  private usersOwn(t: AgentInstaller, env: NodeJS.ProcessEnv): string | undefined {
    const p = findProgram(t, env, this.platform, { fresh: true });
    return p && !this.o.own?.isOwn(p) ? p : undefined;
  }

  status(id: string): AgentInstallJob | null {
    const r = this.jobs.get(id);
    return r ? copy(r.job) : null;
  }

  /** Resolves when the job for `id` ends (tests, and installing several in a row). */
  async wait(id: string): Promise<AgentInstallJob | null> {
    const r = this.jobs.get(id);
    return r ? copy(await r.done) : null;
  }

  /** Starts installing; an install still running for this agent is returned as it is. */
  start(id: string): AgentInstallJob {
    const running = this.jobs.get(id);
    if (running?.job.state === "running") return copy(running.job);
    const target = this.o.target(id);
    if (!target) throw new InstallError("not_found", `No install steps for ${id}`);
    const run = target.steps.filter((s) => s.kind === "run");
    if (!run.length) throw new InstallError("bad_request", `${target.name} has no steps T3Lab Harness can run; follow its install steps yourself`);
    for (const s of run) {
      if (!s.command || !INSTALLERS.includes(s.command)) throw new InstallError("bad_request", `Unknown installer in ${target.name}'s steps`);
    }
    const job: AgentInstallJob = { id, state: "running", step: 0, steps: run.length, log: [], startedAt: new Date().toISOString() };
    const r: Running = { job, cancelled: false, done: Promise.resolve(job) };
    this.jobs.set(id, r);
    r.done = this.run(r, target, run);
    return copy(job);
  }

  /** Stops the running step; the steps after it do not run. */
  async cancel(id: string): Promise<AgentInstallJob | null> {
    const r = this.jobs.get(id);
    if (!r) return null;
    if (r.job.state === "running") {
      r.cancelled = true;
      if (r.child) await killTree(r.child);
      await r.done;
    }
    return copy(r.job);
  }

  private log(r: Running, text: string) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      r.job.log.push(line.length > 400 ? `${line.slice(0, 400)}…` : line);
    }
    if (r.job.log.length > this.max) r.job.log.splice(0, r.job.log.length - this.max);
  }

  private finish(r: Running, target: AgentInstallTarget, state: AgentInstallJob["state"], error?: string): AgentInstallJob {
    r.child = undefined;
    r.job.state = state;
    if (error) r.job.error = error;
    try {
      r.job.agent = target.recheck();
    } catch {
      // The agent was removed meanwhile; the job still ends.
    }
    r.job.endedAt = new Date().toISOString();
    return r.job;
  }

  private async run(r: Running, target: AgentInstallTarget, steps: readonly AgentInstallStep[]): Promise<AgentInstallJob> {
    const env = this.env();
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      r.job.step = i;
      if (r.cancelled) return this.finish(r, target, "cancelled");
      if (s.provides && target.found(s.provides)) {
        this.log(r, `${s.label}: ${s.provides} is installed already, skipped.`);
        continue;
      }
      const program = this.usersOwn(s.command!, env);
      const step = program ? { program, args: s.args ?? [], env: {} } : this.o.own?.step(s.command!, s.args ?? []);
      if (!step) return this.finish(r, target, "failed", HOW_TO_GET[s.command!]);
      this.log(r, `> ${s.command} ${(s.args ?? []).join(" ")}`);
      if (!program) this.log(r, `${s.command} is not on this PC: the one that comes with T3Lab Harness is used.`);
      const code = await this.exec(r, step.program, step.args, { ...env, ...step.env });
      if (r.cancelled) {
        this.log(r, "Cancelled.");
        return this.finish(r, target, "cancelled");
      }
      if (code !== 0) return this.finish(r, target, "failed", typeof code === "string" ? code : `${s.label}: ${s.command} ended with code ${code}`);
    }
    const job = this.finish(r, target, "done");
    if (job.agent && !job.agent.program) {
      job.state = "failed";
      job.error = `The steps finished, but ${target.name}'s program is still not found on PATH. Restart T3Lab Harness, or check where ${steps[0]?.command} puts its programs.`;
    }
    return job;
  }

  /** Runs one step; resolves with its exit code, or an error message when it could not start or ran too long. */
  private exec(r: Running, program: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<number | string> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        child = spawnAgent(program, args, { env, stdio: ["ignore", "pipe", "pipe"], platform: this.platform });
      } catch (e) {
        resolve(e instanceof Error ? e.message : String(e));
        return;
      }
      r.child = child;
      const onData = (b: Buffer) => this.log(r, b.toString("utf8"));
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      const limit = this.o.stepTimeoutMs ?? 15 * 60_000;
      const timer = setTimeout(() => {
        void killTree(child);
        resolve(`The step ran longer than ${Math.round(limit / 60_000)} minutes and was stopped`);
      }, limit);
      timer.unref?.();
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve(e.message);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code ?? 1);
      });
    });
  }
}

export class InstallError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

const copy = (j: AgentInstallJob): AgentInstallJob => ({ ...j, log: [...j.log] });
