/**
 * Generic ACP client (docs/architecture.md 5.5): runs any agent that speaks the Agent
 * Client Protocol over stdio, with the official SDK, and no code for any vendor.
 *
 * - initialize → session/new (cwd = the project folder) → session/prompt per message.
 * - session/update → bus events: text and thought chunks stream, tool calls become
 *   tool.call / tool.result rows, plans become plan.updated.
 * - session/request_permission and fs/write_text_file → our Permission Engine, so the
 *   same approval card appears. We never answer for the user, and we never pick
 *   "always" options: "allow for this chat" is remembered by the harness, not the agent.
 * - fs/read_text_file and fs/write_text_file only inside the project folder. No
 *   terminals (not advertised), no logins (an agent that needs one says so, and the
 *   user signs in with the agent's own program).
 * - Every end path closes open work: finished, stopped, error or process exit.
 */
import type { ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { delimiter, dirname, extname, isAbsolute, join, relative } from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { pathToFileURL } from "node:url";
import { LEAN_PROMPT_FOR_AGENTS, acpKindRisk, attachmentModelText, type Actor, type AgentCheck, type AgentDescriptor, type AgentRuntimeSettings, type AgentStatusPayload, type MessageAttachment, type MessageCreatedPayload, type PermissionDecision, type ToolCallPayload, type ToolResultPayload } from "@t3lab/protocol";
import { ulid } from "ulid";
import { fmtDuration, type IdleTimer } from "../orchestrator/guards.js";
import { insideRoot } from "../tools/files.js";
import type { AcpAgentConfig } from "./config.js";
import { GOOGLE_WARNING, isGoogleConsumerAgent, type AgentMeta } from "./known.js";
import type { AgentInstallTarget } from "./install.js";
import type { AgentStateStore } from "./state.js";
import type { AgentAccess, AgentPrompt, AgentRuntime, AgentSession, AgentStartOptions, TurnContext, TurnOutcome } from "./runtime.js";
import { GROUNDED_PROMPT_FOR_AGENTS } from "./grounded.js";
import { agentEnv, killTree, spawnAgent } from "./spawn.js";

/* Risk classes of ACP tool kinds (9.3): acpKindRisk in the protocol package. */
/** ACP error code for "authentication required". */
const AUTH_REQUIRED = -32000;
const MAX_READ = 2_000_000;
/** Titles of the agent's own reports of Hub calls that wait (delegate, ask the user). */
const HUB_WAITS = /agent_delegate|ask_user/;
/** How often a turn says "still working" while an action is open or the agent is quiet. */
const STATUS_EVERY_MS = 5_000;
/** How long initialize and session/new may take before the start fails (an agent that hangs there never ends otherwise). */
export const ACP_START_TIMEOUT_MS = 60_000;
/** After session/cancel, how long the agent has to end its turn before it is taken as stuck and ended. */
export const ACP_CANCEL_GRACE_MS = 10_000;
/** After its input is closed, how long an agent has to exit by itself before its process tree is killed. */
const CLOSE_GRACE_MS = 1_500;

/**
 * How long a listing of a PATH folder is used before it is read again. agents.list asks for every
 * agent's program (each known agent, several times when a view opens), and stat-ing every PATH
 * folder for every PATHEXT extension took about 60 ms per missing program on Windows: 0.7 s and
 * more per list, with the Core's event loop blocked. Each folder is now listed once; an older
 * listing is still answered from while it is read again in the background, so a program installed
 * meanwhile shows on the next look. A check or a start lists the folders again at once.
 */
export const PATH_DIR_TTL_MS = 5_000;
/** Names (lower case on Windows); null when the folder does not exist; undefined when it could not be listed. */
type Listing = Set<string> | null | undefined;
const pathDirs = new Map<string, { at: number; names: Listing; refreshing?: Promise<void> }>();

const listing = (names: string[], win: boolean): Listing => new Set(names.map((n) => (win ? n.toLowerCase() : n)));
const failedListing = (err: unknown): Listing => {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR" ? null : undefined;
};

function pathDirNames(dir: string, win: boolean, fresh: boolean): Listing {
  const key = `${win ? "w" : "p"}:${dir}`;
  const hit = pathDirs.get(key);
  if (!fresh && hit) {
    if (Date.now() - hit.at >= PATH_DIR_TTL_MS && !hit.refreshing) {
      hit.refreshing = readdir(dir).then((n) => listing(n, win), failedListing).then((names) => {
        pathDirs.set(key, { at: Date.now(), names });
      });
    }
    return hit.names;
  }
  let names: Listing;
  try {
    names = listing(readdirSync(dir), win);
  } catch (err) {
    names = failedListing(err);
  }
  if (pathDirs.size > 500) pathDirs.clear();
  pathDirs.set(key, { at: Date.now(), names });
  return names;
}

/** Resolves when the PATH listings being read again in the background are in (tests). */
export async function pathListingsSettled(): Promise<void> {
  await Promise.all([...pathDirs.values()].map((h) => h.refreshing));
}

/**
 * Finds a program the way a shell would, without running it (passive health check): an absolute
 * path, or the first match in PATH. PATH folders are listed once and read again in the background
 * (PATH_DIR_TTL_MS); `fresh` lists them again at once.
 */
export function findProgram(command: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform, opts: { fresh?: boolean } = {}): string | undefined {
  const isFile = (p: string) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  // Windows runs only files with a PATHEXT extension: a bare name tries those, never the bare file
  // (npm puts an extensionless sh script next to each .cmd shim, and spawning it fails with ENOENT).
  const pathext = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((e) => e.toLowerCase());
  const exts = platform !== "win32" ? [""] : pathext.includes(extname(command).toLowerCase()) ? [""] : pathext;
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return exts.map((e) => command + e).find(isFile);
  const win = platform === "win32";
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!dir) continue;
    const names = pathDirNames(dir, win, !!opts.fresh);
    if (names === null) continue;
    // A folder that could not be listed is asked file by file, as before.
    const hit = exts.map((e) => command + e).find((n) => (!names || names.has(win ? n.toLowerCase() : n)) && isFile(join(dir, n)));
    if (hit) return join(dir, hit);
  }
  return undefined;
}

export interface AcpAgentOptions {
  /** Shown to the agent in initialize. */
  clientVersion: string;
  /** Writes every message to <dir>/<agent>-<time>.jsonl, to make replay fixtures (T3_ACP_RECORD). */
  recordDir?: string;
  /** Pre-filled (known) entry or agents.json entry, with its notice and install text. */
  meta?: AgentMeta;
  /** The user's switches; without one, agents.json's `enabled` decides (tests). */
  state?: AgentStateStore;
  /** Added to the agent's environment: T3_CORE_PORT, T3_CORE_TOKEN (the CLI token), PATH with t3lab. */
  env?: () => Record<string, string>;
  /** MCP servers the agent starts for itself in its session (from mcp.json). */
  mcpServers?: () => acp.McpServer[];
  /** Sent once at the start of each session, so the agent knows the t3lab command. */
  guide?: () => string | undefined;
  /** How often a turn reports "still working" (agent.status); tests use a short one. */
  statusEveryMs?: number;
  /** ACP_START_TIMEOUT_MS; tests use a short one. */
  startTimeoutMs?: number;
  /** ACP_CANCEL_GRACE_MS; tests use a short one. */
  cancelGraceMs?: number;
}

const configNotice = (c: AcpAgentConfig) =>
  `This runs ${c.command} from agents.json as "${c.name}". It uses that program's own sign-in and plan: their limits and terms apply. T3Lab Harness starts it only when you send a message and never reads or stores its login.`;

export class AcpAgent implements AgentRuntime {
  constructor(
    private readonly cfg: AcpAgentConfig,
    private readonly opts: AcpAgentOptions,
  ) {}

  /**
   * The entry as it runs: the user's program path (agents.setRuntime) instead of the command, and
   * their variables on top of the entry's own `env`. The values go to the program and nowhere else.
   */
  private get eff(): AcpAgentConfig {
    const r = this.opts.state?.runtime(this.cfg.id);
    return r ? { ...this.cfg, command: r.program || this.cfg.command, env: { ...this.cfg.env, ...r.env } } : this.cfg;
  }

  private get google(): boolean {
    return isGoogleConsumerAgent(this.cfg);
  }

  private get warning(): string | undefined {
    return this.opts.meta?.warning ?? (this.google ? GOOGLE_WARNING : undefined);
  }

  private get notice(): string | undefined {
    return this.opts.meta?.notice ?? (this.opts.state ? configNotice(this.cfg) : undefined);
  }

  /** Known agents and Google sign-ins are off until the user turns them on; agents.json entries follow `enabled`. */
  private get enabled(): boolean {
    const fallback = this.opts.meta?.source === "known" ? false : this.cfg.enabled && !this.google;
    return this.opts.state ? this.opts.state.enabled(this.cfg.id, fallback) : this.cfg.enabled;
  }

  private get noticeAccepted(): boolean {
    return !this.notice || !!this.opts.state?.noticeAccepted(this.cfg.id);
  }

  /** The agent's program, unless what PATH has under its name is only a stand-in (meta.standIns). */
  private program(env: NodeJS.ProcessEnv, fresh = false): string | undefined {
    const p = findProgram(this.eff.command, env, process.platform, { fresh });
    return p && this.opts.meta?.standIns?.test(p) ? undefined : p;
  }

  get descriptor(): AgentDescriptor {
    const program = this.program({ ...process.env, ...this.eff.env });
    const enabled = this.enabled;
    const detail = !enabled ? "turned off" : !program ? `${this.eff.command} was not found` : !this.noticeAccepted ? "waiting for you to read its notice" : undefined;
    return {
      id: this.cfg.id,
      name: this.cfg.name,
      kind: "acp",
      ...(this.cfg.vendor ? { vendor: this.cfg.vendor } : {}),
      description: this.cfg.description ?? `Local ACP command: ${this.eff.command}${this.cfg.args.length ? ` ${this.cfg.args.join(" ")}` : ""}. Uses its own sign-in and model.`,
      caps: { choosesModel: false, tools: true, images: true, reasoning: true },
      status: enabled && program && this.noticeAccepted ? "ready" : "unavailable",
      ...(detail ? { detail } : {}),
      source: this.opts.meta?.source ?? "config",
      enabled,
      ...(program ? { program } : {}),
      ...(this.opts.meta?.install ? { install: this.opts.meta.install } : {}),
      ...(this.opts.meta?.installSteps?.length ? { installSteps: this.opts.meta.installSteps } : {}),
      ...(this.opts.meta?.signInUrl ? { signInUrl: this.opts.meta.signInUrl } : {}),
      ...(this.notice ? { notice: this.notice, noticeAccepted: this.noticeAccepted } : {}),
      ...(this.warning ? { warning: this.warning } : {}),
      ...(this.google ? { googleLogin: true } : {}),
      ...(this.opts.state?.runtime(this.cfg.id) ? { runtime: this.opts.state.runtime(this.cfg.id)! } : {}),
    };
  }

  /** What Install runs for this agent (known.ts), or undefined when it has no steps. */
  installTarget(): AgentInstallTarget | undefined {
    const steps = this.opts.meta?.installSteps;
    if (!steps?.length) return undefined;
    const env = () => ({ ...process.env, ...this.eff.env });
    return {
      name: this.cfg.name,
      steps,
      found: (name) => {
        const p = findProgram(name, env(), process.platform, { fresh: true });
        return !!p && !this.opts.meta?.standIns?.test(p);
      },
      recheck: () => {
        this.program(env(), true);
        return this.descriptor;
      },
    };
  }

  /** The program path and environment variables of this agent; undefined clears them. The next start and check use them. */
  setRuntime(r: AgentRuntimeSettings | undefined): AgentDescriptor {
    if (!this.opts.state) throw new Error("This agent cannot be set up here");
    this.opts.state.setRuntime(this.cfg.id, r);
    return this.descriptor;
  }

  /** The kill switch. Turning on needs the notice accepted (once). */
  setEnabled(enabled: boolean, acceptNotice = false): AgentDescriptor {
    if (!this.opts.state) throw new Error("This agent cannot be switched here");
    if (enabled && !this.noticeAccepted && !acceptNotice) throw new Error(`Read and accept ${this.cfg.name}'s notice to turn it on`);
    this.opts.state.set(this.cfg.id, enabled, enabled && acceptNotice);
    return this.descriptor;
  }

  /** Passive health (5.5): find the program and run only `--version`; never a session or a login. */
  async check(): Promise<AgentCheck> {
    const env = { ...process.env, ...this.eff.env };
    const program = this.program(env, true);
    // A program path the user set is the one asked for its version, not the vendor's other command.
    const own = !!this.opts.state?.runtime(this.cfg.id)?.program;
    const cli = (!own && this.opts.meta?.cli && findProgram(this.opts.meta.cli, env, process.platform, { fresh: true })) || program;
    if (!cli) return { error: `${this.eff.command} was not found` };
    const version = await new Promise<AgentCheck>((resolve) => {
      let p: ChildProcess;
      try {
        p = spawnAgent(cli, ["--version"], { env: agentEnv(undefined, this.eff.env), stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return resolve({ error: e instanceof Error ? e.message : String(e) });
      }
      let out = "";
      const t = setTimeout(() => {
        void killTree(p);
        resolve({ error: "--version did not answer within 5 s" });
      }, 5000);
      p.stdout!.on("data", (d: Buffer) => (out += d.toString("utf8")));
      p.stderr!.on("data", (d: Buffer) => (out += d.toString("utf8")));
      p.on("error", (e) => {
        clearTimeout(t);
        resolve({ error: e.message });
      });
      p.on("exit", (code) => {
        clearTimeout(t);
        const line = out.split("\n").map((l) => l.trim()).find(Boolean);
        resolve(code === 0 && line ? { version: line.slice(0, 120) } : { error: line?.slice(0, 200) ?? `exit ${code}` });
      });
    });
    return { ...(program ? { program } : {}), ...version };
  }

  async start(opts: AgentStartOptions): Promise<AgentSession> {
    if (!opts.cwd) throw new Error(`${this.cfg.name} works in the project folder: set one in the project settings first.`);
    if (!this.enabled || !this.noticeAccepted) throw new Error(`${this.cfg.name} is turned off`);
    const program = this.program({ ...process.env, ...this.eff.env }, true);
    if (!program) throw new Error(`${this.eff.command} was not found`);
    const s = new AcpSession(this.eff, program, opts.cwd, this.opts, opts.hubServer);
    await s.open(opts.signal);
    return s;
  }
}

interface OpenCall {
  callId: string;
  eventId: string;
  title: string;
  kind: string;
  /** When the agent reported the call, for its duration. */
  startedAt: number;
  /** The tool timeout of this call (5.6). */
  timer?: NodeJS.Timeout;
}

interface Turn {
  ctx: TurnContext;
  messageId: string;
  text: string;
  thought: string;
  calls: Map<string, OpenCall>;
  /**
   * Nothing from the agent for the limit ends the turn (stream_idle). The clock runs only while
   * no action is open and nothing waits for the user.
   */
  idle?: IdleTimer;
  /** When the last session/update arrived (or the turn started), for "still working". */
  heardAt: number;
  /** Reports "still working" while an action is open or the agent is quiet. */
  status?: NodeJS.Timeout;
}

/**
 * Attachments as ACP content blocks (step 17). A project file with text goes as an embedded
 * `resource` (file URI, its text) when the agent says it takes embedded context; everything
 * else, and every agent that does not, gets the same tagged text block the native agent reads.
 */
export function attachmentBlocks(list: MessageAttachment[], cwd: string, embedded: boolean): acp.ContentBlock[] {
  return list.map((a): acp.ContentBlock => {
    if (embedded && a.kind === "file" && a.path && a.text) {
      const note = [a.note, a.truncated ? `Cut at ${a.text.length} of ${a.chars} characters.` : ""].filter(Boolean).join(" ");
      return { type: "resource", resource: { uri: pathToFileURL(join(cwd, a.path)).href, mimeType: "text/plain", text: note ? `(${note})\n${a.text}` : a.text } };
    }
    return { type: "text", text: attachmentModelText(a) };
  });
}

/**
 * The mode of an ACP agent that runs everything without its own sandbox or approvals, for
 * Auto: Codex "agent-full-access" (danger-full-access sandbox), Claude Code
 * "bypassPermissions". Undefined when the agent offers none.
 */
export function fullAccessMode(available: { id: string; name?: string }[]): string | undefined {
  const known = ["agent-full-access", "full-access", "danger-full-access", "bypassPermissions", "yolo"];
  for (const id of known) if (available.some((m) => m.id === id)) return id;
  return available.find((m) => /full[\s_-]?access|bypass/i.test(`${m.id} ${m.name ?? ""}`))?.id;
}

/**
 * The mode of an ACP agent that asks before every change its own tools make, for an isolated or a read-only run:
 * Codex "read-only" (edits need approval), Claude Code "default" (Manual). Not a plan mode, which does
 * no work. Undefined when the agent offers none. The mode an agent starts in may edit without asking
 * (Codex "Auto review", Claude Code "Auto").
 */
export function askingMode(available: { id: string; name?: string }[]): string | undefined {
  return ["read-only", "default"].find((id) => available.some((m) => m.id === id));
}

class AcpSession implements AgentSession {
  private proc: ChildProcess | undefined;
  private conn: acp.ClientConnection | undefined;
  private sessionId = "";
  /** The session modes the agent offers (session/new), the one it started in and the one now set. */
  private modes: { available: { id: string; name?: string }[]; initial: string; current: string } | undefined;
  private caps: acp.AgentCapabilities = {};
  private turn: Turn | undefined;
  private live = false;
  private exited: Promise<string>;
  private markExited!: (why: string) => void;
  private stderr: string[] = [];
  private exitReason = "";
  private firstTurn = true;
  private readonly me: Actor;
  private record: ((dir: "in" | "out", chunk: Buffer) => void) | undefined;

  constructor(
    private readonly cfg: AcpAgentConfig,
    private readonly program: string,
    private readonly cwd: string,
    private readonly opts: AcpAgentOptions,
    private readonly hub?: acp.McpServerStdio,
  ) {
    this.me = { kind: "agent", id: cfg.id, label: cfg.name };
    this.exited = new Promise((resolve) => (this.markExited = resolve));
    if (opts.recordDir) {
      mkdirSync(opts.recordDir, { recursive: true });
      const file = join(opts.recordDir, `${cfg.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
      // A long message can arrive in several chunks: keep the unfinished line until its newline.
      const pending = { in: "", out: "" };
      this.record = (dir, chunk) => {
        const lines = (pending[dir] + chunk.toString("utf8")).split("\n");
        pending[dir] = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) appendFileSync(file, `${JSON.stringify({ dir, at: Date.now(), line })}\n`);
      };
    }
  }

  alive(): boolean {
    return this.live;
  }

  /**
   * Starts the process, then initialize and session/new. Each waits for the answer, the process
   * ending, the start timeout (an agent can hang there for ever) and `signal` (Stop while it
   * starts), whichever comes first; on any of the last three the process tree is ended.
   */
  /** See AgentSession.setAccess. A failed switch leaves the mode as it was; the turn still runs. */
  async setAccess(access: AgentAccess): Promise<void> {
    if (!this.modes || !this.conn || !this.sessionId) return;
    const { available, initial } = this.modes;
    const target = access === "full" ? fullAccessMode(available) : access === "ask" ? (askingMode(available) ?? initial) : initial;
    if (!target || target === this.modes.current) return;
    try {
      await this.conn.agent.request(acp.methods.agent.session.setMode, { sessionId: this.sessionId, modeId: target });
      this.modes.current = target;
    } catch {
      // An agent that refuses the mode keeps its own; its tools may then be limited by its sandbox.
    }
  }

  async open(signal?: AbortSignal): Promise<void> {
    const stoppedMsg = `${this.cfg.name} was stopped while it was starting`;
    if (signal?.aborted) throw new Error(stoppedMsg);
    let p: ChildProcess;
    try {
      p = spawnAgent(this.program, this.cfg.args, { cwd: this.cwd, env: agentEnv(this.opts.env?.(), this.cfg.env) });
    } catch (err) {
      throw new Error(`${this.cfg.name} could not start (${err instanceof Error ? err.message : String(err)})`);
    }
    this.proc = p;
    this.live = true;
    p.stderr!.on("data", (d: Buffer) => {
      this.stderr.push(...d.toString("utf8").split("\n").filter((l) => l.trim()));
      if (this.stderr.length > 40) this.stderr.splice(0, this.stderr.length - 40);
    });
    p.on("error", (e) => this.ended(`could not start (${e.message})`));
    p.on("exit", (code, signal) => this.ended(`stopped (${signal ?? `exit ${code}`})`));

    const toAgent = new PassThrough();
    toAgent.pipe(p.stdin!);
    p.stdin!.on("error", () => {}); // the process may be gone; "exit" reports it
    // Anything the agent writes shows it is alive, also messages that are not a session/update.
    p.stdout!.on("data", () => this.turn?.idle?.kick());
    if (this.record) {
      toAgent.on("data", (d: Buffer) => this.record!("out", d));
      p.stdout!.on("data", (d: Buffer) => this.record!("in", d));
    }
    const stream = acp.ndJsonStream(Writable.toWeb(toAgent) as WritableStream<Uint8Array>, Readable.toWeb(p.stdout!) as ReadableStream<Uint8Array>);

    const app = acp
      .client({ name: "t3lab-harness" })
      .onNotification(acp.methods.client.session.update, ({ params }) => this.onUpdate(params))
      .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) => this.onPermission(params, signal))
      .onRequest(acp.methods.client.fs.readTextFile, ({ params }) => this.readFile(params))
      .onRequest(acp.methods.client.fs.writeTextFile, ({ params, signal }) => this.writeFile(params, signal));
    this.conn = app.connect(stream);

    const failed = this.exited.then((why) => Promise.reject(new Error(`${this.cfg.name} ${why}${this.stderrTail()}`)));
    const limit = this.opts.startTimeoutMs ?? ACP_START_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    let cutShort = false;
    const cut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        cutShort = true;
        reject(new Error(`${this.cfg.name} did not answer while starting within ${fmtDuration(limit)}${this.stderrTail()}`));
      }, limit);
      onAbort = () => {
        cutShort = true;
        reject(new Error(stoppedMsg));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const init = await Promise.race([
        this.conn.agent.request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
          clientInfo: { name: "t3lab-harness", title: "T3Lab Harness", version: this.opts.clientVersion },
        }),
        failed,
        cut,
      ]);
      if (init.protocolVersion !== acp.PROTOCOL_VERSION) {
        throw new Error(`${this.cfg.name} speaks ACP version ${init.protocolVersion}; T3Lab Harness speaks version ${acp.PROTOCOL_VERSION}`);
      }
      this.caps = init.agentCapabilities ?? {};
      // stdio MCP servers every ACP agent must support; http/sse ones only when it says so.
      const servers = (this.opts.mcpServers?.() ?? []).filter((m) => !("type" in m) || (m.type === "http" ? this.caps.mcpCapabilities?.http : this.caps.mcpCapabilities?.sse));
      // The Hub (5.4) is a stdio server, which every ACP agent must accept.
      if (this.hub) servers.push(this.hub);
      const s = await Promise.race([this.conn.agent.request(acp.methods.agent.session.new, { cwd: this.cwd, mcpServers: servers }), failed, cut]);
      this.sessionId = s.sessionId;
      const m = (s as { modes?: { currentModeId?: string; availableModes?: { id: string; name?: string }[] } | null }).modes;
      if (m?.currentModeId && m.availableModes?.length) this.modes = { available: m.availableModes, initial: m.currentModeId, current: m.currentModeId };
    } catch (err) {
      // Stopped or timed out: nothing more is waited for from this process.
      // A stop or a timeout answers at once; the process tree is ended in the background
      // (taskkill can take a second or more on a busy PC).
      if (cutShort) void this.close(0).catch(() => {});
      else await this.close(CLOSE_GRACE_MS);
      throw new Error(describeError(this.cfg.name, err));
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  private stderrTail(): string {
    return this.stderr.length ? `: ${this.stderr.slice(-3).join(" ")}` : "";
  }

  private ended(why: string): void {
    if (!this.live) return;
    this.live = false;
    this.exitReason = why;
    this.markExited(why);
    this.conn?.close(new Error(why));
  }

  async prompt(input: AgentPrompt, ctx: TurnContext): Promise<TurnOutcome> {
    if (!this.live || !this.conn) return { finishReason: "error", failed: { code: "agent_stopped", message: `${this.cfg.name} is not running`, retryable: true } };
    // One turn at a time per session: a second prompt would take over the first one's updates.
    if (this.turn) return { finishReason: "error", failed: { code: "busy", message: `${this.cfg.name} is still answering another message in this chat. Send this one when it is done, or stop it first.`, retryable: true } };
    const turn: Turn = { ctx, messageId: `msg_${ulid()}`, text: "", thought: "", calls: new Map(), heardAt: Date.now() };
    this.turn = turn;
    // Guards for external agents (5.6): idle, action timeout and the Runner's wall clock. A stop
    // aborts ctx.signal, which sends session/cancel below.
    // We do not see an agent's model calls: it can think, or write a long script, for minutes
    // without one update. So its idle limit (agentIdleMs) is its own, longer than a model
    // stream's. It counts only real silence: while an action is open the action's own limit
    // (agentToolTimeoutMs) applies instead, and while the user is asked no clock runs.
    const lim = ctx.guards.limits;
    turn.idle = ctx.guards.idleTimer(lim.agentIdleMs, lim.agentIdleMs, (ms) => ctx.guards.stop("stream_idle", `Stopped: ${this.cfg.name} sent nothing for ${fmtDuration(ms)}, with no action running.`), () => turn.calls.size > 0);
    const every = this.opts.statusEveryMs ?? STATUS_EVERY_MS;
    turn.status = setInterval(() => this.reportWork(turn, every), every);
    turn.status.unref?.();
    const blocks: acp.ContentBlock[] = [];
    let note = "";
    if (input.images?.length) {
      if (this.caps.promptCapabilities?.image) {
        for (const img of input.images) {
          blocks.push({ type: "image", data: img.data, mimeType: img.mediaType });
          if (img.label) blocks.push({ type: "text", text: `[Image: ${img.label}]` });
        }
      } else note = `\n\n(${input.images.length} image(s) were not sent: ${this.cfg.name} does not accept images.)`;
    }
    // The first prompt of a session tells the agent about the harness tools (the t3lab CLI note).
    const guide = this.firstTurn ? this.opts.guide?.() : undefined;
    this.firstTurn = false;
    if (guide) blocks.push({ type: "text", text: guide });
    blocks.push(...attachmentBlocks(input.attachments ?? [], this.cwd, !!this.caps.promptCapabilities?.embeddedContext));
    // "Answer only from sources": rules as text only; we cannot force the agent's search or check its answer.
    if (input.grounded) blocks.push({ type: "text", text: GROUNDED_PROMPT_FOR_AGENTS });
    // CLI mode: the same rules as text; the agent may not follow them.
    if (input.lean) blocks.push({ type: "text", text: LEAN_PROMPT_FOR_AGENTS });
    blocks.push({ type: "text", text: input.text });

    // Stopped while the session was still starting: an abort listener added now would never
    // fire, so the prompt would run unstopped. Do not send it.
    if (ctx.signal.aborted) {
      this.finishTurn(turn, note);
      return { finishReason: "cancelled" };
    }
    const conn = this.conn;
    const onAbort = () => void conn.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.sessionId }).catch(() => {});
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    let outcome: TurnOutcome;
    // After a cancel the agent must still answer with stopReason "cancelled"; do not wait for ever.
    // One that does not is stuck: it is ended, and the next message starts a new process.
    let giveUp: NodeJS.Timeout | undefined;
    let deaf = false;
    let onGiveUp: (() => void) | undefined;
    try {
      const died = this.exited.then((why) => Promise.reject(new Error(`${this.cfg.name} ${why}${this.stderrTail()}`)));
      const grace = this.opts.cancelGraceMs ?? ACP_CANCEL_GRACE_MS;
      const gaveUp = new Promise<never>((_, reject) => {
        onGiveUp = () => {
          giveUp = setTimeout(() => {
            deaf = true;
            reject(new Error("cancelled"));
          }, grace);
          giveUp.unref?.();
        };
        ctx.signal.addEventListener("abort", onGiveUp, { once: true });
      });
      const res = await Promise.race([conn.agent.request(acp.methods.agent.session.prompt, { sessionId: this.sessionId, prompt: blocks }), died, gaveUp]);
      outcome =
        res.stopReason === "end_turn" ? { finishReason: "stop" }
        : res.stopReason === "max_tokens" ? { finishReason: "length" }
        : res.stopReason === "cancelled" ? { finishReason: "cancelled" }
        : res.stopReason === "refusal" ? { finishReason: "content_filter", failed: { code: "refusal", message: `${this.cfg.name} refused to continue`, retryable: false } }
        : { finishReason: "error", failed: { code: "max_steps", message: `${this.cfg.name} reached its turn limit (${res.stopReason})`, retryable: true } };
    } catch (err) {
      // When the process ends, the connection can fail before "exit" arrives: wait a moment for it.
      if (!ctx.signal.aborted && this.live) await Promise.race([this.exited, new Promise((r) => setTimeout(r, 200))]);
      outcome = ctx.signal.aborted
        ? { finishReason: "cancelled" }
        : !this.live
          ? { finishReason: "error", failed: { code: "agent_stopped", message: `${this.cfg.name} ${this.exitReason}${this.stderrTail()}`, retryable: true } }
          : { finishReason: "error", failed: classify(this.cfg.name, err) };
    } finally {
      clearTimeout(giveUp);
      ctx.signal.removeEventListener("abort", onAbort);
      if (onGiveUp) ctx.signal.removeEventListener("abort", onGiveUp);
      this.finishTurn(turn, note);
    }
    if (deaf) await this.close(0);
    return outcome;
  }

  /** Closes what the turn left open and records the agent's message. */
  private finishTurn(turn: Turn, note: string): void {
    clearInterval(turn.status);
    for (const c of [...turn.calls.values()]) this.result(turn, c, "This action did not finish: the turn ended first.", true);
    turn.calls.clear();
    turn.idle?.stop();
    const text = turn.text + note;
    if (text || turn.thought) {
      turn.ctx.emit<MessageCreatedPayload>({
        type: "message.created",
        from: this.me,
        causedBy: turn.ctx.startedId,
        payload: { messageId: turn.messageId, role: "assistant", text, ...(turn.thought ? { reasoning: [{ text: turn.thought }] } : {}) },
      });
    }
    if (this.turn === turn) this.turn = undefined;
  }

  /**
   * "Still running: <action> · 2:30" for the chat (ephemeral agent.status): the open action that
   * has run longest, or, with none open, how long the agent has sent nothing. Not while the
   * user is asked: the approval card says what the run waits for.
   */
  private reportWork(turn: Turn, every: number): void {
    if (this.turn !== turn || turn.ctx.signal.aborted || turn.ctx.guards.waiting) return;
    const now = Date.now();
    let oldest: OpenCall | undefined;
    for (const c of turn.calls.values()) if (!HUB_WAITS.test(`${c.title} ${c.kind}`) && (!oldest || c.startedAt < oldest.startedAt)) oldest = c;
    const elapsedMs = now - (oldest ? oldest.startedAt : turn.heardAt);
    if (elapsedMs < every || (!oldest && turn.calls.size > 0)) return;
    turn.ctx.emit<AgentStatusPayload>({
      type: "agent.status",
      from: this.me,
      causedBy: turn.ctx.startedId,
      payload: { agentId: this.cfg.id, state: "working", ...(oldest ? { tool: { callId: oldest.callId, name: oldest.title } } : {}), elapsedMs },
    });
  }

  private onUpdate(n: acp.SessionNotification): void {
    const turn = this.turn;
    if (!turn || n.sessionId !== this.sessionId) return; // replays or another session's updates
    turn.idle?.kick();
    turn.heardAt = Date.now();
    const u = n.update;
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
      case "agent_thought_chunk": {
        if (u.content.type !== "text") return;
        const thought = u.sessionUpdate === "agent_thought_chunk";
        if (thought) turn.thought += u.content.text;
        else turn.text += u.content.text;
        turn.ctx.emit({ type: thought ? "reasoning.delta" : "message.delta", from: this.me, payload: { messageId: turn.messageId, text: u.content.text } });
        return;
      }
      case "tool_call": {
        const c = this.call(turn, u.toolCallId, u.title, u.kind ?? "other", u.rawInput);
        if (u.status === "completed" || u.status === "failed") this.result(turn, c, toolText(u.content, u.rawOutput, u.status === "failed" ? this.cfg.name : undefined), u.status === "failed");
        return;
      }
      case "tool_call_update": {
        const c = this.call(turn, u.toolCallId, u.title ?? "", u.kind ?? "other", u.rawInput);
        if (u.title) c.title = u.title;
        if (u.status === "completed" || u.status === "failed") this.result(turn, c, toolText(u.content ?? undefined, u.rawOutput, u.status === "failed" ? this.cfg.name : undefined), u.status === "failed");
        return;
      }
      case "plan":
        turn.ctx.emit({ type: "plan.updated", from: this.me, payload: { entries: u.entries.map((e) => ({ text: e.content, status: e.status, priority: e.priority })) } });
        return;
      default:
        return; // modes, commands, usage and others are not shown yet
    }
  }

  /** The open call with this id, or a new tool.call row for it. */
  private call(turn: Turn, toolCallId: string, title: string, kind: string, rawInput: unknown): OpenCall {
    const found = turn.calls.get(toolCallId);
    if (found) return found;
    const callId = `acp_${ulid()}`;
    const ev = turn.ctx.emit<ToolCallPayload>({
      type: "tool.call",
      from: this.me,
      to: { kind: "tool", id: `${this.cfg.id}:${kind}`, label: title || kind },
      payload: { callId, toolId: `${this.cfg.id}__${kind}`, server: this.cfg.id, name: title || kind, args: rawInput ?? {}, risk: acpKindRisk(kind) },
    });
    const c: OpenCall = { callId, eventId: ev.id, title: title || kind, kind, startedAt: Date.now() };
    turn.calls.set(toolCallId, c);
    this.armCall(turn, c);
    return c;
  }

  /**
   * Starts the action's timeout. The agent runs its own actions (a shell command, an install, a
   * scan of a folder), which can take far longer than one of our tools: its own, longer limit.
   */
  private armCall(turn: Turn, c: OpenCall, ms?: number): void {
    // A Hub call that waits for another agent or for the user has its own limits (5.4).
    if (HUB_WAITS.test(`${c.title} ${c.kind}`)) return;
    const limit = turn.ctx.guards.limits.agentToolTimeoutMs;
    if (!limit) return;
    clearTimeout(c.timer);
    const armedAt = Date.now();
    c.timer = setTimeout(() => {
      // The user is asked (this action's approval, or a write it makes), or was since the limit
      // started: that time is not the action's. Count from the end of the wait.
      const g = turn.ctx.guards;
      if (g.waiting) return this.armCall(turn, c);
      if (g.waitEndedAt > armedAt) return this.armCall(turn, c, Math.max(1, limit - (Date.now() - g.waitEndedAt)));
      turn.ctx.guards.stop("tool_timeout", `Stopped: ${this.cfg.name}'s action "${c.title}" ran longer than ${fmtDuration(limit)}.`);
    }, ms ?? limit);
    c.timer.unref?.();
  }

  private result(turn: Turn, c: OpenCall, text: string, isError: boolean): void {
    turn.ctx.emit<ToolResultPayload>({
      type: isError ? "tool.error" : "tool.result",
      from: { kind: "tool", id: `${this.cfg.id}:${c.kind}`, label: c.title },
      to: this.me,
      causedBy: c.eventId,
      payload: { callId: c.callId, toolId: `${this.cfg.id}__${c.kind}`, text: text.slice(0, 20_000), isError, durationMs: Math.max(0, Date.now() - c.startedAt) },
    });
    clearTimeout(c.timer);
    for (const [k, v] of turn.calls) if (v === c) turn.calls.delete(k);
    // The idle clock starts when the last open action ends, not when it began.
    if (!turn.calls.size) turn.idle?.kick();
  }

  private async onPermission(params: acp.RequestPermissionRequest, signal: AbortSignal): Promise<acp.RequestPermissionResponse> {
    const turn = this.turn;
    if (!turn || params.sessionId !== this.sessionId) return { outcome: { outcome: "cancelled" } };
    const t = params.toolCall;
    const c = this.call(turn, t.toolCallId, t.title ?? "", t.kind ?? "other", t.rawInput);
    // Time waiting for the user does not count for the action's timeout.
    clearTimeout(c.timer);
    const paths = (t.locations ?? []).map((l) => l.path).filter((p): p is string => typeof p === "string" && !!p);
    const decision: PermissionDecision = await turn.ctx.askPermission({ callId: c.callId, toolId: `${this.cfg.id}__${c.kind}`, server: this.cfg.id, name: c.title, args: t.rawInput ?? {}, risk: acpKindRisk(c.kind), kind: c.kind, ...(paths.length ? { paths } : {}) }, c.eventId);
    if (signal.aborted || turn.ctx.signal.aborted) return { outcome: { outcome: "cancelled" } };
    if (turn.calls.has(t.toolCallId)) this.armCall(turn, c);
    turn.idle?.kick();
    turn.heardAt = Date.now();
    const pick = (...kinds: acp.PermissionOptionKind[]) => kinds.map((k) => params.options.find((o) => o.kind === k)).find(Boolean);
    // Never "always": the harness remembers "allow for this chat" itself.
    const option = decision === "deny" ? pick("reject_once", "reject_always") : pick("allow_once");
    return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
  }

  /** Absolute path inside the project folder, or a JSON-RPC error. */
  private local(path: string): string {
    if (!isAbsolute(path)) throw new acp.RequestError(-32602, `ACP paths must be absolute: ${path}`);
    try {
      return insideRoot(this.cwd, relative(this.cwd, path));
    } catch {
      throw new acp.RequestError(-32602, `Only files inside the project folder can be used: ${path}`);
    }
  }

  private async readFile(params: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse> {
    const file = this.local(params.path);
    if (!existsSync(file)) throw new acp.RequestError(-32002, `File not found: ${params.path}`);
    let text = (await readFile(file, "utf8")).slice(0, MAX_READ);
    if (params.line || params.limit) {
      const lines = text.split("\n");
      const from = Math.max(0, (params.line ?? 1) - 1);
      text = lines.slice(from, params.limit ? from + params.limit : undefined).join("\n");
    }
    return { content: text };
  }

  private async writeFile(params: acp.WriteTextFileRequest, signal: AbortSignal): Promise<acp.WriteTextFileResponse> {
    const file = this.local(params.path);
    const turn = this.turn;
    if (!turn) throw new acp.RequestError(-32603, "Files can only be written during a turn");
    const rel = relative(this.cwd, file).split("\\").join("/");
    const ev = turn.ctx.emit<ToolCallPayload>({
      type: "tool.call",
      from: this.me,
      to: { kind: "tool", id: "files:write", label: "Write file" },
      payload: { callId: `acp_${ulid()}`, toolId: `${this.cfg.id}__fs_write`, server: this.cfg.id, name: "write file", args: { path: rel, characters: params.content.length }, risk: "write" },
    });
    const callId = (ev.payload as ToolCallPayload).callId;
    const decision = await turn.ctx.askPermission({ callId, toolId: `${this.cfg.id}__fs_write`, server: this.cfg.id, name: "write file", args: { path: rel, characters: params.content.length }, kind: "fs_write", paths: [file] }, ev.id);
    const done = (text: string, isError: boolean) =>
      turn.ctx.emit<ToolResultPayload>({ type: isError ? "tool.error" : "tool.result", from: { kind: "tool", id: "files:write", label: "Write file" }, to: this.me, causedBy: ev.id, payload: { callId, toolId: `${this.cfg.id}__fs_write`, text, isError, durationMs: 0 } });
    if (decision === "deny" || signal.aborted) {
      done("The user did not allow this write.", true);
      throw new acp.RequestError(-32603, `The user did not allow writing ${rel}`);
    }
    try {
      if (turn.ctx.writeFile) {
        // Keeps the old text first, so the user can Undo this write from the change set.
        await turn.ctx.writeFile(rel, params.content, this.me);
      } else {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, params.content, "utf8");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      done(msg, true);
      throw new acp.RequestError(-32603, msg);
    }
    done(`Wrote ${params.content.length} characters to ${rel}`, false);
    return {};
  }

  /**
   * Ends the session: closes the agent's input, gives it `graceMs` to exit by itself, then kills
   * its process tree (a .cmd shim's cmd.exe, node under it and what the agent started).
   */
  async close(graceMs = CLOSE_GRACE_MS): Promise<void> {
    const p = this.proc;
    this.ended("was closed");
    if (!p || p.exitCode !== null || p.signalCode !== null) return;
    const exit = new Promise((r) => p.once("exit", r));
    p.stdin?.end();
    if (graceMs > 0) await Promise.race([exit, new Promise((r) => setTimeout(r, graceMs).unref())]);
    if (p.exitCode !== null || p.signalCode !== null) return;
    await killTree(p);
    await Promise.race([exit, new Promise((r) => setTimeout(r, 2000).unref())]);
  }
}

/** Text of a tool call's content for the result row. */
/** The text of a tool result. `failedBy`: the call failed, so an empty result names who gave no reason. */
export function toolText(content: acp.ToolCallContent[] | undefined, raw: unknown, failedBy?: string): string {
  const parts: string[] = [];
  for (const c of content ?? []) {
    if (c.type === "content" && c.content.type === "text") parts.push(c.content.text);
    else if (c.type === "diff") parts.push(`Changed ${c.path}`);
    else if (c.type === "terminal") parts.push(`Terminal ${c.terminalId}`);
  }
  if (!parts.length && raw !== undefined) parts.push(typeof raw === "string" ? raw : JSON.stringify(raw));
  return parts.join("\n") || (failedBy ? `${failedBy} gave no reason for the failure.` : "Done");
}

function describeError(name: string, err: unknown): string {
  if (err instanceof acp.RequestError && err.code === AUTH_REQUIRED) return `${name} needs you to sign in. Sign in with ${name}'s own program first; T3Lab Harness never starts a login.`;
  return err instanceof Error ? err.message : String(err);
}

/** Errors with their own class, so the UI can say what happened (5.5: quota errors). */
function classify(name: string, err: unknown): { code: string; message: string; retryable: boolean } {
  const message = describeError(name, err);
  if (err instanceof acp.RequestError && err.code === AUTH_REQUIRED) return { code: "auth_required", message, retryable: false };
  if (/usage limit|rate limit|quota|limit (has been )?reached|too many requests/i.test(message)) return { code: "usage_limit", message: `${name}: your plan limit is reached. ${message}`, retryable: true };
  if (/stopped \(|could not start/.test(message)) return { code: "agent_stopped", message, retryable: true };
  return { code: "agent_error", message, retryable: false };
}
