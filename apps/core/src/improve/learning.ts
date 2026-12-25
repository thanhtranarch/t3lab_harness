/**
 * Post-run learning review (docs/architecture.md 7.6). Off by default (Settings → Learning review).
 *
 * After a run of our own agent (the built-in Assistant or an agent preset) ends, the review starts
 * when the run made at least `minToolCalls` tool calls or its message corrects the previous answer;
 * a thumbs-down on an answer starts it for that run. A background call (the inference queue at
 * background priority) reads the run summary (summarizeRun) and the last turns and may propose one
 * memory and one skill change, through the same proposal paths agents use: nothing is used until
 * the user accepts it. Each review is recorded as a `learning.reviewed` event with its tokens, which
 * Improve → Real use adds up.
 *
 * Never for runs of external agents (ACP, process or A2A): they may run on a person's subscription,
 * and 4.3 rule 6 allows no unattended runs there. Never for delegated runs or pipelines (their chat's
 * run is reviewed), and at most once per run.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_LEARNING_SETTINGS,
  LEARNING_INSTRUCTION,
  LEARNING_LABEL,
  LEARNING_TRANSCRIPT_CHARS,
  LearningSettingsSchema,
  isLocalWhere,
  learningPrompt,
  learningTrigger,
  parseLearningAnswer,
  summarizeRun,
  type Actor,
  type AgentDescriptor,
  type BusEvent,
  type ChatRequest,
  type LearningReviewedPayload,
  type LearningSettings,
  type LearningTrigger,
  type MemoryProposedPayload,
  type MessageCreatedPayload,
  type ProviderAccount,
  type RunStartedPayload,
  type StreamEvent,
} from "@t3lab/protocol";
import type { z } from "zod";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import { HISTORY_EVENT_TYPES, transcript, turnsFromEvents } from "../context/assembly.js";
import { untilAborted } from "../agents/native.js";
import type { MemoryStore } from "../context/memories.js";
import type { SkillProposals } from "../skills/proposals.js";
import type { SkillStore } from "../skills/skills.js";

/** A background review gets this long, then gives the account's slot back. */
export const LEARNING_TIMEOUT_MS = 120_000;

const ME: Actor = { kind: "system", id: "learning", label: LEARNING_LABEL };

/** learning.json in the data folder; memory only in tests. */
export class LearningSettingsStore {
  private data: LearningSettings = { ...DEFAULT_LEARNING_SETTINGS };

  constructor(private readonly file?: string | null) {
    if (!file) return;
    try {
      const saved = LearningSettingsSchema.safeParse({ ...DEFAULT_LEARNING_SETTINGS, ...(JSON.parse(readFileSync(file, "utf8")) as object) });
      if (saved.success) this.data = saved.data;
    } catch {
      // first start: off
    }
  }

  get(): LearningSettings {
    return { ...this.data };
  }

  set(s: z.input<typeof LearningSettingsSchema>): LearningSettings {
    this.data = LearningSettingsSchema.parse(s);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 1));
    }
    return this.get();
  }
}

/** What the review needs from the provider registry: accounts, their models and the queue. */
export interface LearningProviders {
  list(): ProviderAccount[];
  account(accountId: string): ProviderAccount | undefined;
  get(accountId: string): { listModels(): Promise<{ id: string }[]> } | undefined;
  chat(accountId: string, req: ChatRequest, priority: "background"): AsyncIterable<StreamEvent>;
}

export interface LearningDeps {
  store: Store;
  bus: EventBus;
  providers: LearningProviders;
  /** The kind of an agent ("native" for the Assistant and presets); undefined for an unknown one. */
  agentKind: (agentId: string) => AgentDescriptor["kind"] | undefined;
  memories: MemoryStore;
  proposals: SkillProposals;
  skills: SkillStore;
  settings: LearningSettingsStore;
  /** False while the IT policy turns learning off (FT10): no run is reviewed. */
  allowed?: () => boolean;
  /** The helper slot's model (LM19, LM23), when one is set and its server lists it. */
  helper?: () => Promise<{ accountId: string; model: string } | undefined>;
}

/** Why a run is not reviewed, or undefined when it may be. */
export function notReviewable(started: BusEvent<RunStartedPayload> | undefined, agentKind: (id: string) => AgentDescriptor["kind"] | undefined): string | undefined {
  if (!started) return "no run";
  const p = started.payload;
  if (p.parent) return "a delegated run (its chat's run is reviewed)";
  if (p.coordinator || p.orchestration) return "a pipeline, parallel run or group chat";
  // An external agent may run on a person's subscription: no unattended runs there (4.3 rule 6).
  if (p.agentId && agentKind(p.agentId) !== "native") return "an external agent's run";
  return undefined;
}

export class LearningReview {
  private readonly done = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private stop?: () => void;

  constructor(private readonly d: LearningDeps) {}

  settings(): LearningSettings {
    return this.d.settings.get();
  }

  set(s: z.input<typeof LearningSettingsSchema>): LearningSettings {
    return this.d.settings.set(s);
  }

  /** Listens for finished runs. */
  start(): this {
    this.stop ??= this.d.bus.subscribeAll((e) => {
      if (e.type !== "run.finished" || !e.runId) return;
      const runId = e.runId;
      // After the run's own listeners: the end event is stored already.
      queueMicrotask(() => void this.afterRun(runId));
    });
    return this;
  }

  close(): void {
    this.stop?.();
    this.stop = undefined;
  }

  /** Resolves when the reviews started so far have ended (tests). */
  idle(): Promise<void> {
    return this.chain.then(() => {});
  }

  /** A run ended: review it when a trigger applies. */
  afterRun(runId: string): Promise<LearningReviewedPayload | undefined> | undefined {
    const s = this.settings();
    if (!s.enabled) return undefined;
    const events = this.d.store.runEvents(runId);
    const started = events.find((e) => e.type === "run.started") as BusEvent<RunStartedPayload> | undefined;
    if (notReviewable(started, this.d.agentKind) || !events.some((e) => e.type === "run.finished")) return undefined;
    const summary = summarizeRun(events, { runId });
    const userText = this.userText(events);
    const conv = started!.conversationId;
    const earlier = this.d.store.events(conv, 0, ["message.created"]).some((e) => e.seq < started!.seq && (e.payload as MessageCreatedPayload).role === "assistant");
    const trigger = learningTrigger(s, { toolCalls: summary?.tools.calls ?? 0, userText, hadEarlierAnswer: earlier });
    return trigger ? this.queue(runId, trigger) : undefined;
  }

  /** A thumbs-down on a run's answer (autoModel.feedback). */
  onVote(runId: string, vote: "up" | "down" | null): Promise<LearningReviewedPayload | undefined> | undefined {
    const s = this.settings();
    if (vote !== "down" || !s.enabled || !s.onThumbsDown) return undefined;
    const started = this.d.store.runEvents(runId).find((e) => e.type === "run.started") as BusEvent<RunStartedPayload> | undefined;
    if (notReviewable(started, this.d.agentKind)) return undefined;
    return this.queue(runId, "thumbs_down");
  }

  /** One review at a time, behind the ones already waiting; each run once. */
  private queue(runId: string, trigger: LearningTrigger): Promise<LearningReviewedPayload | undefined> | undefined {
    if (this.d.allowed?.() === false || this.done.has(runId) || this.reviewedBefore(runId)) return undefined;
    this.done.add(runId);
    const next = this.chain.then(() => this.review(runId, trigger)).catch((err: unknown) => {
      console.error(`[learning] review of ${runId} failed: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    });
    this.chain = next;
    return next;
  }

  private reviewedBefore(runId: string): boolean {
    const started = this.d.store.runEvents(runId).find((e) => e.type === "run.started");
    if (!started) return false;
    return this.d.store.events(started.conversationId, 0, ["learning.reviewed"]).some((e) => (e.payload as LearningReviewedPayload).reviewedRunId === runId);
  }

  private userText(events: BusEvent[]): string {
    const m = events.find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "user");
    return m ? (m.payload as MessageCreatedPayload).text : "";
  }

  /**
   * The model that reviews: the one set in Settings; else the helper slot's model (LM23); else the first
   * model of a local server (this PC or the LAN), from its live list; else the run's own model. Never a
   * fixed model id.
   */
  async pickModel(run: RunStartedPayload): Promise<{ accountId: string; model: string } | undefined> {
    const s = this.settings();
    if (s.model && this.d.providers.account(s.model.accountId)) return s.model;
    const helper = await this.helperModel();
    if (helper) return { accountId: helper.accountId, model: helper.model };
    for (const a of this.d.providers.list()) {
      if (a.kind === "mock" || !isLocalWhere(a.where)) continue;
      try {
        const models = (await this.d.providers.get(a.id)?.listModels()) ?? [];
        const m = models.find((x) => !/embed/i.test(x.id));
        if (m) return { accountId: a.id, model: m.id };
      } catch {
        // a local server that is not running: try the next one
      }
    }
    return run.accountId && run.model && this.d.providers.account(run.accountId) ? { accountId: run.accountId, model: run.model } : undefined;
  }

  /** The helper slot's model and whether it runs on this PC or the LAN (no cost); Settings offers the review when it does. */
  async helperModel(): Promise<{ accountId: string; model: string; local: boolean } | undefined> {
    const h = await this.d.helper?.().catch(() => undefined);
    const a = h ? this.d.providers.account(h.accountId) : undefined;
    if (!h || !a || a.kind === "mock") return undefined;
    return { accountId: h.accountId, model: h.model, local: isLocalWhere(a.where) };
  }

  /** Runs one review now (also called by tests). */
  async review(runId: string, trigger: LearningTrigger): Promise<LearningReviewedPayload | undefined> {
    const events = this.d.store.runEvents(runId);
    const started = events.find((e) => e.type === "run.started") as BusEvent<RunStartedPayload> | undefined;
    if (!started || notReviewable(started, this.d.agentKind)) return undefined;
    const pick = await this.pickModel(started.payload);
    if (!pick) return undefined;
    const conversationId = started.conversationId;
    const projectId = this.d.store.getConversation(conversationId)?.projectId ?? null;
    const user = events.find((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "user");
    const userText = user ? (user.payload as MessageCreatedPayload).text : "";
    const messageId = user ? (user.payload as MessageCreatedPayload).messageId : "";
    // The last turns up to this run's end: the previous answer, the user's message, what the run did.
    const end = events.find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
    const history = this.d.store.events(conversationId, 0, HISTORY_EVENT_TYPES).filter((e) => !end || e.seq <= end.seq);
    const turns = turnsFromEvents(history, 0).slice(-3);
    const prompt = learningPrompt({
      trigger, summary: summarizeRun(events, { runId }), transcript: transcript(turns, LEARNING_TRANSCRIPT_CHARS), userText,
      skills: this.d.skills.list(projectId ?? undefined).map((s) => `${s.slug}: ${(s.description || s.name).replace(/\s+/g, " ").slice(0, 120)}`),
    });
    // A review must not hold the account's slot (the only one of a local server) for ever.
    const signal = AbortSignal.timeout(LEARNING_TIMEOUT_MS);
    const req: ChatRequest = { model: pick.model, messages: [{ role: "system", parts: [{ type: "text", text: LEARNING_INSTRUCTION }] }, { role: "user", parts: [{ type: "text", text: prompt }] }], signal };
    let text = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let failed: string | undefined;
    try {
      for await (const ev of untilAborted(this.d.providers.chat(pick.accountId, req, "background"), signal)) {
        if (ev.type === "text_delta") text += ev.text;
        else if (ev.type === "usage") {
          inputTokens += ev.inputTokens;
          outputTokens += ev.outputTokens;
        } else if (ev.type === "error") failed = ev.message;
      }
    } catch (err) {
      failed = err instanceof Error ? err.message : String(err);
    }
    if (signal.aborted && !failed) failed = `no answer within ${LEARNING_TIMEOUT_MS / 1000} s`;
    const answer = failed ? {} : parseLearningAnswer(text);
    const notes: string[] = failed ? [`the model failed: ${failed.slice(0, 200)}`] : [];
    let memoryId: string | undefined;
    let skillProposalId: string | undefined;
    if (answer.memory && this.d.memories) {
      const mem = this.d.memories.create({ projectId, kind: answer.memory.kind, body: answer.memory.body, status: "proposed", ...(messageId ? { source: { conversationId, messageId } } : {}) });
      memoryId = mem.id;
      this.d.bus.publish<MemoryProposedPayload>({ conversationId, type: "memory.proposed", from: ME, to: { kind: "memory", id: mem.id }, payload: { memory: mem, agentLabel: LEARNING_LABEL } });
    }
    if (answer.skill) {
      try {
        const p = this.d.proposals.propose({
          action: answer.skill.action, slug: answer.skill.slug,
          ...(answer.skill.action === "create" ? { content: answer.skill.content } : { patch: { old: answer.skill.old, new: answer.skill.new } }),
          ...(answer.reason ? { reason: answer.reason } : {}),
          projectId, agentLabel: LEARNING_LABEL, from: ME, runKey: runId, afterRun: true,
          ...(messageId ? { source: { conversationId, messageId, runId } } : {}),
        });
        skillProposalId = p.id;
      } catch (err) {
        notes.push(`skill not proposed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!failed && !memoryId && !skillProposalId && !notes.length) notes.push("nothing to propose");
    const payload: LearningReviewedPayload = {
      reviewedRunId: runId, trigger, accountId: pick.accountId, model: pick.model, inputTokens, outputTokens,
      ...(isLocalWhere(this.d.providers.account(pick.accountId)?.where) ? { local: true } : {}),
      ...(memoryId ? { memoryId } : {}), ...(skillProposalId ? { skillProposalId } : {}), ...(notes.length ? { note: notes.join("; ").slice(0, 500) } : {}),
    };
    // In the run's chat, after the run: not part of the run's own events.
    this.d.bus.publish<LearningReviewedPayload>({ conversationId, type: "learning.reviewed", from: ME, payload });
    return payload;
  }
}
