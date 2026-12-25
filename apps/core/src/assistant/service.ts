/**
 * The assistant in the Core (roadmap/ab-bim-assistant.md AB.5, cards BA05–BA07): reads the project
 * folder on a timer and the Core's own sources (issues, scheduled-check results, questions, applied
 * change sets), turns each new source item into one signal, sorts it by rules, puts it on a card
 * (a new one, or the card it belongs to), and answers the `assistant.*` RPCs.
 *
 * Read-only towards everything outside its own tables: it never writes the project folder, an issue
 * or a model, never sends a message and never calls a model. Text from sources is data.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  buildZoneMap, holdsPeoplesWords, instructionLike, sourceFamily,
  DEFAULT_BRIEF_SETTINGS, HHMM_RE, briefDue, briefPush, buildBrief, inQuietHours, instantPushWorthy, zoneDigest, type Brief, type BriefSettings, type DigestRow, type PushPayload,
  answerQuestion, answerText, type AskAnswer,
  answerLine, findContext, matchSpecs, missingInfo, questionDraft, replyDraft, submittalDraft, updateToTask, whoToAsk, type ReplyDraft, type ContextItem, type SpecMatch,
  DEFAULT_WEEK_SETTINGS, assignDraft, fridayWrap, mondayPlan, nudgeDraft, parseAssign, planText, shiftDate, teamLanes, waitingOn, weekStart, wrapReportText, zoneLabel, type AssignPreview, type WeekSettings,
  CALENDAR_DAYS, calendarStrip, chatMessageKind, messageKey, parseQuickAdd, parseWhatsAppExport, clockText, fold, parseTranscriptText, parseVtt, peopleToAssign, snoozeUntil, type SnoozePreset, type TaskCard,
  addSignalToCard, editCard, keepUserEdits, type CardEdit, applyCardAction, clusterKeys, findPhrase, fitDiscipline, foldWithMap, indexZones, isOpen, makeSignal, parseZones, shouldReopen, validateCard,
  type Card, type CardAction, type Guess, type ZoneIndex,
} from "@t3lab/assistant-core";
import type { AssistantAddSource, AssistantAssignPreview, AssistantCalendarDay, AssistantSnoozePreset, AssistantWaitingItem } from "@t3lab/protocol";
import { mcpSourceRows, readMcpTasks, type McpSourceRow, type McpToolsLike } from "./mcpSource.js";
import { parseDocsLink, readAccVersions, type AccDocsLike, type AccFolder } from "./accSource.js";
import { readRegister, type RegisterMap } from "./excelSource.js";
import { contextCandidates, peopleEvidence, specSources } from "./projectKnowledge.js";
import { allowedEndpoint, makeVapidKeys, sendPush, type PushFetch, type PushSubscription, type VapidKeys } from "./push.js";

interface StoredPushSub {
  deviceId: string;
  sub: PushSubscription;
  lang: "en" | "vi";
  at: string;
}
import { DEFAULT_ASSISTANT_SETTINGS, FEATURE_OFF_MESSAGE, FEATURE_SOURCE_FAMILIES, ISSUE_DESCRIPTION_MAX, ISSUE_DISCIPLINE_RE, POLICY_OFF_MESSAGE, type FeatureId, type FeatureSourceFamily, PROJECT_FILE_DIR, PROJECT_FILE_MAX_BYTES, PROJECT_FILE_NAME, offInProject, type AssistantChange, type AssistantInboxItem, type AssistantSettings, type AssistantSourceRow, type AssistantTaskCard, type AssistantScanResult, type AssistantZone, type ChangeSetEventPayload, type Issue, type NamingRule, type Question, type Schedule, type ScheduleRun } from "@t3lab/protocol";
import { monotonicFactory } from "ulid";

// Increasing ids, also within one millisecond: a card id breaks ties in the order, so the card made first stays first.
const ulid = monotonicFactory();
import type { EventBus } from "../bus/bus.js";
import { docxText } from "../composer/office.js";
import { asksForWork, buildCard, allWorkClosed, bySource, closeBySource, closedItems, sourceLabel } from "./cards.js";
import { classify, toGuess, type ClassifyResult } from "./classify.js";
import { findCluster } from "./cluster.js";
import { HELPER_CARDS_PER_SCAN, HELPER_SORT_SYSTEM, HELPER_TIMEOUT_MS, helperGuess, helperSortPrompt, parseHelperSort, type AssistantHelper } from "./helperSort.js";
import { featuresOffIn } from "../projects/projectFile.js";
import { fileSignal, scanProjectFolder, type FolderScanOptions } from "./folderSource.js";
import { changeSetSignal, checkRunSignals, issueSignals, questionSignals, type SignalDraft } from "./localSources.js";
import { localDate, rankToday } from "./rank.js";
import type { AssistantStore, SignalHints, StoredSignal } from "./store.js";

export class AssistantError extends Error {
  constructor(readonly code: "not_found" | "bad_request" | "forbidden", message: string) {
    super(message);
  }
}

export interface AssistantProject {
  id: string;
  rootFolder: string | null;
}

export interface AssistantServiceDeps {
  store: AssistantStore;
  projects: { get(id: string): AssistantProject | undefined; list(): AssistantProject[] };
  issues?: { list(projectId: string): Issue[]; add?(projectId: string, drafts: Omit<Issue, "id" | "createdAt" | "projectId">[]): Issue[]; update?(projectId: string, id: string, patch: { status: "resolved" }): unknown };
  schedules?: { list(filter: { projectId?: string }): Schedule[]; runs(scheduleId: string, limit?: number): ScheduleRun[]; listQuestions(filter: { projectId?: string }): Question[] };
  /** Applied change sets arrive as bus events; `chats` names their project and chat. */
  bus?: EventBus;
  chats?: { getConversation(id: string): { projectId: string | null; title: string } | undefined };
  /** The project's zones; default: the `zones` block of the project file in the project folder. */
  zones?: (projectId: string) => ZoneIndex | undefined;
  /** The Outlook source (BA13): new mail and meetings of a project, read only while the user turned it on. */
  outlook?: { drafts(projectId: string, signal?: AbortSignal, allowed?: (family: "outlook" | "teams" | "planner") => boolean): Promise<SignalDraft[]> };
  /** The project file's sheet naming rule. */
  sheetNaming?: (projectId: string) => NamingRule | undefined;
  /** The IT policy (AB.9, BA15): the assistant on or off, and which source families it may read. Default: all on. */
  policy?: { assistant(): boolean; source(family: string): boolean; cloud(): boolean; push?(): boolean };
  /** Records that the user turned the assistant on or off in its own settings (FT03); features.set records its own changes. */
  auditSwitch?: (from: boolean, to: boolean) => void;
  /** Posts a Web Push (BA20); default the Core's fetch. Tests give a fake. */
  pushFetch?: PushFetch;
  /** MCP servers as task sources (BA22): the tool registry. */
  mcpTools?: McpToolsLike;
  /** Autodesk Docs folders (BA24): the APS client, when signed in. */
  accDocs?: AccDocsLike;
  /** The helper slot's model (BA16, LM19): sorts the cards the rules left unsorted. */
  helper?: () => Promise<AssistantHelper | undefined>;
  now?: () => Date;
  /** How often the timer reads every project. Default 15 minutes. */
  scanEveryMs?: number;
  /** The first timed read after start. Default 2 minutes. */
  firstScanAfterMs?: number;
  folder?: Omit<FolderScanOptions, "signal" | "now">;
  log?: (line: string) => void;
}

export const ASSISTANT_SCAN_EVERY_MS = 15 * 60_000;

/** Runs of a schedule read per scan (newest first). */
const RUNS_PER_SCHEDULE = 20;

/**
 * The zones block of a project file (`.t3lab/project.json` in the folder), read and checked with
 * assistant-core `parseZones`. Undefined when there is no file, no block, or the block has errors.
 */
export function zonesFromProjectFile(folder: string): ZoneIndex | undefined {
  const path = join(folder, PROJECT_FILE_DIR, PROJECT_FILE_NAME);
  try {
    if (statSync(path).size > PROJECT_FILE_MAX_BYTES) return undefined;
    const raw = JSON.parse(readFileSync(path, "utf8")) as { zones?: unknown };
    const parsed = parseZones(raw?.zones);
    return parsed.ok && parsed.zones.tree.length + parsed.zones.disciplines.length > 0 ? indexZones(parsed.zones) : undefined;
  } catch {
    return undefined;
  }
}

export class AssistantService {
  private readonly listeners = new Set<(c: AssistantChange) => void>();
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout; brief?: NodeJS.Timeout } = {};
  /** The timers that run now: reading and the brief, or only the retention clean-up; undefined before start() and after stop(). */
  private mode: "on" | "off" | undefined;
  private running: Promise<AssistantScanResult> | undefined;
  private abort: AbortController | undefined;
  private busOff: (() => void) | undefined;
  private switches: ((id: FeatureId) => boolean) | undefined;
  private readonly zoneCache = new Map<string, { mtimeMs: number; index: ZoneIndex | undefined }>();
  /** Cards the helper was asked about, with their signal count then: asked again only when new signals came. */
  private readonly helperAsked = new Map<string, number>();

  constructor(private readonly d: AssistantServiceDeps) {
    this.busOff = d.bus?.subscribeAll((e) => {
      if (e.type !== "changeset.applied") return;
      try {
        const cs = (e.payload as ChangeSetEventPayload).changeSet;
        const chat = d.chats?.getConversation(cs.conversationId);
        const draft = changeSetSignal(chat?.projectId ?? null, cs, chat?.title ? { chatTitle: chat.title } : {});
        if (draft) this.ingest([draft]);
      } catch (err) {
        this.log(`change set signal failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private log(line: string): void {
    this.d.log?.(`[assistant] ${line}`);
  }

  // ------------------------------------------------------------------ Timer

  /** Starts the timers (unref'd: they never keep the Core alive). */
  start(): this {
    this.setTimers(this.isOn() ? "on" : "off");
    return this;
  }

  /**
   * Called after the user's switch or the IT policy changed (FT03). Off ends a scan that is going and stops
   * the scan and brief timers; the retention clean-up goes on, because it is a privacy promise. On starts them again.
   */
  applySwitch(): void {
    const mode = this.isOn() ? "on" : "off";
    if (mode === "off") this.abort?.abort();
    if (this.mode && this.mode !== mode) this.setTimers(mode);
  }

  private clearTimers(): void {
    clearTimeout(this.timers.first);
    clearInterval(this.timers.every);
    clearInterval(this.timers.brief);
    this.timers = {};
    this.mode = undefined;
  }

  private setTimers(mode: "on" | "off"): void {
    this.clearTimers();
    this.mode = mode;
    const every = this.d.scanEveryMs ?? ASSISTANT_SCAN_EVERY_MS;
    // A scan empties old excerpts itself; while off, that is all the tick does.
    const work = mode === "on" ? () => this.scan() : async () => this.expire();
    const tick = () => void work().catch((err) => this.log(`${mode === "on" ? "scan" : "clean-up"} failed: ${err instanceof Error ? err.message : String(err)}`));
    this.timers.first = setTimeout(tick, this.d.firstScanAfterMs ?? 2 * 60_000);
    this.timers.first.unref?.();
    this.timers.every = setInterval(tick, every);
    this.timers.every.unref?.();
    if (mode === "off") return;
    // The morning brief (BA17, BA44): checked once a minute.
    this.timers.brief = setInterval(() => void this.tickBrief().catch((err) => this.log(`brief failed: ${err instanceof Error ? err.message : String(err)}`)), 60_000);
    this.timers.brief.unref?.();
  }

  async stop(): Promise<void> {
    this.clearTimers();
    this.busOff?.();
    this.busOff = undefined;
    this.abort?.abort();
    await this.running?.catch(() => undefined);
  }

  /** Called with the project and card ids each time cards change (the `assistant` push). */
  watch(cb: (c: AssistantChange) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(c: AssistantChange): void {
    if (!c.cardIds.length) return;
    for (const l of this.listeners) {
      try {
        l(c);
      } catch (err) {
        this.log(`listener failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // ------------------------------------------------------------------ Context

  /** The project's zones (cached by the project file's time). */
  zonesFor(projectId: string | null): ZoneIndex | undefined {
    if (!projectId) return undefined;
    if (this.d.zones) return this.d.zones(projectId);
    const folder = this.d.projects.get(projectId)?.rootFolder;
    if (!folder) return undefined;
    let mtimeMs = -1;
    try {
      mtimeMs = statSync(join(folder, PROJECT_FILE_DIR, PROJECT_FILE_NAME)).mtimeMs;
    } catch {
      // no project file
    }
    const hit = this.zoneCache.get(projectId);
    if (hit && hit.mtimeMs === mtimeMs) return hit.index;
    const index = mtimeMs < 0 ? undefined : zonesFromProjectFile(folder);
    this.zoneCache.set(projectId, { mtimeMs, index });
    return index;
  }

  /** The feature switches (FT07, FT08): the server gives them; without them every part and source is on. */
  useSwitches(on: (id: FeatureId) => boolean): void {
    this.switches = on;
  }

  /** Whether a part of the assistant is on; with a project, also not off in its project file (FT11). */
  partOn(id: FeatureId, projectId?: string | null): boolean {
    return (this.switches?.(id) ?? true) && !this.offHere(projectId, id);
  }

  private offHere(projectId: string | null | undefined, id: FeatureId = "assistant"): boolean {
    return !!projectId && offInProject(id, featuresOffIn(this.d.projects.get(projectId)?.rootFolder));
  }

  private mustHere(projectId: string | null, id: FeatureId = "assistant"): void {
    if (this.offHere(projectId, id)) throw new AssistantError("forbidden", "Turned off for this project.");
  }

  private classifyOne(projectId: string | null, signal: { title: string; excerpt: string }, hints: SignalHints): ClassifyResult {
    const zones = this.zonesFor(projectId);
    const naming = projectId ? this.d.sheetNaming?.(projectId) : undefined;
    return classify(
      {
        title: signal.title,
        excerpt: signal.excerpt,
        ...(hints.path ? { path: hints.path } : {}),
        ...(hints.issue ? { issue: { ...(hints.issue.discipline ? { discipline: hints.issue.discipline } : {}), ...(hints.issue.level ? { level: hints.issue.level } : {}) } } : {}),
      },
      { ...(zones ? { zones } : {}), ...(projectId ? { aliases: this.d.store.aliases(projectId) } : {}), ...(naming ? { sheetNaming: naming } : {}) },
    );
  }

  // ------------------------------------------------------------------ Ingest

  /**
   * Stores new signals, sorts them and puts each on its card. A source item already stored is
   * skipped. Returns how many signals were new and which cards changed. `scanned`: read by a scan that
   * began while the assistant was on; they are kept when the user turned it off meanwhile, because the
   * scan has noted those files as seen and would not report them again.
   */
  ingest(drafts: readonly SignalDraft[], o: { scanned?: boolean } = {}): { signals: number; cardIds: string[] } {
    const byProject = new Map<string | null, Set<string>>();
    let n = 0;
    if (!this.isOn() && (!o.scanned || this.policyOff())) return { signals: 0, cardIds: [] };
    const read = new Map<string, number>();
    for (const raw of drafts) {
      if (!this.sourceAllowed(raw.input.source, raw.input.projectId)) continue;
      if (this.d.store.hasSignal(raw.input.source, raw.input.externalId)) continue;
      // A completed To Do or Planner task is news only for a card that holds it (TK15): it never makes one.
      if (raw.input.source === "planner" && raw.hints.event === "closed" && !(this.partOn("assistant.closeAtSource", raw.input.projectId) && this.d.store.cardIdsByKeys(clusterKeys(raw.input)).length)) continue;
      // Text that reads like an order to an AI stays data; the card only says so (BA15).
      const flags = instructionLike(`${raw.input.title}\n${raw.input.excerpt ?? ""}`);
      const d: SignalDraft = flags.length ? { input: raw.input, hints: { ...raw.hints, instructionLike: flags } } : raw;
      const cls = this.classifyOne(d.input.projectId, { title: d.input.title, excerpt: d.input.excerpt ?? "" }, d.hints);
      const made = makeSignal({
        ...d.input,
        id: `sig_${ulid()}`,
        zoneGuess: cls.zones.slice(0, 3).map(toGuess),
        disciplineGuess: cls.disciplines.slice(0, 3).map(toGuess),
        ...(cls.package ? { packageGuess: toGuess(cls.package) } : {}),
      });
      if (!made.ok) {
        this.log(`signal from ${d.input.source} refused: ${made.errors.join("; ")}`);
        continue;
      }
      const placed = this.d.store.tx(() => {
        if (!this.d.store.insertSignal(made.signal, d.hints)) return undefined;
        return this.place({ signal: made.signal, hints: d.hints, cardId: null });
      });
      if (!placed) continue;
      const cardId = placed.id;
      if (placed.created) this.d.store.audit("assistant_card_created", made.signal.projectId, `${placed.kind} from ${sourceFamily(made.signal.source)}`, cardId);
      const key = `${made.signal.projectId ?? ""}\u0000${sourceFamily(made.signal.source)}`;
      read.set(key, (read.get(key) ?? 0) + 1);
      n++;
      const set = byProject.get(made.signal.projectId) ?? new Set<string>();
      set.add(cardId);
      byProject.set(made.signal.projectId, set);
    }
    for (const [key, count] of read) {
      const [projectId, family] = key.split("\u0000");
      this.d.store.audit("assistant_source_read", projectId || null, `${count} new item${count === 1 ? "" : "s"} from ${family}`);
    }
    for (const [projectId, ids] of byProject) this.emit({ projectId, cardIds: [...ids], reason: "signals" });
    const cardIds = [...byProject.values()].flatMap((s) => [...s]);
    if (cardIds.length && this.isOn()) void this.instantPush(cardIds).catch((err) => this.log(`push failed: ${err instanceof Error ? err.message : String(err)}`));
    return { signals: n, cardIds };
  }

  /** Puts a stored signal on its card (found by the cluster rules, or new) and builds the card again. */
  private place(s: StoredSignal): { id: string; created: boolean; kind: Card["kind"] } {
    const st = this.d.store;
    const match = findCluster(s.signal, { cardsByKeys: (k) => st.cardIdsByKeys(k), cardsSince: (p, since) => st.cardsSince(p, since) });
    const prev = match ? (st.getCard(match.cardId) ?? undefined) : undefined;
    const id = prev?.id ?? `card_${ulid()}`;
    st.setSignalCard(s.signal.id, id);
    const at = this.now().toISOString();
    let card = this.build(st.signalsOfCard(id), prev, { id, now: at, ...this.zonesOpt(s.signal.projectId) });
    // A dismissed card stays dismissed for its cluster unless a deadline or a decision arrives; a done task opens again when new work is asked for.
    if (prev && card.kind === "task" && (shouldReopen(card, s.signal) || (card.state === "done" && asksForWork(s)))) {
      const r = applyCardAction(card, { type: "reopen" }, at);
      if (r.ok) card = bySource(r.card);
    }
    const errors = validateCard(card);
    if (errors.length) this.log(`card ${id}: ${errors.join("; ")}`);
    st.saveCard(card);
    st.addCardKeys(id, clusterKeys(s.signal));
    return { id, created: !prev, kind: card.kind };
  }

  /** The card built from its signals, with the title and due date the person set kept (TK12). */
  private build(signals: Parameters<typeof buildCard>[0], prev: Card | undefined, o: Parameters<typeof buildCard>[2]): Card {
    return keepUserEdits(prev, buildCard(signals, prev, o));
  }

  private zonesOpt(projectId: string | null): { zones?: ZoneIndex } {
    const z = this.zonesFor(projectId);
    return z ? { zones: z } : {};
  }

  // ------------------------------------------------------------------ Scan

  /**
   * Reads the project folder (changed files) and the local sources of one project, or of every
   * project. A scan already running is waited for, then this one runs.
   */
  async scan(projectId?: string): Promise<AssistantScanResult> {
    while (this.running) await this.running.catch(() => undefined);
    const ctl = new AbortController();
    this.abort = ctl;
    const p = this.scanNow(projectId, ctl.signal);
    this.running = p;
    try {
      return await p;
    } finally {
      if (this.running === p) this.running = undefined;
      if (this.abort === ctl) this.abort = undefined;
    }
  }

  private async scanNow(projectId: string | undefined, signal: AbortSignal): Promise<AssistantScanResult> {
    if (!this.isOn()) return { projects: 0, signals: 0, cards: 0, baselines: 0 };
    this.expire();
    const projects = projectId ? [this.d.projects.get(projectId)].filter((p): p is AssistantProject => !!p) : this.d.projects.list();
    if (projectId && !projects.length) throw new AssistantError("not_found", "Project not found");
    const out: AssistantScanResult = { projects: 0, signals: 0, cards: 0, baselines: 0 };
    const cards = new Set<string>();
    for (const p of projects) {
      if (signal.aborted) break;
      if (this.offHere(p.id)) continue;
      const st = this.d.store;
      const first = !st.scanInfo(p.id);
      const drafts: SignalDraft[] = [];
      const at = this.now().toISOString();
      // A folder that is switched off is not listed: the files seen stay, so what changed meanwhile comes when it is on again.
      if (p.rootFolder && this.sourceAllowed("folder", p.id) && existsSync(p.rootFolder)) {
        const r = await scanProjectFolder(st, p.id, p.rootFolder, { ...(this.d.folder ?? {}), signal, now: at });
        if (r.baseline) out.baselines++;
        drafts.push(...r.changes.map((c) => fileSignal(p.id, c)));
      } else if (first) {
        st.setScanned(p.id, "", at);
      }
      drafts.push(...this.localDrafts(p.id, first));
      if (!signal.aborted && this.hasTaskSources(p.id)) {
        try {
          const r = await this.taskSourceDrafts(p.id);
          drafts.push(...r.drafts);
          for (const n of r.notes) this.log(`task source: ${n}`);
        } catch (err) {
          this.log(`task sources read failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (this.d.outlook && !signal.aborted) {
        try {
          drafts.push(...(await this.d.outlook.drafts(p.id, signal, (family) => this.sourceAllowed(family, p.id))));
        } catch (err) {
          this.log(`outlook read failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const r = this.ingest(drafts, { scanned: true });
      out.projects++;
      out.signals += r.signals;
      for (const id of r.cardIds) cards.add(id);
      for (const id of this.closeAtSource(p.id, drafts)) cards.add(id);
      if (this.d.helper && !signal.aborted) {
        try {
          for (const id of (await this.sortWithHelper(p.id, signal)).cardIds) cards.add(id);
        } catch (err) {
          this.log(`helper sort failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    out.cards = cards.size;
    return out;
  }

  /**
   * TK15: the open task cards whose every work item what was just read reports closed go to Done.
   * A missing item, a list that is not picked and a failed read report nothing, so they close nothing.
   */
  private closeAtSource(projectId: string, drafts: readonly SignalDraft[]): string[] {
    if (!this.isOn() || !this.partOn("assistant.closeAtSource", projectId)) return [];
    const closed = closedItems(drafts.filter((d) => this.sourceAllowed(d.input.source, projectId)));
    if (!closed.size) return [];
    const st = this.d.store;
    const at = this.now().toISOString();
    const ids: string[] = [];
    for (const card of st.cards(projectId)) {
      const next = allWorkClosed(st.signalsOfCard(card.id), closed) ? closeBySource(card, at) : undefined;
      if (!next) continue;
      st.saveCard(next);
      st.audit("assistant_card_state", projectId, "closed at source", card.id);
      ids.push(card.id);
    }
    if (ids.length) this.emit({ projectId, cardIds: ids, reason: "state" });
    return ids;
  }

  /** Signals from the issues, scheduled runs and questions of a project. */
  private localDrafts(projectId: string, baseline: boolean): SignalDraft[] {
    const out: SignalDraft[] = [];
    for (const issue of this.d.issues?.list(projectId) ?? []) out.push(...issueSignals(projectId, issue, { baseline }));
    const s = this.d.schedules;
    if (s) {
      const schedules = s.list({ projectId });
      const titles = new Map(schedules.map((x) => [x.id, x.title]));
      for (const sc of schedules) out.push(...checkRunSignals(projectId, sc, s.runs(sc.id, RUNS_PER_SCHEDULE), { baseline }));
      for (const q of s.listQuestions({ projectId })) {
        const title = titles.get(q.source.scheduleId);
        out.push(...questionSignals(projectId, q, { baseline, ...(title ? { scheduleTitle: title } : {}) }));
      }
    }
    return out;
  }

  /**
   * BA16: the open cards of a project that the rules left without a zone or discipline go to the
   * helper model, at most HELPER_CARDS_PER_SCAN a scan. A local helper runs without asking; a cloud
   * one only with the user's "cloud" switch and the IT policy (no call at all otherwise). The answer
   * must name a zone of the project and a discipline it lists; it goes on the card's main signal
   * with `by: local | cloud`, and a person's choice still wins.
   */
  async sortWithHelper(projectId: string, signal?: AbortSignal): Promise<{ asked: number; sorted: number; cardIds: string[]; skipped?: "off" | "no_zones" | "no_helper" | "cloud_not_allowed" }> {
    const none = { asked: 0, sorted: 0, cardIds: [] as string[] };
    if (!this.isOn() || !this.d.helper || this.offHere(projectId)) return { ...none, skipped: "off" };
    const zones = this.zonesFor(projectId);
    if (!zones || (!zones.entries.length && !zones.zones.disciplines.length)) return { ...none, skipped: "no_zones" };
    const st = this.d.store;
    const todo = st.cards(projectId).filter((c) => {
      const need = (!c.zone && zones.entries.length > 0) || (!c.discipline && zones.zones.disciplines.length > 0);
      return need && this.helperAsked.get(c.id) !== c.signalIds.length;
    }).slice(0, HELPER_CARDS_PER_SCAN);
    if (!todo.length) return none;
    const helper = await this.d.helper().catch(() => undefined);
    if (!helper) return { ...none, skipped: "no_helper" };
    if (!helper.local && !(this.settings().cloud && !this.policyCloudOff())) return { ...none, skipped: "cloud_not_allowed" };
    let asked = 0;
    const ids: string[] = [];
    for (const card of todo) {
      if (signal?.aborted) break;
      const signals = st.signalsOfCard(card.id);
      if (!signals.length) continue;
      const need = { zone: !card.zone && zones.entries.length > 0, discipline: !card.discipline && zones.zones.disciplines.length > 0 };
      const text = signals.slice(0, 3).map((s) => [s.signal.title, s.signal.excerpt, s.hints.path ?? ""].filter(Boolean).join("\n")).join("\n---\n");
      this.helperAsked.set(card.id, card.signalIds.length);
      asked++;
      let answer: string;
      try {
        const timeout = AbortSignal.timeout(HELPER_TIMEOUT_MS);
        answer = await helper.complete(HELPER_SORT_SYSTEM, helperSortPrompt(zones, text, need), signal ? AbortSignal.any([signal, timeout]) : timeout);
      } catch (err) {
        // The server is down or slow: try this card again at the next scan, and stop this one.
        this.helperAsked.delete(card.id);
        this.log(`helper sort of ${card.id} failed: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
      const got = parseHelperSort(answer, zones);
      const zone = need.zone ? got.zone : undefined;
      const discipline = need.discipline ? got.discipline : undefined;
      if (!zone && !discipline) continue;
      // The guess goes on the card's main signal (the first that asks for work, else the oldest).
      const sorted = [...signals].sort((a, b) => Date.parse(a.signal.time) - Date.parse(b.signal.time));
      const main = sorted.find(asksForWork) ?? sorted[0]!;
      const updated = {
        ...main.signal,
        ...(zone ? { zoneGuess: [helperGuess(zone, helper), ...main.signal.zoneGuess].slice(0, 3) } : {}),
        ...(discipline ? { disciplineGuess: [helperGuess(discipline, helper), ...main.signal.disciplineGuess].slice(0, 3) } : {}),
      };
      st.updateSignal(updated);
      const next = this.build(signals.map((s) => (s.signal.id === main.signal.id ? { ...s, signal: updated } : s)), card, { id: card.id, now: this.now().toISOString(), ...this.zonesOpt(projectId) });
      st.saveCard(next);
      ids.push(card.id);
    }
    if (!helper.local && asked) st.audit("assistant_cloud_classify", projectId, `${asked} card${asked === 1 ? "" : "s"} sent to ${helper.label.slice(0, 60)} to sort`);
    if (ids.length) this.emit({ projectId, cardIds: ids, reason: "signals" });
    return { asked, sorted: ids.length, cardIds: ids };
  }

  // ------------------------------------------------------------------ RPC work

  // ------------------------------------------------------------------ Safety, settings and sources (BA15)

  /** The user's settings on this PC, defaults filled in. */
  settings(): AssistantSettings {
    return { ...DEFAULT_ASSISTANT_SETTINGS, ...(this.d.store.setting<Partial<AssistantSettings>>("settings") ?? {}) };
  }

  setSettings(patch: Partial<AssistantSettings>): AssistantSettings {
    const next = { ...this.settings(), ...patch };
    if (next.cloud && this.d.policy && !this.d.policy.cloud()) throw new AssistantError("bad_request", "Turned off by your organization's policy.");
    this.d.store.setSetting("settings", next);
    this.applySwitch();
    return next;
  }

  /** The user's change in Settings → Assistant (`assistant.settings.set`): as setSettings, with an audit row when it turns the assistant on or off. */
  changeSettings(patch: Partial<AssistantSettings>): AssistantSettings {
    const from = this.settings().enabled;
    const next = this.setSettings(patch);
    if (next.enabled !== from) this.d.auditSwitch?.(from, next.enabled);
    return next;
  }

  /** On: the IT policy allows it and the user did not turn it off. */
  isOn(): boolean {
    return (this.d.policy?.assistant() ?? true) && this.settings().enabled;
  }

  /** The assistant's audit rows (merged into audit.list). */
  get auditTrail(): Pick<AssistantStore, "auditBetween"> {
    return this.d.store;
  }

  policyOff(): boolean {
    return !(this.d.policy?.assistant() ?? true);
  }

  policyCloudOff(): boolean {
    return !(this.d.policy?.cloud() ?? true);
  }

  /** The IT policy's answer for a source. */
  sourcePermitted(source: string): boolean {
    return this.d.policy?.source(sourceFamily(source)) ?? true;
  }

  /** The user's switch of a source family (`assistant.source.<family>`). */
  private sourceSwitchedOn(source: string, projectId?: string | null): boolean {
    const family = sourceFamily(source) as FeatureSourceFamily;
    return !this.offHere(projectId) && (!FEATURE_SOURCE_FAMILIES.includes(family) || this.partOn(`assistant.source.${family}`, projectId));
  }

  /** Whether a source may be read: the IT policy and the user's switch. Each source also has its project's own setting. */
  sourceAllowed(source: string, projectId?: string | null): boolean {
    return this.sourcePermitted(source) && this.sourceSwitchedOn(source, projectId);
  }

  private mustSource(source: string, projectId: string): void {
    this.mustHere(projectId, `assistant.source.${sourceFamily(source) as FeatureSourceFamily}`);
    if (!this.sourceAllowed(source, projectId)) throw new AssistantError("forbidden", this.sourcePermitted(source) ? FEATURE_OFF_MESSAGE : POLICY_OFF_MESSAGE);
  }

  /** Records that a person connected a source (Outlook turned on for a project). Counts and names only. */
  sourceConnected(projectId: string, family: string, detail: string): void {
    this.d.store.audit("assistant_source_connected", projectId, `${family}: ${detail}`);
  }

  /** What the assistant holds per source family for a project. */
  sources(projectId: string): AssistantSourceRow[] {
    return this.d.store.sourceStats(projectId).map((r) => {
      const allowed = this.sourcePermitted(r.family);
      return { family: r.family, signals: r.signals, ...(r.lastRead ? { lastRead: r.lastRead } : {}), allowed, ...(allowed && !this.sourceSwitchedOn(r.family, projectId) ? { off: true } : {}) };
    });
  }

  /** "Delete what was read" of one source family: its signals go; a card left with no signal goes too, the others are built again. */
  forget(projectId: string, family: string): { signals: number; cards: number } {
    const st = this.d.store;
    const gone = st.signalsOfFamily(projectId, family);
    const cards = new Set(gone.map((s) => s.cardId).filter((c): c is string => !!c));
    let removed = 0;
    st.tx(() => {
      st.deleteSignals(gone.map((s) => s.signal.id));
      for (const id of cards) {
        const left = st.signalsOfCard(id);
        const prev = st.getCard(id);
        if (!left.length || !prev) {
          st.deleteCard(id);
          removed++;
        } else st.saveCard(this.build(left, prev, { id, now: this.now().toISOString(), ...this.zonesOpt(projectId) }));
      }
    });
    st.audit("assistant_source_connected", projectId, `${family}: disconnected, ${gone.length} items deleted`);
    if (cards.size) this.emit({ projectId, cardIds: [...cards], reason: "signals" });
    return { signals: gone.length, cards: removed };
  }

  /**
   * Retention (QBA8): excerpts of mail, chat and shared messages older than the setting are emptied.
   * The signal stays (cards still cite it) with its title, time and link; the text is fetched again
   * from the source when needed.
   */
  expire(): number {
    const days = this.settings().retentionDays;
    const before = new Date(this.now().getTime() - days * 86_400_000).toISOString();
    const old = this.d.store.signalsToExpire(before, (source) => !holdsPeoplesWords(source));
    for (const s of old) this.d.store.updateSignal({ ...s.signal, excerpt: "" });
    return old.length;
  }

  /** Proposed task cards that wait for a click (a decision or a question), every project, newest first (the Inbox). */
  inbox(): AssistantInboxItem[] {
    if (!this.isOn()) return [];
    const out: AssistantInboxItem[] = [];
    for (const c of this.d.store.openCards()) {
      if (c.kind !== "task" || c.state !== "proposed" || !this.partOn("assistant.inboxCards", c.projectId)) continue;
      const kinds = new Set(c.timeline.map((t) => t.kind));
      if (kinds.has("decision")) out.push({ card: c, projectId: c.projectId, why: "decision" });
      else if (kinds.has("question")) out.push({ card: c, projectId: c.projectId, why: "question" });
    }
    return out.slice(0, 100);
  }

  /** The zone map of a project (BA11): open task cards and open issues per level × discipline. Null without zones. */
  zoneMap(projectId: string): ReturnType<typeof buildZoneMap> | null {
    this.mustHere(projectId);
    const index = this.zonesFor(projectId);
    if (!index) return null;
    const issues = (this.d.issues?.list(projectId) ?? [])
      .filter((i) => i.status === "open" || i.status === "in_progress")
      .map((i) => ({ id: i.id, ...(i.location?.level ? { level: i.location.level } : {}), ...(i.discipline ? { discipline: i.discipline } : {}), ...(i.dueDate ? { due: i.dueDate } : {}) }));
    return buildZoneMap(index, this.d.store.cards(projectId), issues, { today: localDate(this.now()) });
  }

  /** Cards of a project in Today's order, and how many open ones have no zone ("Unsorted"). With no project: the open tasks of every project (TK18). */
  cards(projectId: string | null, opts: { closed?: boolean } = {}): { cards: Card[]; unsorted: number; zones?: AssistantZone[] } {
    if (!this.isOn()) return { cards: [], unsorted: 0 };
    this.mustHere(projectId);
    const all = projectId === null ? this.d.store.openCards().filter((c) => c.kind === "task") : this.d.store.cards(projectId, opts);
    const list = all.filter((c) => !this.offHere(c.projectId));
    const index = this.zonesFor(projectId);
    const ranked = rankToday(list, { now: this.now(), ...(index ? { zones: index } : {}) });
    const out: { cards: Card[]; unsorted: number; zones?: AssistantZone[] } = { cards: ranked, unsorted: list.filter((c) => isOpen(c) && !c.zone).length };
    // The zone tree for Today's sidebar: ids, names and nesting only (no aliases or milestones).
    if (index?.entries.length) out.zones = index.entries.map((e) => ({ id: e.id, name: e.name, depth: e.depth, ...(e.parentId ? { parentId: e.parentId } : {}) }));
    return out;
  }

  card(id: string): { card: Card; signals: StoredSignal["signal"][] } | null {
    const card = this.d.store.getCard(id);
    if (!card) return null;
    this.mustHere(card.projectId);
    const [ranked] = rankToday([card], { now: this.now(), ...this.zonesOpt(card.projectId) });
    return { card: ranked ?? card, signals: this.d.store.signalsOfCard(id).map((s) => s.signal) };
  }

  private mustCard(id: string): Card {
    const c = this.d.store.getCard(id);
    if (!c) throw new AssistantError("not_found", "Card not found");
    this.mustHere(c.projectId);
    return c;
  }

  /** Done with "Also resolve the issue" (TK16): the card's open issue becomes resolved. Says what it did, for the card's audit row. */
  private resolveIssueOf(card: Card): string {
    const issueId = card.kind === "task" ? card.links.issueId : undefined;
    if (!issueId || !card.projectId) return "";
    const issue = this.d.issues?.list(card.projectId).find((i) => i.id === issueId);
    if (!issue || (issue.status !== "open" && issue.status !== "in_progress")) return "";
    return this.d.issues?.update?.(card.projectId, issueId, { status: "resolved" }) ? `, issue ${issueId} resolved` : "";
  }

  /** Accept, Start, Done, Dismiss or Reopen a task card; or mark an update read or unread. */
  setState(id: string, change: { action: CardAction["type"]; reason?: string; resolveIssue?: boolean } | { read: boolean }): Card {
    const card = this.mustCard(id);
    const at = this.now().toISOString();
    let next: Card;
    if ("read" in change) {
      if (card.kind !== "update") throw new AssistantError("bad_request", "Only an update is marked read; a task card changes state");
      next = { ...card, read: change.read, updatedAt: at };
    } else {
      if (card.kind !== "task") throw new AssistantError("bad_request", "An update has no state; mark it read instead");
      if (change.action === "dismiss" && !change.reason) throw new AssistantError("bad_request", "A dismissed card needs a reason");
      const action = (change.action === "dismiss" ? { type: "dismiss", reason: change.reason } : { type: change.action }) as CardAction;
      const r = applyCardAction(card, action, at);
      if (!r.ok) throw new AssistantError("bad_request", r.error);
      next = r.card;
    }
    const issue = "action" in change && change.action === "done" && change.resolveIssue ? this.resolveIssueOf(next) : "";
    this.d.store.saveCard(next);
    const what = "read" in change ? (change.read ? "marked read" : "marked unread") : `${change.action}: ${(card as AssistantTaskCard).state} to ${(next as AssistantTaskCard).state}${change.reason ? ` (${change.reason})` : ""}`;
    this.d.store.audit("assistant_card_state", next.projectId, what + issue, next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    return next;
  }

  // ------------------------------------------------------------------ Brief, digest and push (BA17, BA20, BA44)

  briefSettings(): BriefSettings {
    return { ...DEFAULT_BRIEF_SETTINGS, ...(this.d.store.setting<Partial<BriefSettings>>("brief") ?? {}) };
  }

  setBriefSettings(patch: Partial<BriefSettings>): BriefSettings {
    const next = { ...this.briefSettings(), ...patch };
    for (const k of ["time", "quietStart", "quietEnd"] as const) if (!HHMM_RE.test(next[k])) throw new AssistantError("bad_request", `${k} must be HH:MM`);
    next.days = [...new Set(next.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (next.push && !this.pushAllowed()) throw new AssistantError("forbidden", "Turned off by your organization's policy.");
    this.d.store.setSetting("brief", next);
    return next;
  }

  pushAllowed(): boolean {
    return this.isOn() && (this.d.policy?.push?.() ?? true);
  }

  /** The brief of now, from the open cards of every project in Today's order. */
  brief(): Brief {
    const now = this.now();
    const today = localDate(now);
    const ranked = rankToday(this.d.store.openCards().filter((c) => !this.offHere(c.projectId, "assistant.brief")), { now });
    return buildBrief(ranked, { now: now.toISOString(), today });
  }

  /** The weekly zone digest of a project (BA17). */
  digest(projectId: string): DigestRow[] {
    this.mustHere(projectId, "assistant.brief");
    const now = this.now();
    const index = this.zonesFor(projectId);
    return zoneDigest(this.d.store.cards(projectId, { closed: true }), { now: now.toISOString(), today: localDate(now), ...(index ? { zones: index } : {}) });
  }

  /** The PC's VAPID public key (made on first use, kept in the database; the private key never leaves the PC). */
  vapidPublic(): string {
    return this.vapid().publicKey;
  }

  private vapid(): VapidKeys {
    let k = this.d.store.setting<VapidKeys>("vapid");
    if (!k) {
      k = makeVapidKeys();
      this.d.store.setSetting("vapid", k);
    }
    return k;
  }

  private subs(): StoredPushSub[] {
    return this.d.store.setting<StoredPushSub[]>("push_subs") ?? [];
  }

  /** A paired phone's push subscription (one per device; a new one replaces the old). */
  subscribe(deviceId: string, sub: PushSubscription, lang: "en" | "vi"): { ok: true } {
    if (!this.pushAllowed()) throw new AssistantError("forbidden", "Turned off by your organization's policy.");
    if (!allowedEndpoint(sub.endpoint)) throw new AssistantError("bad_request", "Not a known push service");
    const list = this.subs().filter((x) => x.deviceId !== deviceId);
    list.push({ deviceId, sub, lang, at: this.now().toISOString() });
    this.d.store.setSetting("push_subs", list.slice(-20));
    this.d.store.audit("assistant_notify", null, `phone subscribed to push (${new URL(sub.endpoint).hostname})`);
    return { ok: true };
  }

  unsubscribe(deviceId: string): { ok: true } {
    this.d.store.setSetting("push_subs", this.subs().filter((x) => x.deviceId !== deviceId));
    return { ok: true };
  }

  /** How many phones get pushes. */
  pushPhones(): number {
    return this.subs().length;
  }

  /** Sends a payload of counts to every subscribed phone. Not in quiet hours, not without the user's switch and the policy. */
  private async push(payload: Omit<PushPayload, "lang">, why: string): Promise<number> {
    const s = this.briefSettings();
    if (!s.push || !this.pushAllowed() || inQuietHours(this.now(), s)) return 0;
    const keys = this.vapid();
    const fetchFn: PushFetch = this.d.pushFetch ?? (async (url, init) => ({ status: (await fetch(url, { method: init.method, headers: init.headers, body: new Uint8Array(init.body) })).status }));
    let sent = 0;
    const gone: string[] = [];
    for (const x of this.subs()) {
      const r = await sendPush(x.sub, { ...payload, lang: x.lang }, keys, fetchFn, this.now().getTime());
      if (r === "sent") sent++;
      if (r === "gone") gone.push(x.deviceId);
    }
    if (gone.length) this.d.store.setSetting("push_subs", this.subs().filter((x) => !gone.includes(x.deviceId)));
    this.d.store.audit("assistant_notify", null, `${why}: pushed to ${sent} phones (counts only)`);
    return sent;
  }

  /** The minute tick: makes the brief at its time once a day and pushes its counts. Returns the brief when one was made. */
  async tickBrief(): Promise<Brief | undefined> {
    if (!this.isOn()) return undefined;
    this.tickWeek();
    if (!this.partOn("assistant.brief")) return undefined;
    const now = this.now();
    const today = localDate(now);
    const s = this.briefSettings();
    const last = this.d.store.setting<{ date: string }>("lastBrief");
    if (!briefDue(now, today, last?.date, s)) return undefined;
    const b = this.brief();
    this.d.store.setSetting("lastBrief", { date: today, brief: b });
    this.d.store.audit("assistant_notify", null, `brief: ${b.counts.needsYou} need you, ${b.counts.dueToday} due today, ${b.counts.overdue} overdue`);
    await this.push(briefPush(b, "en"), "brief");
    return b;
  }

  /** The brief made this morning (or none yet today). */
  lastBrief(): Brief | undefined {
    const last = this.d.store.setting<{ date: string; brief: Brief }>("lastBrief");
    return last && last.date === localDate(this.now()) ? last.brief : undefined;
  }

  /** An instant push for cards due today, a fresh decision or a blocker: once per card per day (rate limit, BA20). */
  private async instantPush(cardIds: readonly string[]): Promise<void> {
    const s = this.briefSettings();
    if (!s.push || !this.subs().length) return;
    const now = this.now();
    const today = localDate(now);
    const done = this.d.store.setting<{ date: string; ids: string[] }>("pushedCards");
    const seen = new Set(done?.date === today ? done.ids : []);
    const worthy = cardIds.filter((id) => !seen.has(id)).map((id) => this.d.store.getCard(id)).filter((c): c is Card => !!c && instantPushWorthy(c, { now: now.toISOString(), today }));
    if (!worthy.length) return;
    for (const c of worthy) seen.add(c.id);
    this.d.store.setSetting("pushedCards", { date: today, ids: [...seen].slice(-500) });
    const b = this.brief();
    await this.push({ kind: "card", counts: { needsYou: b.counts.needsYou, dueToday: b.counts.dueToday, overdue: b.counts.overdue } }, `${worthy.length} cards need you now`);
  }

  // ------------------------------------------------------------------ The phone's Today (BA17, BA36)

  /** The phone's Today: the brief and the open task cards of every project in order, with project names. */
  phoneToday(): { brief: Brief; cards: Card[]; projects: { id: string; name: string }[] } {
    if (!this.isOn()) return { brief: { date: localDate(this.now()), counts: { needsYou: 0, dueToday: 0, overdue: 0, decisions: 0, followUps: 0, snoozed: 0 }, top: [] }, cards: [], projects: [] };
    const now = this.now();
    const cards = rankToday(this.d.store.openCards().filter((c) => c.kind === "task" && !this.offHere(c.projectId)), { now }).slice(0, 100);
    const ids = new Set(cards.map((c) => c.projectId).filter((x): x is string => !!x));
    const projects = this.d.projects.list().filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: (p as { name?: string }).name ?? p.id }));
    return { brief: buildBrief(cards, { now: now.toISOString(), today: localDate(now) }), cards, projects };
  }

  /** One tap on the phone: accept, start, done, dismiss (not a task) or snooze. */
  phoneAct(id: string, action: "accept" | "start" | "done" | "dismiss" | AssistantSnoozePreset): Card {
    if (action === "later_today" || action === "tomorrow" || action === "next_week") return this.snooze(id, { preset: action });
    // A swipe to finish on the phone accepts a proposed card first (two steps of the same card states).
    const card = this.mustTask(id);
    if ((action === "done" || action === "start") && card.state === "proposed") this.setState(id, { action: "accept" });
    return this.setState(id, action === "dismiss" ? { action, reason: "not_a_task" } : { action });
  }

  // ------------------------------------------------------------------ Task basics (BA33)

  private mustTask(id: string): TaskCard {
    const card = this.mustCard(id);
    if (card.kind !== "task") throw new AssistantError("bad_request", "Only a task card can be snoozed, assigned or edited");
    return card;
  }

  /** Snoozes a task card until a preset time or an ISO time; null wakes it. */
  snooze(id: string, q: { preset: SnoozePreset } | { until: string | null }): Card {
    const card = this.mustTask(id);
    const now = this.now();
    const until = "preset" in q ? snoozeUntil(q.preset, now).toISOString() : q.until;
    if (until && Date.parse(until) <= now.getTime()) throw new AssistantError("bad_request", "The snooze must end in the future");
    const next: TaskCard = { ...card, updatedAt: now.toISOString() };
    if (until) next.snoozedUntil = until;
    else delete next.snoozedUntil;
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, until ? `snoozed until ${until}` : "woken", next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    return next;
  }

  /** Notes who does a task (and when to follow up). Nothing is sent to that person. */
  assign(id: string, q: { name: string | null; followUp?: string }): Card {
    const card = this.mustTask(id);
    const at = this.now().toISOString();
    const next: TaskCard = { ...card, updatedAt: at };
    if (q.name) next.assignee = { name: q.name.trim().replace(/\s+/g, " "), at, ...(q.followUp ? { followUp: q.followUp } : {}) };
    else delete next.assignee;
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, q.name ? `assigned${q.followUp ? `, follow up ${q.followUp}` : ""}` : "unassigned", next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    return next;
  }

  /** The person edits a task: title, due date or a step's tick (TK12). */
  edit(id: string, q: CardEdit): Card {
    const card = this.mustTask(id);
    const r = editCard(card, q, this.now().toISOString());
    if (!r.ok) throw new AssistantError("bad_request", r.error);
    this.d.store.saveCard(r.card);
    const what = [q.title !== undefined ? "title" : "", q.due !== undefined ? "due date" : "", q.step ? `step ${q.step.done ? "ticked" : "unticked"}` : ""].filter(Boolean).join(", ");
    this.d.store.audit("assistant_card_state", r.card.projectId, `edited: ${what}`, r.card.id);
    this.emit({ projectId: r.card.projectId, cardIds: [r.card.id], reason: "state" });
    return r.card;
  }

  /** The person's own line on a task's timeline (TK14). The card is not built again, so what is attached stays. */
  note(id: string, text: string): Card {
    const card = this.mustTask(id);
    this.mustSource("manual", card.projectId ?? "");
    const at = this.now().toISOString();
    const made = makeSignal({ id: `sig_${ulid()}`, projectId: card.projectId, source: "manual", externalId: `note:${ulid()}`, time: at, title: text, excerpt: "", kind: "fyi", zoneGuess: [], disciplineGuess: [] });
    if (!made.ok) throw new AssistantError("bad_request", made.errors.join("; "));
    const st = this.d.store;
    const next = st.tx(() => {
      st.insertSignal(made.signal, { event: "new" });
      st.setSignalCard(made.signal.id, card.id);
      const added = addSignalToCard(card, made.signal, at);
      st.saveCard(added);
      return added;
    });
    st.audit("assistant_card_state", card.projectId, "note added", card.id);
    this.emit({ projectId: card.projectId, cardIds: [card.id], reason: "signals" });
    return next;
  }

  /** Names to offer when assigning. */
  people(projectId: string): string[] {
    this.mustHere(projectId);
    return peopleToAssign(this.d.store.cards(projectId, { closed: true }), this.d.store.authors(projectId));
  }

  /** Quick add (BA33) and paste from Zalo or WhatsApp (BA18, BA40): the text becomes a signal, then a card as usual. */
  add(projectId: string, text: string, source: AssistantAddSource = "manual"): { cardIds: string[]; signals: number } {
    this.mustHere(projectId, "assistant.quickAdd");
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    if (!this.isOn()) throw new AssistantError("forbidden", this.policyOff() ? "Turned off by your organization's policy." : "The assistant is turned off in Settings → Assistant.");
    this.mustSource(source, projectId);
    const now = this.now();
    const q = parseQuickAdd(text, localDate(now));
    if (!q) throw new AssistantError("bad_request", "Type or paste some text first");
    const draft: SignalDraft = {
      input: { projectId, source, externalId: `add:${ulid()}`, time: now.toISOString(), title: q.title, excerpt: q.excerpt, kind: q.kind },
      hints: { event: "new", ...(q.due ? { due: { date: q.due, from: source === "manual" ? "typed by you" : "the pasted message" } } : {}) },
    };
    return this.ingest([draft]);
  }

  /**
   * A task the person approved in a chat (TK17): one signal, so one card, with `links.conversationId`. Its title, due
   * date and zone are the ones shown for approval; without a zone the rules sort it. When it is about a card that
   * exists (as with quick add) that card keeps its own and only gets the line and, if it has none, the link.
   */
  addFromChat(projectId: string, conversationId: string, q: { title: string; details?: string; due?: string; zone?: string }): { card: TaskCard; created: boolean } {
    this.mustHere(projectId);
    if (!this.isOn()) throw new AssistantError("forbidden", this.policyOff() ? "Turned off by your organization's policy." : "The assistant is turned off in Settings → Assistant.");
    if (!this.partOn("assistant.chatTasks", projectId)) throw new AssistantError("forbidden", "Making tasks from a chat is turned off.");
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    this.mustSource("manual", projectId);
    const wanted = q.zone ? fold(q.zone).trim() : "";
    const zones = this.zonesFor(projectId)?.entries ?? [];
    const named = wanted ? zones.filter((z) => [z.name, ...z.aliases].some((n) => fold(n).trim() === wanted)) : [];
    const zone = wanted ? (zones.find((z) => z.id === wanted) ?? named[0]) : undefined;
    if (zone && zone.id !== wanted && named.length > 1) throw new AssistantError("bad_request", `More than one zone is called "${q.zone}". Use its id: ${named.map((z) => z.id).join(", ")}`);
    if (wanted && !zone) throw new AssistantError("bad_request", zones.length ? `No zone "${q.zone}" in this project. Zones: ${zones.slice(0, 40).map((z) => z.name).join(", ")}` : "This project has no zones. Leave the zone out.");
    const at = this.now().toISOString();
    const r = this.ingest([{
      input: { projectId, source: "manual", externalId: `chat:${conversationId}:${ulid()}`, time: at, title: q.title, excerpt: q.details ?? "", kind: "request" },
      hints: { event: "new", ...(q.due ? { due: { date: q.due, from: "set in the chat" } } : {}) },
    }]);
    const id = r.cardIds.at(-1);
    if (!id) throw new AssistantError("bad_request", "No task was made from this text");
    const card = this.mustTask(id);
    const created = card.signalIds.length === 1;
    let next: TaskCard = { ...card, links: { ...card.links, ...(card.links.conversationId ? {} : { conversationId }) }, updatedAt: at };
    if (created) {
      // The title as approved, not the rules' "Follow up: …".
      const prev: TaskCard = { ...next, title: q.title, titleBy: "user", ...(zone ? { zone: { value: zone.id, confidence: 1, by: "user" as const, reason: "set in the chat" } } : {}) };
      next = this.build(this.d.store.signalsOfCard(id), prev, { id, now: at, ...this.zonesOpt(projectId) }) as TaskCard;
    }
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", projectId, created ? "made from a chat" : "line added from a chat", id);
    this.emit({ projectId, cardIds: [id], reason: "state" });
    return { card: next, created };
  }

  /**
   * A chat exported with WhatsApp's "Export chat" (BA40): each work message (a request, a question,
   * a decision, a date) becomes a signal; small talk is skipped. The key of a message is its author,
   * time and text, so importing the same export again adds only new messages.
   */
  importChat(projectId: string, source: "whatsapp-shared", text: string): { messages: number; kept: number; signals: number; cardIds: string[]; skipped: number } {
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    if (!this.isOn()) throw new AssistantError("forbidden", this.policyOff() ? "Turned off by your organization's policy." : "The assistant is turned off in Settings → Assistant.");
    this.mustSource(source, projectId);
    const parsed = parseWhatsAppExport(text);
    if (!parsed.messages.length) throw new AssistantError("bad_request", "No messages found. Export the chat with WhatsApp's own Export chat and choose the .txt file.");
    const today = localDate(this.now());
    const drafts: SignalDraft[] = [];
    for (const m of parsed.messages) {
      const kind = chatMessageKind(m.text, today);
      if (!kind) continue;
      const q = parseQuickAdd(m.text, m.at.slice(0, 10));
      if (!q) continue;
      const time = new Date(m.at);
      const attach = m.attachments.length ? `\nAttachments: ${m.attachments.join(", ")}` : "";
      drafts.push({
        input: { projectId, source, externalId: `wa:${messageKey(m)}`, time: Number.isNaN(time.getTime()) ? this.now().toISOString() : time.toISOString(), author: m.author, title: q.title, excerpt: `${q.excerpt}${attach}`.trim(), kind },
        hints: { event: "new", ...(q.due ? { due: { date: q.due, from: `WhatsApp, ${m.author}` } } : {}) },
      });
    }
    const r = drafts.length ? this.ingest(drafts) : { signals: 0, cardIds: [] };
    return { messages: parsed.messages.length, kept: drafts.length, signals: r.signals, cardIds: r.cardIds, skipped: parsed.skipped };
  }

  /**
   * A meeting transcript file the user dropped in (CN11): `.vtt` or `.docx`, no sign-in. Each thing
   * said that is work becomes a signal with its speaker and time. A file named like a meeting of the
   * project's calendar gets that meeting's start and link.
   */
  importTranscript(projectId: string, name: string, file: Buffer, modified?: string): { utterances: number; kept: number; signals: number; cardIds: string[]; meeting?: string } {
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    if (!this.isOn()) throw new AssistantError("forbidden", this.policyOff() ? "Turned off by your organization's policy." : "The assistant is turned off in Settings → Assistant.");
    this.mustSource("transcript", projectId);
    const ext = /\.(vtt|docx)$/i.exec(name)?.[1]?.toLowerCase();
    if (!ext) throw new AssistantError("bad_request", "Choose a .vtt or .docx transcript.");
    let parsed;
    try {
      parsed = ext === "vtt" ? parseVtt(file.toString("utf8")) : parseTranscriptText(docxText(file));
    } catch {
      throw new AssistantError("bad_request", "This file cannot be read.");
    }
    if (!parsed.utterances.length) throw new AssistantError("bad_request", "No transcript found in this file.");
    const fileName = name.replace(/\.(?:vtt|docx)$/i, "").replace(/\.transcript$/i, "");
    const saved = modified && !Number.isNaN(Date.parse(modified)) ? new Date(modified) : this.now();
    const meeting = this.meetingNamed(projectId, fileName, saved);
    const base = meeting?.start ?? saved;
    const label = meeting?.name ?? fileName.slice(0, 200);
    const today = localDate(base);
    const drafts: SignalDraft[] = [];
    for (const u of parsed.utterances) {
      const kind = chatMessageKind(u.text, today);
      if (!kind) continue;
      const q = parseQuickAdd(u.text, today);
      if (!q) continue;
      const at = clockText(u.at);
      // Without a matched meeting the file's time is all there is: the offset is not added to it.
      const time = new Date(base.getTime() + (meeting ? u.at * 1000 : 0)).toISOString();
      drafts.push({
        input: {
          projectId, source: "transcript", externalId: `tr:${projectId}:${fold(label)}:${messageKey({ at, author: u.speaker, text: u.text })}`, time,
          ...(u.speaker ? { author: u.speaker.slice(0, 100) } : {}),
          title: q.title, excerpt: `${q.excerpt.slice(0, 380)}\n${label.slice(0, 80)}, at ${at}`,
          ...(meeting?.link ? { link: meeting.link } : {}),
          kind,
        },
        hints: {
          event: "new",
          ...(q.due ? { due: { date: q.due, from: u.speaker ? `transcript, ${u.speaker.slice(0, 100)}` : "transcript" } } : {}),
          ...(meeting ? { meeting: { name: meeting.name, ...(meeting.join ? { join: meeting.join } : {}), ...(meeting.link ? { link: meeting.link } : {}) } } : {}),
        },
      });
    }
    const r = drafts.length ? this.ingest(drafts) : { signals: 0, cardIds: [] };
    return { utterances: parsed.utterances.length, kept: drafts.length, signals: r.signals, cardIds: r.cardIds, ...(meeting ? { meeting: meeting.name } : {}) };
  }

  /** The calendar meeting whose subject is in the file's name: the longest subject, then its latest start before the file was saved. */
  private meetingNamed(projectId: string, fileName: string, saved: Date): { name: string; start: Date; join?: string; link?: string } | undefined {
    const words = (s: string) => ` ${fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    const file = words(fileName);
    const found = this.d.store.signalsOfFamily(projectId, "outlook").flatMap(({ signal, hints }) => {
      const name = hints.itemTitle;
      const start = new Date(signal.externalId.slice(signal.externalId.lastIndexOf("@") + 1));
      if (!signal.externalId.startsWith("event:") || !name || words(name).length < 6 || !file.includes(words(name)) || !(start <= saved)) return [];
      const link = hints.meeting?.join ?? signal.link;
      return [{ name, start, ...(hints.meeting?.join ? { join: hints.meeting.join } : {}), ...(link ? { link } : {}) }];
    });
    return found.sort((a, b) => b.name.length - a.name.length || b.start.getTime() - a.start.getTime())[0];
  }

  // ------------------------------------------------------------------ Team, assign from chat, the week (BA37, BA38, BA41)

  /** The team view: lanes per person and "Waiting on", for a zone and discipline. Workload only. */
  team(projectId: string, f: { zone?: string; discipline?: string; lang?: "en" | "vi" } = {}): { lanes: ReturnType<typeof teamLanes>; waiting: AssistantWaitingItem[] } {
    this.mustHere(projectId, "assistant.team");
    if (!this.isOn()) return { lanes: [], waiting: [] };
    const today = localDate(this.now());
    const index = this.zonesFor(projectId);
    const filter = { ...(f.zone ? { zone: f.zone } : {}), ...(f.discipline ? { discipline: f.discipline } : {}), ...(index ? { zones: index } : {}) };
    const cards = this.d.store.cards(projectId);
    const lang = f.lang ?? "en";
    return {
      lanes: teamLanes(cards, { today, ...filter }),
      waiting: waitingOn(cards, { today, ...filter }).map((w) => ({ ...w, draft: nudgeDraft(w, lang) })),
    };
  }

  /** A nudge: an in-app reminder noted on the card. The draft is for the user to send; nothing is sent. */
  nudge(id: string, lang: "en" | "vi" = "en"): { card: Card; draft: string } {
    this.mustHere(this.mustCard(id).projectId, "assistant.team");
    const card = this.mustTask(id);
    if (!card.assignee) throw new AssistantError("bad_request", "Assign the task first");
    const at = this.now().toISOString();
    const next: TaskCard = { ...card, assignee: { ...card.assignee, nudgedAt: at }, updatedAt: at };
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, "nudged (reminder in the app)", next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    const today = localDate(this.now());
    const why = card.due && card.due.date < today ? "overdue" : "not_accepted";
    return { card: next, draft: nudgeDraft({ person: card.assignee.name, title: card.title, why, ...(card.due ? { due: card.due.date } : {}) }, lang) };
  }

  /** Records the assignee's answer: accepted, or declined with a reason. */
  ack(id: string, ack: "accepted" | "declined", reason?: string): Card {
    this.mustHere(this.mustCard(id).projectId, "assistant.team");
    const card = this.mustTask(id);
    if (!card.assignee) throw new AssistantError("bad_request", "Assign the task first");
    if (ack === "declined" && !reason?.trim()) throw new AssistantError("bad_request", "Say why it was declined");
    const at = this.now().toISOString();
    const a = { ...card.assignee, ack };
    if (ack === "declined") a.reason = reason!.trim();
    else delete a.reason;
    const next: TaskCard = { ...card, assignee: a, updatedAt: at };
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, ack === "accepted" ? "assignee accepted" : "assignee declined", next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    return next;
  }

  private preview(projectId: string, text: string): AssignPreview | undefined {
    this.mustHere(projectId, "assistant.quickAdd");
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const index = this.zonesFor(projectId);
    return parseAssign(text, { today: localDate(this.now()), people: this.people(projectId), ...(index ? { zones: index } : {}) });
  }

  /** "@Minh re-route the duct at L12 by Fri" → a preview with a draft message. Creates nothing. */
  assignPreview(projectId: string, text: string, lang: "en" | "vi" = "en"): AssistantAssignPreview | null {
    if (!this.isOn()) return null;
    const p = this.preview(projectId, text);
    if (!p) return null;
    const index = this.zonesFor(projectId);
    const label = p.zone && index ? zoneLabel(index, p.zone) : undefined;
    return { ...p, ...(label ? { zoneLabel: label } : {}), draft: assignDraft({ ...p, ...(label ? { zoneLabel: label } : {}) }, lang) };
  }

  /** Assign: the previewed task becomes a card, assigned and waiting for the person's answer. Sends nothing. */
  assignCreate(projectId: string, text: string): Card {
    const p = this.preview(projectId, text);
    if (!p) throw new AssistantError("bad_request", "Start with @name, for example: @Minh re-route the duct at L12 by Friday");
    const body = text.replace(/\r\n?/g, "\n").split("\n").slice(1).join("\n").trim();
    const r = this.add(projectId, `${p.title}${p.due ? ` (${p.due})` : ""}${body ? `\n${body}` : ""}${p.refs.length ? `\n${p.refs.join(", ")}` : ""}`, "manual");
    const id = r.cardIds.at(-1);
    if (!id) throw new AssistantError("bad_request", "No task was made from this text");
    const card = this.mustTask(id);
    const at = this.now().toISOString();
    const next: TaskCard = { ...card, title: p.title, assignee: { name: p.assignee, at, by: "me", ack: "sent" }, updatedAt: at };
    if (p.due && !card.due) next.due = { date: p.due, from: "typed by you" };
    if (card.state === "proposed") {
      const r2 = applyCardAction(next, { type: "accept" }, at);
      if (r2.ok) Object.assign(next, r2.card);
    }
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, "assigned from chat (nothing sent)", next.id);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "state" });
    return next;
  }

  weekSettings(): WeekSettings {
    const s = this.d.store.setting<Partial<WeekSettings>>("week") ?? {};
    return { plan: { ...DEFAULT_WEEK_SETTINGS.plan, ...(s.plan ?? {}) }, wrap: { ...DEFAULT_WEEK_SETTINGS.wrap, ...(s.wrap ?? {}) } };
  }

  setWeekSettings(patch: Partial<WeekSettings>): WeekSettings {
    const next = { ...this.weekSettings(), ...patch };
    for (const k of ["plan", "wrap"] as const) if (!HHMM_RE.test(next[k].time)) throw new AssistantError("bad_request", `${k} time must be HH:MM`);
    this.d.store.setSetting("week", next);
    return next;
  }

  /** The Monday plan and Friday wrap of a project's current week, with copyable drafts. */
  week(projectId: string, lang: "en" | "vi" = "en") {
    this.mustHere(projectId, "assistant.week");
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const now = this.now();
    const today = localDate(now);
    const index = this.zonesFor(projectId);
    const cards = this.d.store.cards(projectId, { closed: true });
    const lastFriday = shiftDate(weekStart(today), -3);
    const meetings = this.d.store.meetings(projectId, new Date(`${weekStart(today)}T00:00:00`).toISOString()).map((m) => ({ ...m, date: localDate(new Date(m.start)) }));
    const plan = mondayPlan(cards, { now: now.toISOString(), today, meetings, ...(index ? { milestones: index.zones.milestones, zones: index } : {}), modelChanges: this.d.store.countModelChanges(projectId, new Date(`${lastFriday}T00:00:00`).toISOString()) });
    const wrap = fridayWrap(cards, { now: now.toISOString(), today, lang, dayOf: (iso) => localDate(new Date(iso)) });
    return { plan, wrap, planText: planText(plan, lang), wrapText: wrapReportText(wrap, lang), settings: this.weekSettings() };
  }

  /** The minute tick of the week (BA41): notes in the audit that the plan or the wrap is ready, once per week. */
  private tickWeek(): void {
    // Its switch is these two reminders; a policy or a role can hold it off over them.
    if (!this.partOn("assistant.week")) return;
    const now = this.now();
    const today = localDate(now);
    const s = this.weekSettings();
    for (const k of ["plan", "wrap"] as const) {
      const w = s[k];
      if (!w.on || now.getDay() !== w.day) continue;
      const last = this.d.store.setting<string>(`last_${k}`);
      if (last === today) continue;
      const m = now.getHours() * 60 + now.getMinutes();
      const at = Number(w.time.slice(0, 2)) * 60 + Number(w.time.slice(3, 5));
      if (m < at || m >= at + 120) continue;
      this.d.store.setSetting(`last_${k}`, today);
      this.d.store.audit("assistant_notify", null, k === "plan" ? "Monday plan ready (a draft in Today)" : "Friday wrap ready (a draft in Today)");
      this.emit({ projectId: null, cardIds: [], reason: "state" });
    }
  }

  /** Whether the plan or the wrap was made today by the schedule. */
  weekReady(): { plan: boolean; wrap: boolean } {
    const today = localDate(this.now());
    return { plan: this.d.store.setting<string>("last_plan") === today, wrap: this.d.store.setting<string>("last_wrap") === today };
  }

  // ------------------------------------------------------------------ Task sources: MCP, ACC Docs, a register (BA22, BA24, BA25)

  private sourceCfg(projectId: string): { mcp: string[]; acc: AccFolder[]; register: RegisterMap | null } {
    const c = this.d.store.setting<{ mcp?: string[]; acc?: AccFolder[]; register?: RegisterMap | null }>(`sources:${projectId}`) ?? {};
    return { mcp: c.mcp ?? [], acc: c.acc ?? [], register: c.register ?? null };
  }

  private hasTaskSources(projectId: string): boolean {
    const c = this.sourceCfg(projectId);
    return !!(c.mcp.length || c.acc.length || c.register);
  }

  /** The task sources of a project: MCP servers (on or off, with a note), watched Docs folders and the register. */
  taskSources(projectId: string): { mcp: (McpSourceRow & { on: boolean })[]; acc: AccFolder[]; accSignedIn: boolean; register: RegisterMap | null } {
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const c = this.sourceCfg(projectId);
    const rows = this.d.mcpTools ? mcpSourceRows(this.d.mcpTools) : [];
    return { mcp: rows.map((r) => ({ ...r, on: c.mcp.includes(r.serverId) })), acc: c.acc, accSignedIn: !!this.d.accDocs && (this.d.accDocs.signedIn?.() ?? true), register: c.register };
  }

  setTaskSources(projectId: string, q: { mcp?: { serverId: string; on: boolean }; accAdd?: string; accRemove?: string; register?: RegisterMap | null }) {
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const c = this.sourceCfg(projectId);
    if (q.mcp) c.mcp = q.mcp.on ? [...new Set([...c.mcp, q.mcp.serverId])] : c.mcp.filter((x) => x !== q.mcp!.serverId);
    if (q.accAdd) {
      const f = parseDocsLink(q.accAdd);
      if (!f) throw new AssistantError("bad_request", "Paste the link of a folder in Autodesk Docs (it has /projects/… and a folderUrn).");
      if (!c.acc.some((x) => x.folderId === f.folderId)) c.acc = [...c.acc, f].slice(0, 20);
    }
    if (q.accRemove) c.acc = c.acc.filter((x) => x.folderId !== q.accRemove);
    if (q.register !== undefined) c.register = q.register;
    this.d.store.setSetting(`sources:${projectId}`, c);
    for (const fam of [q.mcp?.on ? "mcp" : "", q.accAdd ? "acc" : "", q.register ? "excel" : ""].filter(Boolean)) this.d.store.audit("assistant_source_connected", projectId, `${fam} turned on`);
    return this.taskSources(projectId);
  }

  private async taskSourceDrafts(projectId: string): Promise<{ drafts: SignalDraft[]; notes: string[] }> {
    const c = this.sourceCfg(projectId);
    const now = this.now().toISOString();
    const drafts: SignalDraft[] = [];
    const notes: string[] = [];
    if (c.mcp.length && this.d.mcpTools && this.sourceAllowed("mcp")) {
      const r = await readMcpTasks(this.d.mcpTools, { projectId, servers: c.mcp, now });
      drafts.push(...r.drafts);
      notes.push(...r.notes);
    }
    if (c.acc.length && this.sourceAllowed("acc")) {
      if (!this.d.accDocs || this.d.accDocs.signedIn?.() === false) notes.push("Autodesk Docs: sign in to Autodesk in Connections first.");
      else {
        const seen = this.d.store.setting<Record<string, number>>(`acc_seen:${projectId}`) ?? {};
        const r = await readAccVersions(this.d.accDocs, { projectId, folders: c.acc, seen, now });
        this.d.store.setSetting(`acc_seen:${projectId}`, r.seen);
        drafts.push(...r.drafts);
        notes.push(...r.notes);
      }
    }
    if (c.register && this.sourceAllowed("excel")) {
      const root = this.d.projects.get(projectId)?.rootFolder;
      if (!root) notes.push("Register: the project has no folder.");
      else {
        try {
          const r = readRegister(root, c.register, { projectId, now });
          if (r.columns.title === undefined) notes.push("Register: no title column was found; set the column map.");
          drafts.push(...r.drafts);
        } catch (err) {
          notes.push(`Register: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return { drafts, notes };
  }

  /** Reads the task sources of a project now (the user's click; the timer reads them with each scan). */
  async readTaskSources(projectId: string): Promise<{ signals: number; cardIds: string[]; notes: string[] }> {
    this.mustHere(projectId);
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const r = await this.taskSourceDrafts(projectId);
    const i = this.ingest(r.drafts);
    return { signals: i.signals, cardIds: [...new Set([...i.cardIds, ...this.closeAtSource(projectId, r.drafts)])], notes: r.notes };
  }

  // ------------------------------------------------------------------ Ask (BA34)

  /** Answers a question about a project's cards by rules, citing the cards [1]..[n]. Read-only. */
  ask(projectId: string, question: string, lang: "en" | "vi" = "en"): AskAnswer & { text: string } {
    this.mustHere(projectId, "assistant.ask");
    if (!this.d.projects.get(projectId)) throw new AssistantError("not_found", "Project not found");
    const now = this.now();
    const index = this.zonesFor(projectId);
    const a = answerQuestion(question, this.d.store.cards(projectId, { closed: true }), { now: now.toISOString(), today: localDate(now), lang, people: this.people(projectId), ...(index ? { zones: index } : {}) });
    this.d.store.audit("assistant_notify", projectId, `asked: ${a.query.intent}, ${a.cardIds.length} cards cited`);
    return { ...a, text: answerText(a) };
  }

  // ------------------------------------------------------------------ Context, who to ask, specs (BA39, BA42, BA43)

  private cardInProject(id: string): Card & { projectId: string } {
    const card = this.mustCard(id);
    if (!card.projectId) throw new AssistantError("bad_request", "Put the card in a project first");
    this.mustHere(card.projectId, "assistant.helpers");
    return card as Card & { projectId: string };
  }

  private contextEdits(id: string): { pinned: string[]; removed: string[] } {
    return this.d.store.setting<{ pinned: string[]; removed: string[] }>(`context:${id}`) ?? { pinned: [], removed: [] };
  }

  /** The context of a task: folders, files, RFIs, threads, model changes and links, each with why. Links only. */
  context(id: string): { items: ContextItem[]; pinned: string[]; removed: string[] } {
    const card = this.cardInProject(id);
    const e = this.contextEdits(id);
    const index = this.zonesFor(card.projectId);
    const items = findContext(card, contextCandidates(this.d.store, card.projectId, card), { limit: 12, pinned: e.pinned, removed: e.removed, ...(index ? { zones: index } : {}) });
    return { items, ...e };
  }

  /** Pin an item to a task's context, remove it, or reset both lists. */
  contextEdit(id: string, ref: string, action: "pin" | "remove" | "reset"): { items: ContextItem[]; pinned: string[]; removed: string[] } {
    this.cardInProject(id);
    const e = this.contextEdits(id);
    const next = action === "reset" ? { pinned: [], removed: [] }
      : action === "pin" ? { pinned: [...new Set([...e.pinned, ref])].slice(-50), removed: e.removed.filter((x) => x !== ref) }
      : { pinned: e.pinned.filter((x) => x !== ref), removed: [...new Set([...e.removed, ref])].slice(-200) };
    this.d.store.setSetting(`context:${id}`, next);
    return this.context(id);
  }

  /** What a task still needs and who may know, with a question draft per person. Nothing is sent. */
  whoToAsk(id: string, lang: "en" | "vi" = "en") {
    const card = this.cardInProject(id);
    const missing = missingInfo(card);
    const index = this.zonesFor(card.projectId);
    const people = whoToAsk(card, peopleEvidence(this.d.store, card.projectId), { limit: 3, ...(index ? { zones: index } : {}) });
    return {
      missing: { kind: missing.kind, openQuestions: missing.openQuestions, needs: missing.needs.map((n) => ({ id: n.id, label: n[lang] })) },
      people: people.map((p) => ({ ...p, draft: questionDraft(card, p.name, missing.needs, lang) })),
    };
  }

  /** The answer a person gave, written into the task with its source ("750 mm, Huy, 08:12"). */
  answer(id: string, text: string, person: string): Card {
    const card = this.cardInProject(id);
    const now = this.now();
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const made = makeSignal({
      id: `sig_${ulid()}`, projectId: card.projectId, source: "manual", externalId: `answer:${ulid()}`, time: now.toISOString(), author: person.trim(),
      title: answerLine(text, person.trim(), hhmm), excerpt: "", kind: "decision", zoneGuess: card.zone ? [card.zone] : [], disciplineGuess: card.discipline ? [card.discipline] : [],
    });
    if (!made.ok) throw new AssistantError("bad_request", made.errors.join("; "));
    const st = this.d.store;
    const next = st.tx(() => {
      st.insertSignal(made.signal, { event: "answered" });
      st.setSignalCard(made.signal.id, card.id);
      const built = this.build(st.signalsOfCard(card.id), card, { id: card.id, now: now.toISOString(), ...this.zonesOpt(card.projectId) });
      st.saveCard(built);
      return built;
    });
    st.audit("assistant_card_state", card.projectId, "answer written into the task", card.id);
    this.emit({ projectId: card.projectId, cardIds: [card.id], reason: "signals" });
    return next;
  }

  /** Spec clauses and approved vendors' products for what a task mentions, with a submittal request draft. No prices. */
  specs(id: string, lang: "en" | "vi" = "en"): { matches: (SpecMatch & { draft: string })[] } {
    const card = this.cardInProject(id);
    const project = this.d.projects.get(card.projectId);
    const text = `${card.title}\n${card.timeline.map((l) => l.text).join("\n")}`;
    const matches = matchSpecs(text, specSources(project?.rootFolder));
    return { matches: matches.map((m) => ({ ...m, draft: submittalDraft(m, lang) })) };
  }

  /** Attach links to a task (from the context finder or specs): the card's own resources, nothing else is written. */
  attach(id: string, items: readonly { label: string; link: string }[]): Card {
    const card = this.cardInProject(id);
    const at = this.now().toISOString();
    // A path from the context finder is relative to the project folder: the card keeps the full local path.
    const root = this.d.projects.get(card.projectId)?.rootFolder;
    const full = (link: string) => (/^[a-z][a-z0-9+.-]*:/i.test(link) && !/^[a-z]:[\\/]/i.test(link)) || link.startsWith("/") || link.startsWith("\\\\") || !root ? link : join(root, ...link.split("/"));
    const add = items.map((x) => ({ label: x.label.slice(0, 200), link: full(x.link) })).filter((x) => !card.resources.some((r) => r.link === x.link));
    const next = { ...card, resources: [...card.resources, ...add], updatedAt: at } as Card;
    const errors = validateCard(next);
    if (errors.length) throw new AssistantError("bad_request", errors.join("; "));
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", card.projectId, `${add.length} links attached`, card.id);
    this.emit({ projectId: card.projectId, cardIds: [card.id], reason: "state" });
    return next;
  }

  // ------------------------------------------------------------------ Reply, issue and task from a card (BA48)

  /** A reply to the card's newest line, from its own cited lines. The text is for the person to copy: nothing is sent. */
  replyDraft(id: string, lang: "en" | "vi" = "en"): ReplyDraft {
    const card = this.mustCard(id);
    this.mustHere(card.projectId, "assistant.replyDraft");
    const draft = replyDraft(card, lang, (iso) => localDate(new Date(iso)));
    if (!draft) throw new AssistantError("bad_request", "The newest line is not a question or a request");
    return draft;
  }

  /**
   * Files a Harness issue from an open task card and links it. The issue's own signal goes on this card now, so the
   * next scan neither makes a second card for it nor opens this one again. The card is not built again (as with a
   * note), so its title and what is attached stay.
   */
  makeIssue(id: string): Card {
    const card = this.mustTask(id);
    this.mustHere(card.projectId, "assistant.replyDraft");
    const projectId = card.projectId;
    if (!projectId) throw new AssistantError("bad_request", "Put the card in a project first");
    if (!isOpen(card)) throw new AssistantError("bad_request", "Reopen the task first");
    if (card.links.issueId) throw new AssistantError("bad_request", "This task already has an issue");
    if (!this.d.issues?.add) throw new AssistantError("bad_request", "Issues are not available in this setup");
    const at = this.now().toISOString();
    const level = card.zone ? this.zonesFor(projectId)?.entries.find((z) => z.id === card.zone!.value)?.level : undefined;
    const [issue] = this.d.issues.add(projectId, [{
      title: card.title,
      description: card.timeline.map((l) => `${localDate(new Date(l.time))} ${sourceLabel(l.source)}${l.author ? `, ${l.author}` : ""}: ${l.text}`).join("\n").slice(0, ISSUE_DESCRIPTION_MAX),
      status: "open", priority: card.critical ? "critical" : "normal", labels: [], elements: [], source: { kind: "manual" }, createdBy: "You",
      ...(level ? { location: { level } } : {}),
      ...(card.discipline && ISSUE_DISCIPLINE_RE.test(card.discipline.value) ? { discipline: card.discipline.value } : {}),
      ...(card.due ? { dueDate: card.due.date } : {}),
    }]);
    if (!issue) throw new AssistantError("bad_request", "The issue was not made");
    const st = this.d.store;
    const own = this.sourceAllowed("issue", projectId) ? issueSignals(projectId, issue)[0] : undefined;
    const made = own ? makeSignal({ ...own.input, id: `sig_${ulid()}`, zoneGuess: card.zone ? [card.zone] : [], disciplineGuess: card.discipline ? [card.discipline] : [] }) : undefined;
    const next = st.tx(() => {
      let out: TaskCard = { ...card, links: { ...card.links, issueId: issue.id }, updatedAt: at };
      if (own && made?.ok && st.insertSignal(made.signal, own.hints)) {
        st.setSignalCard(made.signal.id, id);
        out = addSignalToCard(out, made.signal, at);
      }
      st.saveCard(out);
      st.addCardKeys(id, [`issue:${issue.id}`]);
      return out;
    });
    st.audit("assistant_card_state", projectId, `issue ${issue.id} made`, id);
    this.emit({ projectId, cardIds: [id], reason: "state" });
    return next;
  }

  /** "Make task" on an update: a proposed task with the same lines. */
  makeTask(id: string): Card {
    const card = this.mustCard(id);
    this.mustHere(card.projectId, "assistant.replyDraft");
    if (card.kind !== "update") throw new AssistantError("bad_request", "This card is a task already");
    const next = updateToTask(card, this.now().toISOString());
    this.d.store.saveCard(next);
    this.d.store.audit("assistant_card_state", next.projectId, "update made a task", id);
    this.emit({ projectId: next.projectId, cardIds: [id], reason: "state" });
    return next;
  }

  /** The calendar strip of a project (BA33): Outlook meetings, zone milestones and due cards of the next days. */
  calendar(projectId: string, days = CALENDAR_DAYS): AssistantCalendarDay[] {
    this.mustHere(projectId, "assistant.calendar");
    if (!this.isOn()) return [];
    const now = this.now();
    const today = localDate(now);
    const index = this.zonesFor(projectId);
    const meetings = this.d.store.meetings(projectId, new Date(now.getTime() - 86_400_000).toISOString()).map((m) => ({ ...m, date: localDate(new Date(m.start)) }));
    return calendarStrip({ today, days, cards: this.d.store.cards(projectId), meetings, ...(index ? { milestones: index.zones.milestones, zones: index } : {}) });
  }

  /** Pins a card, or sets its place by hand. */
  order(id: string, o: { pinned?: boolean; manualOrder?: number | null }): Card {
    const card = this.mustCard(id);
    const next: Card = { ...card, updatedAt: this.now().toISOString() };
    if (o.pinned !== undefined) {
      if (o.pinned) next.pinned = true;
      else delete next.pinned;
    }
    if (o.manualOrder !== undefined) {
      if (o.manualOrder === null) delete next.manualOrder;
      else next.manualOrder = o.manualOrder;
    }
    this.d.store.saveCard(next);
    this.emit({ projectId: next.projectId, cardIds: [next.id], reason: "order" });
    return next;
  }

  /**
   * A person sorts a card: its zone and/or discipline (null: back to the rules' guess). With `alias`
   * (words that appear in one of the card's signals) the words become a rule of this project, and
   * the open cards without a zone or discipline are sorted again. Without `alias`, a `suggestion`
   * may name words to confirm (the folder of a changed file); nothing is learned until they are sent.
   */
  correct(id: string, q: { zoneId?: string | null; discipline?: string | null; alias?: string }): { card: Card; alias?: { phrase: string; zoneId?: string; discipline?: string }; suggestion?: string; resorted: number } {
    const card = this.mustCard(id);
    const zones = this.zonesFor(card.projectId);
    if (q.zoneId && !zones?.byId.has(q.zoneId)) throw new AssistantError("bad_request", `No zone "${q.zoneId}" in this project's zones`);
    let discipline = q.discipline ?? undefined;
    if (discipline) {
      const fitted = fitDiscipline(discipline, zones?.zones.disciplines ?? []);
      if (!fitted) throw new AssistantError("bad_request", `The project does not list the discipline "${discipline}"`);
      discipline = fitted;
    }
    const user = (value: string): Guess => ({ value, confidence: 1, by: "user", reason: "set by you" });
    const prev: Card = { ...card };
    if (q.zoneId !== undefined) {
      if (q.zoneId) prev.zone = user(q.zoneId);
      else delete prev.zone;
    }
    if (q.discipline !== undefined) {
      if (discipline) prev.discipline = user(discipline);
      else delete prev.discipline;
    }
    const signals = this.d.store.signalsOfCard(id);
    const at = this.now().toISOString();
    const rebuilt = this.build(signals, prev, { id, now: at, ...this.zonesOpt(card.projectId) });
    this.d.store.saveCard(rebuilt);

    let alias: { phrase: string; zoneId?: string; discipline?: string } | undefined;
    let suggestion: string | undefined;
    let resorted = 0;
    if (q.alias) {
      if (!card.projectId) throw new AssistantError("bad_request", "A card of no project cannot teach an alias");
      const texts = signals.flatMap((s) => [s.signal.title, s.signal.excerpt, s.hints.path ?? ""]).filter(Boolean);
      const found = texts.map((t) => findPhrase(t, foldWithMap(t), q.alias!)[0]).find(Boolean);
      if (!found) throw new AssistantError("bad_request", "The alias must be words that appear in one of the card's sources");
      const sig = signals[0]?.signal.id;
      if (q.zoneId) {
        this.d.store.addAlias({ projectId: card.projectId, kind: "zone", phrase: found.text, value: q.zoneId, ...(sig ? { signalId: sig } : {}) });
        alias = { phrase: found.text, zoneId: q.zoneId };
      } else if (discipline) {
        this.d.store.addAlias({ projectId: card.projectId, kind: "discipline", phrase: found.text, value: discipline, ...(sig ? { signalId: sig } : {}) });
        alias = { phrase: found.text, discipline };
      }
      if (alias) resorted = this.resort(card.projectId, id);
    } else if (q.zoneId) {
      const path = signals.find((s) => s.hints.path?.includes("/"))?.hints.path;
      const folder = path?.slice(0, path.lastIndexOf("/")).split("/").pop();
      if (folder && folder.length >= 2 && folder.length <= 60) suggestion = folder;
    }
    this.emit({ projectId: card.projectId, cardIds: [id], reason: "correct" });
    const out: { card: Card; alias?: { phrase: string; zoneId?: string; discipline?: string }; suggestion?: string; resorted: number } = { card: this.d.store.getCard(id) ?? rebuilt, resorted };
    if (alias) out.alias = alias;
    if (suggestion) out.suggestion = suggestion;
    return out;
  }

  /** Sorts the signals of the open cards without a zone or discipline again (after an alias was learned). Returns how many cards got a zone or discipline. */
  private resort(projectId: string, except: string): number {
    const st = this.d.store;
    const ids: string[] = [];
    let n = 0;
    for (const card of st.cards(projectId)) {
      if (card.id === except || (card.zone && card.discipline)) continue;
      const signals = st.signalsOfCard(card.id).map((s) => {
        const cls = this.classifyOne(projectId, s.signal, s.hints);
        const signal = { ...s.signal, zoneGuess: cls.zones.slice(0, 3).map(toGuess), disciplineGuess: cls.disciplines.slice(0, 3).map(toGuess) };
        st.updateSignal(signal);
        return { ...s, signal };
      });
      const next = this.build(signals, card, { id: card.id, now: this.now().toISOString(), ...this.zonesOpt(projectId) });
      if ((!card.zone && next.zone) || (!card.discipline && next.discipline)) {
        n++;
        ids.push(card.id);
        st.saveCard(next);
      }
    }
    if (ids.length) this.emit({ projectId, cardIds: ids, reason: "correct" });
    return n;
  }
}
