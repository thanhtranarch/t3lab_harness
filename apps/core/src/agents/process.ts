/**
 * The limited "process (JSON)" agent (docs/architecture.md 5.5 step 7): for a CLI without ACP.
 * Each message runs the configured command once in the project folder and reads one JSON result
 * (or JSON lines). No harness tools, no approval round trip, no writes through the harness: the
 * UI marks it Limited. The same guards as other external agents apply: the run's wall clock and
 * idle limit, the agent's own timeout, and Stop, which kills the process (and its children).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ulid } from "ulid";
import {
  PROCESS_LIMITED_NOTE,
  ProcessAgentConfigSchema,
  parseJsonOutput,
  parseStreamLine,
  processArgs,
  type Actor,
  type AgentCheck,
  type AgentDescriptor,
  type MessageCreatedPayload,
  type ProcessAgentConfig,
  type ProcessResult,
} from "@t3lab/protocol";
import { fmtDuration } from "../orchestrator/guards.js";
import { findProgram } from "./acp.js";
import { GOOGLE_WARNING, isGoogleConsumerAgent } from "./known.js";
import type { AgentStateStore } from "./state.js";
import type { AgentPrompt, AgentRuntime, AgentSession, TurnContext, TurnOutcome } from "./runtime.js";
import { withNetworkEnv } from "../net/proxy.js";

/** Most output read from one run. */
const MAX_OUTPUT = 5_000_000;

export interface ProcessAgentOptions {
  state?: AgentStateStore;
  /** Added to the environment (the same as for ACP agents). */
  env?: () => Record<string, string>;
  /** Added in the app (process-agents.json): the user can edit and remove it there. */
  editable?: boolean;
}

const notice = (c: ProcessAgentConfig) =>
  `This runs ${c.command} once for each message you send, in the project folder, with its own sign-in and plan: their limits and terms apply. ${PROCESS_LIMITED_NOTE}`;

/** Kills a process and the processes it started. */
export function killTree(p: ChildProcess): void {
  if (p.exitCode !== null || p.signalCode !== null || !p.pid) return;
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else process.kill(-p.pid, "SIGKILL");
  } catch {
    try {
      p.kill("SIGKILL");
    } catch {
      // already gone
    }
  }
}

export class ProcessJsonAgent implements AgentRuntime {
  constructor(
    readonly cfg: ProcessAgentConfig,
    private readonly opts: ProcessAgentOptions = {},
  ) {}

  private get google(): boolean {
    return isGoogleConsumerAgent(this.cfg);
  }

  private get enabled(): boolean {
    return this.opts.state ? this.opts.state.enabled(this.cfg.id, this.cfg.enabled && !this.google) : this.cfg.enabled;
  }

  private get noticeAccepted(): boolean {
    return !this.opts.state || this.opts.state.noticeAccepted(this.cfg.id);
  }

  get descriptor(): AgentDescriptor {
    const program = findProgram(this.cfg.command, { ...process.env, ...this.cfg.env });
    const enabled = this.enabled;
    const detail = !enabled ? "turned off" : !program ? `${this.cfg.command} was not found` : !this.noticeAccepted ? "waiting for you to read its notice" : undefined;
    return {
      id: this.cfg.id,
      name: this.cfg.name,
      kind: "process",
      ...(this.cfg.vendor ? { vendor: this.cfg.vendor } : {}),
      description: this.cfg.description ?? `Process (JSON): ${this.cfg.command}. One command per message.`,
      caps: { choosesModel: false, tools: false, images: false, reasoning: false },
      status: enabled && program && this.noticeAccepted ? "ready" : "unavailable",
      ...(detail ? { detail } : {}),
      source: "config",
      enabled,
      ...(program ? { program } : {}),
      ...(this.opts.state ? { notice: notice(this.cfg), noticeAccepted: this.noticeAccepted } : {}),
      ...(this.google ? { warning: GOOGLE_WARNING, googleLogin: true } : {}),
      limited: PROCESS_LIMITED_NOTE,
      ...(this.opts.editable ? { editable: true } : {}),
    };
  }

  setEnabled(enabled: boolean, acceptNotice = false): AgentDescriptor {
    if (!this.opts.state) throw new Error("This agent cannot be switched here");
    if (enabled && !this.noticeAccepted && !acceptNotice) throw new Error(`Read and accept ${this.cfg.name}'s notice to turn it on`);
    this.opts.state.set(this.cfg.id, enabled, enabled && acceptNotice);
    return this.descriptor;
  }

  /** Passive: finds the program; never runs it. */
  async check(): Promise<AgentCheck> {
    const program = findProgram(this.cfg.command, { ...process.env, ...this.cfg.env }, process.platform, { fresh: true });
    return program ? { program } : { error: `${this.cfg.command} was not found` };
  }

  async start(o: { cwd: string | null }): Promise<AgentSession> {
    if (!o.cwd) throw new Error(`${this.cfg.name} works in the project folder: set one in the project settings first.`);
    if (!this.enabled || !this.noticeAccepted) throw new Error(`${this.cfg.name} is turned off`);
    const cwd = o.cwd;
    // Nothing runs between messages: a session holds only the folder.
    return { prompt: (input, ctx) => this.turn(cwd, input, ctx), close: async () => {} };
  }

  private async turn(cwd: string, input: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    const me: Actor = { kind: "agent", id: this.cfg.id, label: this.cfg.name };
    const program = findProgram(this.cfg.command, { ...process.env, ...this.cfg.env }, process.platform, { fresh: true });
    if (!program) return { finishReason: "error", failed: { code: "agent_stopped", message: `${this.cfg.command} was not found`, retryable: false } };
    const shellOnly = process.platform === "win32" && /\.(cmd|bat)$/i.test(program);
    // cmd.exe would read the message as part of a command line: send it on stdin instead.
    if (shellOnly && this.cfg.promptVia === "arg") {
      return { finishReason: "error", failed: { code: "bad_request", message: `${this.cfg.command} is a .cmd script on Windows; set "Message goes to" to the program's input (stdin), so the message is never read as a command.`, retryable: false } };
    }
    if (ctx.signal.aborted) return { finishReason: "cancelled" };
    const messageId = `msg_${ulid()}`;
    const args = processArgs(this.cfg, input.text);
    const env = { ...withNetworkEnv({ ...process.env, ...this.opts.env?.() }), ...this.cfg.env };
    const p = spawn(program, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: shellOnly, detached: process.platform !== "win32" });
    let stdout = "";
    let stderr = "";
    let size = 0;
    let streamed = "";
    let final: ProcessResult | undefined;
    let pending = "";
    let stop: "timeout" | "cancel" | undefined;
    const lim = ctx.guards.limits;
    const idle = ctx.guards.idleTimer(lim.idleFirstMs, lim.idleNextMs, (ms) => ctx.guards.stop("stream_idle", `Stopped: ${this.cfg.name} printed nothing for ${fmtDuration(ms)}.`));
    const onLine = (line: string) => {
      const r = parseStreamLine(this.cfg, line);
      if (r.delta) {
        streamed += r.delta;
        ctx.emit({ type: "message.delta", from: me, payload: { messageId, text: r.delta } });
      }
      if (r.final) final = r.final;
    };
    p.stdout!.on("data", (d: Buffer) => {
      idle.kick();
      size += d.length;
      if (size > MAX_OUTPUT) return;
      const s = d.toString("utf8");
      stdout += s;
      if (this.cfg.output === "stream-json") {
        pending += s;
        const lines = pending.split(/\r?\n/);
        pending = lines.pop() ?? "";
        lines.forEach(onLine);
      }
    });
    p.stderr!.on("data", (d: Buffer) => {
      idle.kick();
      stderr = (stderr + d.toString("utf8")).slice(-4000);
    });
    p.stdin!.on("error", () => {});
    if (this.cfg.promptVia === "stdin") p.stdin!.end(input.text);
    else p.stdin!.end();

    const timer = setTimeout(() => {
      stop = "timeout";
      killTree(p);
    }, this.cfg.timeoutMs);
    const onAbort = () => {
      stop ??= "cancel";
      killTree(p);
    };
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    const exit = await new Promise<{ code: number | null; error?: string }>((resolve) => {
      p.on("error", (e) => resolve({ code: null, error: e.message }));
      p.on("close", (code) => resolve({ code }));
    });
    clearTimeout(timer);
    idle.stop();
    ctx.signal.removeEventListener("abort", onAbort);
    if (this.cfg.output === "stream-json" && pending.trim()) onLine(pending);

    const say = (text: string) => {
      if (!text) return;
      ctx.emit<MessageCreatedPayload>({ type: "message.created", from: me, causedBy: ctx.startedId, payload: { messageId, role: "assistant", text } });
    };
    const tail = stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300);
    if (ctx.signal.aborted || stop === "cancel") {
      say(streamed);
      return { finishReason: "cancelled" };
    }
    if (stop === "timeout") {
      say(streamed);
      return { finishReason: "error", failed: { code: "run_timeout", message: `Stopped: ${this.cfg.name} ran longer than ${fmtDuration(this.cfg.timeoutMs)}.`, retryable: true } };
    }
    if (exit.error) return { finishReason: "error", failed: { code: "agent_stopped", message: `${this.cfg.name} could not start (${exit.error})`, retryable: false } };
    const result = this.cfg.output === "json" ? parseJsonOutput(this.cfg, stdout) : (final ?? (streamed ? { text: streamed } : { text: "", error: "No result line in the output" }));
    if (size > MAX_OUTPUT) result.error ??= `The output was longer than ${MAX_OUTPUT} bytes and was cut`;
    say(result.text || (result.error ? "" : streamed));
    if (result.error || exit.code !== 0) {
      const msg = result.error ?? `${this.cfg.name} ended with exit code ${exit.code}`;
      const usage = /usage limit|rate limit|quota|too many requests/i.test(`${msg} ${tail}`);
      return { finishReason: "error", failed: { code: usage ? "usage_limit" : "agent_error", message: `${msg}${tail && !msg.includes(tail) ? `: ${tail}` : ""}`, retryable: usage || exit.code !== 0 } };
    }
    return { finishReason: "stop" };
  }
}

/** Process agents added in the app, in process-agents.json (agents.json stays the user's own file). */
export class ProcessAgentStore {
  private list: ProcessAgentConfig[] = [];
  loadError: string | undefined;

  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return;
    try {
      const body = JSON.parse(readFileSync(file, "utf8")) as { agents?: unknown[] };
      for (const raw of body.agents ?? []) {
        const ok = ProcessAgentConfigSchema.safeParse(raw);
        if (ok.success) this.list.push(ok.data);
      }
    } catch (err) {
      this.loadError = `process-agents.json could not be read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  all(): ProcessAgentConfig[] {
    return [...this.list];
  }

  get(id: string): ProcessAgentConfig | undefined {
    return this.list.find((a) => a.id === id);
  }

  save(cfg: ProcessAgentConfig): void {
    const i = this.list.findIndex((a) => a.id === cfg.id);
    if (i >= 0) this.list[i] = cfg;
    else this.list.push(cfg);
    this.write();
  }

  remove(id: string): boolean {
    const n = this.list.length;
    this.list = this.list.filter((a) => a.id !== id);
    if (this.list.length === n) return false;
    this.write();
    return true;
  }

  private write(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, agents: this.list }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}
