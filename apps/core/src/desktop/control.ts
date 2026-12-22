/**
 * Desktop control (roadmap/ad-desktop-control.md): the setting, and the one session at a time. A
 * session is a helper process (the Shell's exe with `--t3-desktop-control`, crates/desktop-control)
 * that talks JSON lines on stdin and stdout. It belongs to the run that started it and ends with
 * it, on Stop, on Esc twice (which also stops the run), when nothing is asked of it for a while,
 * at the time limit, when a call is aborted, and when the setting or the IT policy turns it off.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DesktopControlRequestSchemas,
  type BusEvent,
  type DesktopControlMode,
  type DesktopControlState,
  type DesktopControlUnavailable,
  type DesktopEndReason,
  type DesktopSessionInfo,
  type DesktopSessionMode,
} from "@t3lab/protocol";
import { childEnv } from "../security/childEnv.js";

/** First argument that turns the Shell's exe into the helper (crates/desktop-control/src/lib.rs). */
export const DESKTOP_HELPER_FLAG = "--t3-desktop-control";
/** Longest edge of a screenshot in pixels: small enough for every provider, sharp enough to read a ribbon. */
const MAX_EDGE = 1280;

/** The helper process as the session uses it (tests give a fake). */
export interface DesktopHelper {
  send(line: string): void;
  onLine(fn: (line: string) => void): void;
  /** Once, when the process is gone (or never started: `error`). */
  onExit(fn: (error?: string) => void): void;
  kill(): void;
}

export interface DesktopControlOptions {
  /** Where the setting is kept; null: memory only. */
  file: string | null;
  platform?: NodeJS.Platform;
  /** The Shell's exe (T3_SANDBOX_HELPER); undefined when the Core was started by hand. */
  helper: string | undefined;
  /** The IT policy allows it. */
  allowed: () => boolean;
  /** Stops a run (Esc twice, the Stop button). */
  cancelRun: (runId: string) => void;
  spawn?: (exe: string, args: string[]) => DesktopHelper;
  /** Times in ms (tests: shorter). */
  readyMs?: number;
  shotMs?: number;
  idleMs?: number;
  maxMs?: number;
  /** How long the helper has to end by itself before it is killed. */
  graceMs?: number;
  settleMs?: number;
}

export interface DesktopReply {
  ok: boolean;
  jpeg?: string;
  width?: number;
  height?: number;
  steps?: string[];
  error?: string;
}

interface Session {
  info: DesktopSessionInfo;
  runId: string;
  helper: DesktopHelper;
  displays: number;
  nextId: number;
  waiting: Map<number, (r: DesktopReply) => void>;
  ready: boolean;
  onReady: (error?: string) => void;
  idle?: NodeJS.Timeout;
  max?: NodeJS.Timeout;
}

/** A refusal the agent and the UI read as it is. */
export class DesktopControlError extends Error {}

const END_TEXT: Record<DesktopEndReason, string> = {
  agent: "the session was ended",
  user: "the user pressed Stop",
  esc: "the user pressed Esc twice",
  run_ended: "its run ended",
  idle: "nothing was asked of it for a while",
  limit: "it reached the time limit",
  settings: "desktop control was turned off or changed in Settings, or by the IT policy",
  failed: "the helper stopped",
};

function spawnHelper(exe: string, args: string[]): DesktopHelper {
  const p = spawn(exe, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: childEnv(process.env) });
  let buf = "";
  const lines = new Set<(l: string) => void>();
  p.stdout.setEncoding("utf8");
  p.stdout.on("data", (d: string) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) for (const fn of lines) fn(line);
    }
  });
  p.stdin.on("error", () => {}); // it ended while we wrote: "close" says so
  return {
    send: (l) => void (p.stdin.writable && p.stdin.write(`${l}\n`)),
    onLine: (fn) => void lines.add(fn),
    onExit: (fn) => {
      let done = false;
      const once = (e?: string) => {
        if (!done) fn(e);
        done = true;
      };
      p.once("error", (e) => once(e.message));
      p.once("close", () => once());
    },
    kill: () => void p.kill(),
  };
}

export class DesktopControl {
  private mode: DesktopControlMode = "off";
  private session: Session | undefined;
  private last: DesktopControlState["last"] = null;

  constructor(private readonly o: DesktopControlOptions) {}

  /** Reads the saved setting; a broken file leaves it off. */
  load(): void {
    if (!this.o.file || !existsSync(this.o.file)) return;
    try {
      const r = DesktopControlRequestSchemas["desktop.set"].safeParse(JSON.parse(readFileSync(this.o.file, "utf8")));
      if (r.success) this.mode = r.data.mode;
    } catch {
      // stays off
    }
  }

  unavailable(): DesktopControlUnavailable | null {
    if (!this.o.allowed()) return "policy";
    if ((this.o.platform ?? process.platform) !== "win32") return "not_windows";
    return this.o.helper ? null : "no_helper";
  }

  /** What the tools may do now: "off" also when it cannot run here. */
  effective(): DesktopControlMode {
    return this.unavailable() ? "off" : this.mode;
  }

  state(): DesktopControlState {
    return { mode: this.mode, unavailable: this.unavailable(), session: this.session ? { ...this.session.info } : null, last: this.last ? { ...this.last } : null };
  }

  set(mode: DesktopControlMode): DesktopControlState {
    if (this.o.file) {
      mkdirSync(dirname(this.o.file), { recursive: true });
      const tmp = `${this.o.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ mode }, null, 2)}\n`);
      renameSync(tmp, this.o.file);
    }
    this.mode = mode;
    this.applyLimits();
    return this.state();
  }

  /** Ends a session the setting or the policy no longer allows. */
  applyLimits(): void {
    const now = this.effective();
    if (this.session && (now === "off" || (now === "dry-run" && this.session.info.mode === "live"))) this.end("settings");
  }

  /** The Stop button: the session and the run it belongs to. */
  stopByUser(): DesktopControlState {
    const runId = this.session?.runId;
    this.end("user");
    if (runId) this.o.cancelRun(runId);
    return this.state();
  }

  /** Bus listener: a session never outlives its run. */
  onEvent(e: Pick<BusEvent, "type" | "runId">): void {
    if (this.session && e.runId === this.session.runId && (e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled")) this.end("run_ended");
  }

  async start(q: { mode: DesktopSessionMode; goal: string; conversationId: string; runId: string }, signal?: AbortSignal): Promise<{ displays: number }> {
    const now = this.effective();
    if (now === "off") throw new DesktopControlError("Desktop control is off. The user can turn it on in Settings → Desktop control.");
    if (q.mode === "live" && now !== "live") throw new DesktopControlError("Only dry runs are allowed: the user has not turned Live on in Settings → Desktop control. Nothing was started.");
    if (this.session) throw new DesktopControlError(this.session.runId === q.runId ? "A session is already open in this run. Use it, or stop it first." : "Another chat is using the desktop now. Try again when it is done.");
    signal?.throwIfAborted();
    const helper = (this.o.spawn ?? spawnHelper)(this.o.helper!, [DESKTOP_HELPER_FLAG, "--mode", q.mode, "--max-edge", String(MAX_EDGE)]);
    let settle!: (error?: string) => void;
    const ready = new Promise<string | undefined>((r) => (settle = r));
    const s: Session = {
      info: { mode: q.mode, goal: q.goal, conversationId: q.conversationId, startedAt: new Date().toISOString() },
      runId: q.runId, helper, displays: 0, nextId: 1, waiting: new Map(), ready: false, onReady: settle,
    };
    this.session = s;
    helper.onLine((l) => this.onLine(s, l));
    helper.onExit((e) => this.session === s && this.end("failed", e));
    s.max = setTimeout(() => this.session === s && this.end("limit"), this.o.maxMs ?? 30 * 60_000);
    s.max.unref();
    const onAbort = () => this.session === s && this.end("run_ended");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => this.session === s && this.end("failed", "it did not answer in time"), this.o.readyMs ?? 15_000);
    const error = await ready;
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    if (error !== undefined) throw new DesktopControlError(error);
    this.touch(s);
    return { displays: s.displays };
  }

  screenshot(runId: string, display: number, signal?: AbortSignal): Promise<DesktopReply> {
    return this.ask(runId, { op: "screenshot", display }, signal, this.o.shotMs ?? 15_000);
  }

  act(runId: string, lines: string[], signal?: AbortSignal): Promise<DesktopReply> {
    return this.ask(runId, { op: "act", lines }, signal);
  }

  /** Time for the app in front to react before the picture after an action. */
  settle(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.o.settleMs ?? 600));
  }

  sessionOf(runId: string): DesktopSessionInfo | undefined {
    return this.session?.runId === runId && this.session.ready ? this.session.info : undefined;
  }

  stop(runId: string): boolean {
    if (this.session?.runId !== runId) return false;
    this.end("agent");
    return true;
  }

  close(): void {
    this.end("settings");
  }

  private ask(runId: string, req: Record<string, unknown>, signal?: AbortSignal, limitMs?: number): Promise<DesktopReply> {
    const s = this.session;
    if (!s || s.runId !== runId || !s.ready) {
      const why = this.last && !s ? ` The last one ended because ${END_TEXT[this.last.reason]}.` : "";
      return Promise.resolve({ ok: false, error: `No desktop session is open in this run.${why}` });
    }
    if (signal?.aborted) return Promise.resolve({ ok: false, error: "The call was stopped." });
    clearTimeout(s.idle);
    const id = s.nextId++;
    return new Promise((resolve) => {
      // A call that is stopped may be half way through its clicks: only ending the session is safe.
      const onAbort = () => this.session === s && this.end("run_ended");
      const timer = limitMs ? setTimeout(() => this.session === s && this.end("failed", "it did not answer in time"), limitMs) : undefined;
      s.waiting.set(id, (r) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (this.session === s) this.touch(s);
        resolve(r);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      s.helper.send(JSON.stringify({ id, ...req }));
    });
  }

  /** Starts the idle clock again, when no call is waiting. */
  private touch(s: Session): void {
    clearTimeout(s.idle);
    if (s.waiting.size) return;
    s.idle = setTimeout(() => this.session === s && this.end("idle"), this.o.idleMs ?? 2 * 60_000);
    s.idle.unref();
  }

  private onLine(s: Session, line: string): void {
    if (this.session !== s) return;
    let m: { event?: string; id?: number; displays?: number; error?: string; reason?: string } & Partial<DesktopReply>;
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      return this.end("failed", "it sent something that is not JSON");
    }
    if (m.event === "ready") {
      s.displays = m.displays ?? 0;
      s.ready = true;
      return s.onReady();
    }
    if (m.event === "failed") return this.end("failed", m.error);
    if (m.event === "stopped") {
      const esc = m.reason === "esc";
      this.end(esc ? "esc" : "failed");
      if (esc) this.o.cancelRun(s.runId);
      return;
    }
    if (typeof m.id !== "number") return;
    const done = s.waiting.get(m.id);
    s.waiting.delete(m.id);
    done?.({ ok: m.ok === true, ...(m.jpeg ? { jpeg: m.jpeg } : {}), ...(m.width ? { width: m.width } : {}), ...(m.height ? { height: m.height } : {}), ...(m.steps ? { steps: m.steps } : {}), ...(m.error ? { error: m.error } : {}) });
  }

  private end(reason: DesktopEndReason, error?: string): void {
    const s = this.session;
    if (!s) return;
    this.session = undefined;
    this.last = { reason, at: new Date().toISOString(), ...(error ? { error } : {}) };
    clearTimeout(s.idle);
    clearTimeout(s.max);
    const text = `Desktop control stopped: ${END_TEXT[reason]}${error ? ` (${error})` : ""}.${reason === "esc" || reason === "user" ? " Do not start it again unless the user asks." : ""}`;
    for (const done of s.waiting.values()) done({ ok: false, error: text });
    s.waiting.clear();
    s.onReady(text);
    // Asked first, so it lets go of held keys; killed when it does not listen.
    s.helper.send(JSON.stringify({ op: "stop" }));
    const kill = setTimeout(() => s.helper.kill(), this.o.graceMs ?? 1000);
    kill.unref();
    s.helper.onExit(() => clearTimeout(kill));
  }
}
