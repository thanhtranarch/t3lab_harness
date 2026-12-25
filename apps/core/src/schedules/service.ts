/**
 * The schedule service (roadmap/j-scheduled-checks.md J.3.3, J.3.4, J.3.8): one per Core. Every
 * 60 s it looks for schedules whose next due time has passed, checks the six preconditions before
 * anything is spent, and starts the run, or records it as skipped with the reason.
 *
 * - Due: the last due time is the newest run's (or, for "every", its start), or the schedule's last
 *   edit when that is later, so turning a schedule on never catches up the days it was off.
 * - Several due times passed at once give one run, never a burst. A due time missed by more than
 *   ON_TIME_MS (the PC slept or was off) runs once now with `catchUp: "once"` when the miss is under
 *   CATCH_UP_MS, else it is recorded as `skipped: missed_pc_off`.
 * - Schedules due at the same tick start one by one, SPREAD_MS apart.
 * - The run's work (the checks step, J05, and the agent step, J04) is the `executor`. This service
 *   only decides whether and when it starts, records the run and applies the wall-clock limit.
 *
 * Time and timers are injected so tests use a fake clock.
 */
import { existsSync } from "node:fs";
import { basename } from "node:path";
import {
  FEATURE_OFF_MESSAGE,
  NATIVE_AGENT_ID,
  describeWhen,
  nextDue,
  questionKey,
  offInProject,
  type AgentDescriptor,
  type NewEvent,
  type Question,
  type QuestionAnsweredPayload,
  type QuestionAskedPayload,
  type Schedule,
  type ScheduleAgent,
  type ScheduleChangedPayload,
  type ScheduleHost,
  type ScheduleRun,
  type ScheduleRunPayload,
  type ScheduleSkipReason,
} from "@t3lab/protocol";
import { featuresOffIn } from "../projects/projectFile.js";
import type { ScheduleStore } from "./store.js";

/** Why a schedule of a project that turned schedules off does not run (FT11). */
const PROJECT_OFF_MESSAGE = "Turned off for this project.";

/** The timer (J.3.1 step 1). */
export const TICK_MS = 60_000;
/** Between two schedules due at the same tick (J.3.3). */
export const SPREAD_MS = 30_000;
/** A due time found later than this was missed (the PC slept or was off) [ASSUMPTION: 5 min; a tick is 1 min]. */
export const ON_TIME_MS = 5 * 60_000;
/** `catchUp: "once"` runs a missed due time only if it is this recent [ASSUMPTION: 12 h, J.3.8]. */
export const CATCH_UP_MS = 12 * 3_600_000;
/** Finished runs are cleaned up at most this often. */
const CLEANUP_EVERY_MS = 24 * 3_600_000;

/** Who the service's events come from. */
const SYSTEM = { kind: "system" as const, id: "schedules", label: "Schedules" };

/**
 * Questions whose time ran out (ScheduleStore.expireDue) are announced once, in their schedule's
 * chat, as `question.answered` with `status: "timeout"` and `closed: "expired"`, so a view that
 * lists them updates without asking. Not an audit row (nobody answered).
 */
export function publishExpired(bus: { publish<P>(e: NewEvent<P>): unknown } | undefined, hasConversation: (id: string) => unknown, expired: Question[]): void {
  if (!bus) return;
  for (const q of expired) {
    if (!hasConversation(q.source.conversationId)) continue;
    bus.publish<QuestionAnsweredPayload>({
      conversationId: q.source.conversationId,
      from: SYSTEM,
      type: "question.answered",
      payload: { questionId: q.id, status: "timeout", closed: "expired", ...(q.objects?.document ? { document: q.objects.document } : {}) },
    });
  }
}

export class ScheduleServiceError extends Error {
  constructor(
    readonly code: "not_found" | "bad_request",
    message: string,
  ) {
    super(message);
    this.name = "ScheduleServiceError";
  }
}

export interface ScheduleExecution {
  schedule: Schedule;
  run: ScheduleRun;
  /** The schedule's chat. */
  conversationId: string;
  /** Aborted at the schedule's wall-clock limit (maxMinutes) or when the Core stops. */
  signal: AbortSignal;
}

export interface ScheduleExecutionResult {
  /** Default "done". */
  state?: "done" | "failed";
  runId?: string;
  checks?: ScheduleRun["checks"];
  usage?: ScheduleRun["usage"];
}

/** The work of one run: the checks step and the agent step (J04, J05). */
export type ScheduleExecutor = (x: ScheduleExecution) => Promise<ScheduleExecutionResult>;

/** Precondition 5: whether the host runs and, if a document is named, has it open. */
export type HostState = "ok" | "host_not_running" | "document_not_open";

/** Precondition 3: whether the saved model is still in its provider's live list. "unknown": the list could not be read. */
export type ModelState = "listed" | "missing" | "unknown";

export interface ScheduleServiceDeps {
  store: ScheduleStore;
  /** The schedule's chat lives in the Core's conversation store. */
  chats: { getConversation(id: string): unknown; createConversation(title: string, projectId: string | null): { id: string } };
  bus?: { publish<P>(e: NewEvent<P>): unknown };
  /** Precondition 1: the IT policy allows schedules. */
  policyAllows: () => boolean;
  /** The Schedules feature switch is off (not by the policy, which precondition 1 covers). */
  switchedOff?: () => boolean;
  /** Precondition 2: why this agent may not run unattended, or undefined when it may. See agentRefusal(). */
  agentRefusal: (agentId: string) => string | undefined;
  /** Precondition 2 too: why this model account may not run unattended (a plan credential, 4.3 B rule 6). */
  accountRefusal?: (accountId: string) => string | undefined;
  /** Precondition 3. Without it the model is not checked. */
  modelState?: (agent: ScheduleAgent) => Promise<ModelState>;
  /** Precondition 4: the project's folder, if it has one. */
  projectFolder: (projectId: string) => string | null | undefined;
  folderExists?: (path: string) => boolean;
  /** Precondition 5. Without it a model target counts as not running. */
  hostState?: (host: ScheduleHost, document?: string) => Promise<HostState>;
  /** The run's work. Without it a run that passes its preconditions ends `done` with nothing done. */
  executor?: ScheduleExecutor;
  /** Called after a run's end is recorded (TM03: the Teams auto-post). Must not throw; its result is not awaited. */
  onRunEnded?: (schedule: Schedule, run: ScheduleRun) => void;
  now?: () => Date;
  /** The PC's time zone. */
  timeZone?: () => string;
  /** Timers (tests: a fake clock). */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
  log?: (line: string) => void;
}

/** The parts of the agent registry and the Hub that precondition 2 reads. */
export interface AgentLookup {
  descriptor(id: string): AgentDescriptor | undefined;
  /** Why the IT policy blocks it, or undefined. */
  blocked(id: string): string | undefined;
  /** Hub.delegatable: "Can be delegated to", never for a Google sign-in. */
  delegatable(d: AgentDescriptor): boolean;
}

/**
 * Precondition 2 (J.3.4): an agent may run on a schedule when it is the native agent, or an agent
 * the Hub may delegate to. A Google consumer sign-in never may (4.3 rule 9), whatever its switches.
 */
export function agentRefusal(agentId: string, a: AgentLookup): string | undefined {
  if (agentId === NATIVE_AGENT_ID) return undefined;
  const d = a.descriptor(agentId);
  if (!d) return `Unknown agent: ${agentId}`;
  if (d.googleLogin) return `${d.name} signs in with a Google account: Google's terms do not allow other software to give it work, so it cannot run on a schedule.`;
  const blocked = a.blocked(agentId);
  if (blocked) return `${d.name}: ${blocked}`;
  if (!a.delegatable(d)) return `${d.name} has "Can be delegated to" turned off (Connections → AI services → Agents), so it cannot run on a schedule.`;
  return undefined;
}

/** True when the open document is the one a schedule names: the same path, file name or title (case and slashes ignored). */
export function documentMatches(active: string | undefined, wanted: string): boolean {
  if (!active) return false;
  const norm = (s: string) => s.trim().replace(/\\/g, "/").toLowerCase();
  const stem = (s: string) => basename(norm(s)).replace(/\.[a-z0-9]{2,5}$/, "");
  const a = norm(active);
  const w = norm(wanted);
  return a === w || basename(a) === basename(w) || stem(a) === stem(w);
}

/** What precondition 5 reads about the hosts. */
export interface HostProbe {
  /** Revit and AutoCAD: the running add-in windows (HostClient.scan, the same data as HostToolServer.running()). */
  scan?: (host: "revit" | "autocad") => Promise<{ activeDocument?: string; supported: boolean }[]>;
  /** SketchUp, Archicad, Tekla: their catalogue bridge server (`t3lab-<host>`), if connected. */
  bridge?: (host: "sketchup" | "archicad" | "tekla") => { listTools(): { name: string }[]; call(name: string, args: unknown): Promise<{ text: string; isError: boolean }> } | undefined;
}

/**
 * The status tools of the bridges, tried in order: `get_status` in the Archicad and Tekla bridges
 * [ASSUMPTION: SketchUp's tool name is not checked yet (bridge/tools_snapshot.json); "status" and
 * "get_model_info" are tried after it].
 */
const BRIDGE_STATUS_TOOLS = ["get_status", "status", "get_model_info"];

/**
 * Precondition 5: Revit and AutoCAD answer `health` with their open document; a bridge host is
 * asked through its status tool. A bridge without a known status tool counts as running when it is
 * connected, and its document is then not checked [ASSUMPTION].
 */
export async function probeHost(p: HostProbe, host: ScheduleHost, document?: string): Promise<HostState> {
  if (host === "revit" || host === "autocad") {
    const all = ((await p.scan?.(host)) ?? []).filter((i) => i.supported);
    if (!all.length) return "host_not_running";
    if (document && !all.some((i) => documentMatches(i.activeDocument, document))) return "document_not_open";
    return "ok";
  }
  const server = p.bridge?.(host);
  if (!server) return "host_not_running";
  const names = new Set(server.listTools().map((t) => t.name));
  const tool = BRIDGE_STATUS_TOOLS.find((n) => names.has(n));
  if (!tool) return names.size ? "ok" : "host_not_running";
  const r = await server.call(tool, {});
  if (r.isError) return "host_not_running";
  if (!document) return "ok";
  const text = r.text.replace(/\\/g, "/").toLowerCase();
  const wanted = document.trim().replace(/\\/g, "/").toLowerCase();
  const stem = basename(wanted).replace(/\.[a-z0-9]{2,5}$/, "");
  return text.includes(wanted) || text.includes(basename(wanted)) || (stem.length > 0 && text.includes(stem)) ? "ok" : "document_not_open";
}

/** Precondition 3 from the provider's live model list (never a constant). Without an account, any account that lists it will do. */
export async function modelStateFrom(
  providers: { list(): { id: string }[]; get(id: string): { listModels(): Promise<{ id: string }[]> } | undefined },
  agent: ScheduleAgent,
): Promise<ModelState> {
  if (!agent.model) return "listed";
  const ids = agent.accountId ? [agent.accountId] : providers.list().map((a) => a.id);
  let read = false;
  for (const id of ids) {
    const a = providers.get(id);
    if (!a) continue;
    try {
      const models = await a.listModels();
      read = true;
      if (models.some((m) => m.id === agent.model)) return "listed";
    } catch {
      // try the next account; one that cannot be read says nothing
    }
  }
  if (agent.accountId && !providers.get(agent.accountId)) return "missing";
  return read ? "missing" : "unknown";
}

interface Due {
  schedule: Schedule;
  dueAt: Date;
  missed: boolean;
}

export class ScheduleService {
  private readonly now: () => Date;
  private readonly tz: () => string;
  private timer: unknown;
  private ticking = false;
  private lastCleanup = 0;
  /** Schedules whose preconditions are being checked right now (precondition 6 between the awaits). */
  private readonly deciding = new Set<string>();
  /** Runs going in this Core: their abort controllers and promises. */
  private readonly going = new Map<string, { ctl: AbortController; done: Promise<void>; stopping: boolean }>();
  private stopped = false;
  /** Stopped by the feature switch; and since when it is on again (what was due while off is not caught up). */
  private paused = false;
  private resumedAt = 0;
  /** When a schedule was last seen off for its project (FT11): what was due then is not caught up. */
  private readonly heldAt = new Map<string, number>();

  constructor(private readonly d: ScheduleServiceDeps) {
    this.now = d.now ?? (() => new Date());
    this.tz = d.timeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  }

  private get setT() {
    return this.d.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  }
  private get clearT() {
    return this.d.clearTimeout ?? ((t: unknown) => clearTimeout(t as NodeJS.Timeout));
  }
  private log(line: string): void {
    (this.d.log ?? ((l: string) => console.error(`[core] ${l}`)))(line);
  }

  /** At Core start: runs left `running` by a crash are `cancelled` (J.3.8), old runs go, then the 60 s timer starts. */
  start(): this {
    this.stopped = false;
    const n = this.d.store.cancelStaleRuns();
    if (n) this.log(`Schedules: ${n} run(s) were going when T3Lab Harness stopped; marked cancelled.`);
    this.cleanup(true);
    const every = this.d.setInterval ?? ((fn: () => void, ms: number) => {
      const t = setInterval(fn, ms);
      t.unref();
      return t;
    });
    if (this.timer === undefined) this.timer = every(() => void this.tick(), TICK_MS);
    return this;
  }

  /** Stops the timer and the runs going (they end `cancelled`). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as NodeJS.Timeout)))(this.timer);
    this.timer = undefined;
    const going = [...this.going.values()];
    for (const g of going) {
      g.stopping = true;
      g.ctl.abort();
    }
    await Promise.allSettled(going.map((g) => g.done));
  }

  private off(): boolean {
    return this.d.switchedOff?.() === true;
  }

  private offForProject(s: Schedule): boolean {
    return offInProject("schedules", featuresOffIn(this.d.projectFolder(s.projectId)));
  }

  /** The feature switch changed: off stops the timer and the runs going, on starts the timer again. */
  async applySwitch(): Promise<void> {
    const off = this.off();
    if (off === this.paused) return;
    this.paused = off;
    if (off) return this.stop();
    this.resumedAt = this.now().getTime();
    this.start();
  }

  /** Enabled schedules while the policy allows them: the Shell keeps the app in the tray while this is above 0 (J.3.8). */
  enabledCount(): number {
    return this.d.policyAllows() && !this.off() ? this.d.store.list({ enabled: true }).filter((s) => !this.offForProject(s)).length : 0;
  }

  /** Runs this Core has going. */
  goingCount(): number {
    return this.going.size;
  }

  private cleanup(force = false): void {
    const t = this.now().getTime();
    if (!force && t - this.lastCleanup < CLEANUP_EVERY_MS) return;
    this.lastCleanup = t;
    try {
      this.d.store.cleanupRuns();
    } catch (err) {
      this.log(`Schedules: cleaning up old runs failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The newest due time of a schedule that has passed and has no run yet, or null. Several passed due
   * times give the newest only. `missed`: found more than ON_TIME_MS after it.
   */
  dueOf(s: Schedule, now: Date = this.now()): Due | null {
    const last = this.d.store.lastRun(s.id);
    const lastAt = last ? new Date(s.when.kind === "every" ? (last.startedAt ?? last.dueAt) : last.dueAt).getTime() : 0;
    const base = new Date(Math.max(lastAt, new Date(s.updatedAt).getTime() || 0, new Date(s.createdAt).getTime() || 0, this.resumedAt, this.heldAt.get(s.id) ?? 0));
    const tz = this.tz();
    let due = nextDue(s, base, tz);
    if (!due || due.getTime() > now.getTime()) return null;
    for (let i = 0; i < 10_000; i++) {
      const next = nextDue(s, due, tz);
      if (!next || next.getTime() > now.getTime()) break;
      due = next;
    }
    return { schedule: s, dueAt: due, missed: now.getTime() - due.getTime() > ON_TIME_MS };
  }

  /**
   * One look at the schedules (the 60 s timer calls it). Due ones start one by one, SPREAD_MS apart.
   * A tick that is still spreading starts makes the next one return at once.
   */
  async tick(): Promise<void> {
    if (this.ticking || this.stopped || this.off()) return;
    this.ticking = true;
    try {
      this.cleanup();
      try {
        publishExpired(this.d.bus, (id) => this.d.chats.getConversation(id), this.d.store.expireDue());
      } catch (err) {
        this.log(`Schedules: expiring questions failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      const now = this.now();
      const listed = this.d.store.list({ enabled: true }).filter((s) => {
        if (!this.offForProject(s)) return true;
        this.heldAt.set(s.id, now.getTime());
        return false;
      });
      const due = listed.map((s) => this.dueOf(s, now)).filter((x): x is Due => !!x);
      due.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
      let first = true;
      for (const x of due) {
        if (this.stopped) return;
        if (!first) await this.wait(SPREAD_MS);
        if (this.stopped) return;
        // The schedule may have been edited, switched off or deleted while we waited.
        const fresh = this.d.store.get(x.schedule.id);
        if (!fresh?.enabled || this.offForProject(fresh)) continue;
        try {
          const run = await this.fire(fresh, x.dueAt, x.missed ? "missed" : "due");
          if (run.state !== "skipped") first = false;
        } catch (err) {
          this.log(`Schedules: "${fresh.title}" could not start: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => void this.setT(resolve, ms));
  }

  /** Run now (schedules.runNow): the same preconditions, except that a switched-off schedule may still be run by hand. */
  async runNow(id: string): Promise<ScheduleRun> {
    const s = this.d.store.get(id);
    if (!s) throw new ScheduleServiceError("not_found", `Schedule ${id} does not exist`);
    if (this.off()) throw new ScheduleServiceError("bad_request", FEATURE_OFF_MESSAGE);
    if (this.offForProject(s)) throw new ScheduleServiceError("bad_request", PROJECT_OFF_MESSAGE);
    return this.fire(s, this.now(), "manual");
  }

  /** The schedule's chat: made the first time it is needed (its events and questions go there). */
  conversationFor(s: Schedule): string {
    if (s.conversationId && this.d.chats.getConversation(s.conversationId)) return s.conversationId;
    const c = this.d.chats.createConversation(`Schedule: ${s.title}`, s.projectId);
    this.d.store.setConversation(s.id, c.id);
    return c.id;
  }

  /** Publishes schedule.changed in the schedule's chat (audit row schedule_changed). */
  changed(s: Schedule, change: ScheduleChangedPayload["change"]): void {
    if (!this.d.bus) return;
    const conversationId = this.conversationFor(s);
    this.d.bus.publish<ScheduleChangedPayload>({
      conversationId,
      from: SYSTEM,
      type: "schedule.changed",
      payload: { scheduleId: s.id, projectId: s.projectId, title: s.title, change, when: describeWhen(s.when) },
    });
  }

  private target(s: Schedule): string {
    if (s.target.kind === "folder") return this.d.projectFolder(s.projectId) ?? "project folder";
    return s.target.document ?? s.target.host;
  }

  private dueLocal(at: Date): string {
    try {
      return new Intl.DateTimeFormat("en-GB", { timeZone: this.tz(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    } catch {
      return at.toISOString();
    }
  }

  private runEvent(s: Schedule, conversationId: string, run: ScheduleRun, phase: ScheduleRunPayload["phase"], extra: Partial<ScheduleRunPayload> = {}): void {
    this.d.bus?.publish<ScheduleRunPayload>({
      conversationId,
      ...(run.runId ? { runId: run.runId } : {}),
      from: SYSTEM,
      type: "schedule.run",
      payload: { scheduleId: s.id, scheduleRunId: run.id, title: s.title, phase, dueAt: run.dueAt, dueLocal: this.dueLocal(new Date(run.dueAt)), target: this.target(s), ...extra },
    });
  }

  private skip(s: Schedule, dueAt: Date, reason: ScheduleSkipReason, why?: string): ScheduleRun {
    const run = this.d.store.createRun({ scheduleId: s.id, dueAt: dueAt.toISOString(), state: "skipped", skipReason: reason });
    this.runEvent(s, this.conversationFor(s), run, "skipped", { skipReason: reason, state: "skipped" });
    this.log(`Schedules: "${s.title}" skipped (${reason})${why ? `: ${why}` : ""}`);
    return run;
  }

  /** The six preconditions of J.3.4 in order (#6 is checked by fire, with no await after it). */
  private async refusal(s: Schedule, mode: "due" | "missed" | "manual"): Promise<{ reason: ScheduleSkipReason; why?: string } | undefined> {
    // 1. The IT policy, and the schedule is on (a person's Run now may start a switched-off one).
    if (!this.d.policyAllows()) return { reason: "disabled_by_policy", why: "the IT policy turns schedules off" };
    if (!s.enabled && mode !== "manual") return { reason: "disabled_by_policy", why: "the schedule is switched off" };
    // 2. The agent may run unattended.
    if (s.agent) {
      const why = this.d.agentRefusal(s.agent.agentId) ?? (s.agent.accountId ? this.d.accountRefusal?.(s.agent.accountId) : undefined);
      if (why) return { reason: "agent_not_allowed", why };
    }
    // 3. The saved model is still listed by its provider.
    if (s.agent?.model && this.d.modelState) {
      let st: ModelState;
      try {
        st = await this.d.modelState(s.agent);
      } catch {
        st = "unknown";
      }
      if (st !== "listed") return { reason: "model_unavailable", why: st === "missing" ? `${s.agent.model} is no longer listed` : "the model list could not be read" };
    }
    // 4. The project folder.
    if (s.target.kind === "folder") {
      const folder = this.d.projectFolder(s.projectId);
      if (!folder || !(this.d.folderExists ?? existsSync)(folder)) return { reason: "folder_missing", why: folder ? `${folder} is not there` : "the project has no folder" };
    }
    // 5. The host runs and has the document open. We never start a host or open a model.
    if (s.target.kind === "model") {
      let st: HostState;
      try {
        st = this.d.hostState ? await this.d.hostState(s.target.host, s.target.document) : "host_not_running";
      } catch {
        st = "host_not_running";
      }
      if (st !== "ok") return { reason: st, why: st === "document_not_open" ? `${s.target.document} is not open` : `${s.target.host} is not running` };
    }
    return undefined;
  }

  /**
   * One due time of a schedule: a missed one is caught up once or skipped, then the preconditions,
   * then the run starts (not awaited). Returns the run as recorded: `running` or `skipped`.
   */
  async fire(s: Schedule, dueAt: Date, mode: "due" | "missed" | "manual"): Promise<ScheduleRun> {
    if (this.deciding.has(s.id)) return this.skip(s, dueAt, "previous_still_running");
    this.deciding.add(s.id);
    try {
      if (!this.d.policyAllows()) return this.skip(s, dueAt, "disabled_by_policy", "the IT policy turns schedules off");
      if (mode === "missed") {
        const late = this.now().getTime() - dueAt.getTime();
        if (s.catchUp === "skip") return this.skip(s, dueAt, "missed_pc_off", "catch-up is off");
        if (late > CATCH_UP_MS) return this.skip(s, dueAt, "missed_pc_off", `missed by ${Math.round(late / 3_600_000)} h`);
      }
      const no = await this.refusal(s, mode);
      if (no) {
        const run = this.skip(s, dueAt, no.reason, no.why);
        // A feature switch keeps the schedule as it is: it runs again once the switch is on.
        if (no.reason === "agent_not_allowed" && !no.why?.includes(FEATURE_OFF_MESSAGE)) this.switchOff(s, no.why);
        if (no.reason === "model_unavailable" && s.agent?.model && no.why?.includes("no longer listed")) this.askForModel(s, run);
        return run;
      }
      // 6. The previous run of this schedule has ended. No await from here to createRun.
      if (this.d.store.runningRuns(s.id).length || this.going.has(s.id)) return this.skip(s, dueAt, "previous_still_running");
      const run = this.d.store.createRun({ scheduleId: s.id, dueAt: dueAt.toISOString(), state: "running", startedAt: this.now().toISOString() });
      this.begin(s, run);
      return run;
    } finally {
      this.deciding.delete(s.id);
    }
  }

  /** Precondition 2 failed: the schedule is switched off with a notice in its chat. */
  private switchOff(s: Schedule, why?: string): void {
    if (!s.enabled) return;
    const off = this.d.store.setEnabled(s.id, false);
    this.changed(off, "disabled");
    this.log(`Schedules: "${s.title}" was switched off: ${why ?? "its agent may not run on a schedule"}`);
  }

  /** Precondition 3 failed because the model is gone: one question (deduplicated by key) in "Needs you". */
  private askForModel(s: Schedule, run: ScheduleRun): void {
    const model = s.agent!.model!;
    const conversationId = this.conversationFor(s);
    const text = `Model ${model} is gone. Pick another in the schedule "${s.title}".`;
    try {
      const r = this.d.store.fileQuestion({
        scheduleId: s.id,
        scheduleRunId: run.id,
        conversationId,
        key: questionKey({ scheduleId: s.id, text: `model_unavailable ${s.agent!.accountId ?? ""} ${model}` }),
        text,
        choices: [
          { id: "ok", label: "I will pick another model" },
          { id: "mute", label: "Ignore for 7 days", mute: { days: 7 } },
        ],
      });
      if (r.status === "created") {
        this.d.bus?.publish<QuestionAskedPayload>({
          conversationId,
          from: SYSTEM,
          type: "question.asked",
          payload: { questionId: r.question.id, question: text, options: r.question.choices.map((c) => c.label), agentLabel: "Schedules", expiresAt: r.question.expiresAt, durable: true },
        });
      }
    } catch (err) {
      this.log(`Schedules: filing the model question failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Starts the run's work with its wall-clock limit; the run ends done, failed or cancelled. */
  private begin(s: Schedule, run: ScheduleRun): void {
    const conversationId = this.conversationFor(s);
    this.runEvent(s, conversationId, run, "started", { state: "running" });
    const ctl = new AbortController();
    let timedOut = false;
    const limit = this.setT(() => {
      timedOut = true;
      ctl.abort();
    }, s.limits.maxMinutes * 60_000);
    const entry = { ctl, done: Promise.resolve(), stopping: false };
    const work = async () => {
      let result: ScheduleExecutionResult = {};
      let state: ScheduleRun["state"] = "done";
      try {
        if (this.d.executor) result = await this.d.executor({ schedule: s, run, conversationId, signal: ctl.signal });
        state = result.state ?? "done";
      } catch (err) {
        state = "failed";
        this.log(`Schedules: "${s.title}" failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (entry.stopping) state = "cancelled";
      else if (timedOut) state = "failed";
      this.clearT(limit);
      this.going.delete(s.id);
      let ended: ScheduleRun;
      try {
        ended = this.d.store.updateRun(run.id, {
          state,
          ...(result.runId ? { runId: result.runId } : {}),
          ...(result.checks ? { checks: result.checks } : {}),
          ...(result.usage ? { usage: result.usage } : {}),
          endedAt: this.now().toISOString(),
        });
      } catch (err) {
        this.log(`Schedules: recording the end of "${s.title}" failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      this.runEvent(s, conversationId, ended, "ended", {
        state: ended.state,
        ...(ended.checks ? { checks: ended.checks } : {}),
        questions: ended.questions.length,
        ...(ended.usage ? { tokens: ended.usage.tokens } : {}),
      });
      try {
        this.d.onRunEnded?.(s, ended);
      } catch (err) {
        this.log(`Schedules: after-run hook of "${s.title}" failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    this.going.set(s.id, entry);
    entry.done = work();
  }
}
