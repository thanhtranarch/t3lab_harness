/**
 * The pure part of the scheduled checks UI (roadmap/j-scheduled-checks.md, J07): the editor's
 * draft and its checks, which agents a schedule may name, and the lines the lists show.
 * No React and no Core: SchedulesView.tsx renders these, the tests call them directly.
 */
import {
  NATIVE_AGENT_ID,
  SCHEDULE_LIMITS,
  type AgentDescriptor,
  type Question,
  type Schedule,
  type ScheduleHost,
  type ScheduleInput,
  type ScheduleRun,
  type ScheduleSkipReason,
  type ScheduleWhen,
  type ScheduleWho,
} from "@t3lab/protocol";
import { t, type MessageKey } from "../i18n";

/** Defaults of J.3.9 for a new schedule. All editable; the Core caps them. */
export const SCHEDULE_DEFAULTS = { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: SCHEDULE_LIMITS.questionsPerRun, time: "02:00", days: [1, 2, 3, 4, 5], hours: 4 } as const;

/** Days a muted question stays quiet, offered in the "Needs you" list. */
export const MUTE_DAYS = [1, 7, 30] as const;

export interface ScheduleDraft {
  /** Set when editing; absent for a new schedule. */
  id?: string;
  title: string;
  enabled: boolean;
  whenKind: "daily" | "every";
  time: string;
  days: number[];
  hours: string;
  targetKind: "folder" | "model";
  host: ScheduleHost;
  document: string;
  checksMode: "all" | "some" | "none";
  checkIds: string[];
  agentOn: boolean;
  agentId: string;
  accountId: string;
  model: string;
  prompt: string;
  maxTokens: string;
  maxMinutes: string;
  maxCost: string;
  maxQuestionsPerRun: string;
  catchUp: "once" | "skip";
}

export function emptyDraft(): ScheduleDraft {
  return {
    title: "",
    enabled: true,
    whenKind: "daily",
    time: SCHEDULE_DEFAULTS.time,
    days: [...SCHEDULE_DEFAULTS.days],
    hours: String(SCHEDULE_DEFAULTS.hours),
    targetKind: "model",
    host: "revit",
    document: "",
    checksMode: "all",
    checkIds: [],
    agentOn: false,
    agentId: NATIVE_AGENT_ID,
    accountId: "",
    model: "",
    prompt: "",
    maxTokens: String(SCHEDULE_DEFAULTS.maxTokens),
    maxMinutes: String(SCHEDULE_DEFAULTS.maxMinutes),
    maxCost: "",
    maxQuestionsPerRun: String(SCHEDULE_DEFAULTS.maxQuestionsPerRun),
    catchUp: "once",
  };
}

export function draftOf(s: Schedule): ScheduleDraft {
  const base = emptyDraft();
  return {
    ...base,
    id: s.id,
    title: s.title,
    enabled: s.enabled,
    whenKind: s.when.kind,
    ...(s.when.kind === "daily" ? { time: s.when.time, days: [...s.when.days].sort((a, b) => a - b) } : { hours: String(s.when.hours) }),
    targetKind: s.target.kind,
    ...(s.target.kind === "model" ? { host: s.target.host, document: s.target.document ?? "" } : {}),
    checksMode: Array.isArray(s.checks) ? "some" : s.checks,
    checkIds: Array.isArray(s.checks) ? [...s.checks] : [],
    agentOn: !!s.agent,
    ...(s.agent ? { agentId: s.agent.agentId, accountId: s.agent.accountId ?? "", model: s.agent.model ?? "", prompt: s.agent.prompt } : {}),
    maxTokens: String(s.limits.maxTokens),
    maxMinutes: String(s.limits.maxMinutes),
    maxCost: s.limits.maxCost === undefined ? "" : String(s.limits.maxCost),
    maxQuestionsPerRun: String(s.limits.maxQuestionsPerRun),
    catchUp: s.catchUp,
  };
}

/** The field a draft fails on, with its message, or the input `schedules.set` takes. */
export type DraftResult = { ok: true; input: ScheduleInput } | { ok: false; field: keyof ScheduleDraft; message: MessageKey };

const int = (s: string) => (/^\s*\d+\s*$/.test(s) ? Number(s) : NaN);

export function inputOf(d: ScheduleDraft, projectId: string, opts: { choosesModel?: boolean } = {}): DraftResult {
  const fail = (field: keyof ScheduleDraft, message: MessageKey): DraftResult => ({ ok: false, field, message });
  const title = d.title.trim();
  if (!title) return fail("title", "sched.errTitle");
  let when: ScheduleWhen;
  if (d.whenKind === "daily") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)) return fail("time", "sched.errTime");
    if (!d.days.length) return fail("days", "sched.errDays");
    when = { kind: "daily", time: d.time, days: [...new Set(d.days)].sort((a, b) => a - b) as (1 | 2 | 3 | 4 | 5 | 6 | 7)[] };
  } else {
    const h = int(d.hours);
    if (!(h >= 1 && h <= 24)) return fail("hours", "sched.errHours");
    when = { kind: "every", hours: h };
  }
  if (d.checksMode === "some" && !d.checkIds.length) return fail("checkIds", "sched.errChecks");
  if (d.checksMode === "none" && !d.agentOn) return fail("checksMode", "sched.errNothing");
  let agent: ScheduleInput["agent"];
  if (d.agentOn) {
    if (!d.agentId) return fail("agentId", "sched.errAgent");
    if (opts.choosesModel && (!d.accountId || !d.model)) return fail("model", "sched.errModel");
    if (!d.prompt.trim()) return fail("prompt", "sched.errPrompt");
    agent = { agentId: d.agentId, ...(opts.choosesModel && d.accountId ? { accountId: d.accountId } : {}), ...(opts.choosesModel && d.model ? { model: d.model } : {}), prompt: d.prompt.trim() };
  }
  const maxTokens = int(d.maxTokens);
  if (!(maxTokens >= 1)) return fail("maxTokens", "sched.errTokens");
  const maxMinutes = Number(d.maxMinutes);
  if (!d.maxMinutes.trim() || !(maxMinutes >= 1 && maxMinutes <= 24 * 60)) return fail("maxMinutes", "sched.errMinutes");
  const maxCost = d.maxCost.trim() ? Number(d.maxCost) : undefined;
  if (maxCost !== undefined && !(maxCost >= 0)) return fail("maxCost", "sched.errCost");
  const maxQuestionsPerRun = int(d.maxQuestionsPerRun);
  if (!(maxQuestionsPerRun >= 1 && maxQuestionsPerRun <= SCHEDULE_LIMITS.questionsPerRun)) return fail("maxQuestionsPerRun", "sched.errQuestions");
  return {
    ok: true,
    input: {
      ...(d.id ? { id: d.id } : {}),
      projectId,
      title,
      enabled: d.enabled,
      when,
      target: d.targetKind === "folder" ? { kind: "folder" } : { kind: "model", host: d.host, ...(d.document.trim() ? { document: d.document.trim() } : {}) },
      checks: d.checksMode === "some" ? [...d.checkIds] : d.checksMode,
      ...(agent ? { agent } : {}),
      limits: { maxTokens, maxMinutes, ...(maxCost !== undefined ? { maxCost } : {}), maxQuestionsPerRun },
      catchUp: d.catchUp,
    },
  };
}

/**
 * Agents a schedule may name (J.1, rule 9): the native agent, or one with "Can be delegated to" on.
 * An agent that signs in with a Google consumer account is never listed, whatever its switch says.
 */
export function scheduleAgents(agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  return agents.filter((a) => a.id === NATIVE_AGENT_ID || (!a.googleLogin && a.delegatable === true && a.enabled !== false));
}

const DAY_KEYS: MessageKey[] = ["sched.d1", "sched.d2", "sched.d3", "sched.d4", "sched.d5", "sched.d6", "sched.d7"];
export const dayName = (d: number): string => t(DAY_KEYS[d - 1] ?? "sched.d1");

/** "Daily at 02:00, Mon–Fri", "Every 4 h". Runs of three or more days become a range. */
export function whenLine(when: ScheduleWhen): string {
  if (when.kind === "every") return t("sched.everyLine", { hours: when.hours });
  const days = [...new Set(when.days)].sort((a, b) => a - b);
  if (days.length === 7) return t("sched.dailyAll", { time: when.time });
  const parts: string[] = [];
  for (let i = 0; i < days.length; ) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === days[j]! + 1) j++;
    parts.push(j - i >= 2 ? `${dayName(days[i]!)}–${dayName(days[j]!)}` : days.slice(i, j + 1).map(dayName).join(", "));
    i = j + 1;
  }
  return t("sched.dailyDays", { time: when.time, days: parts.join(", ") });
}

const SKIP_KEY: Record<ScheduleSkipReason, MessageKey> = {
  disabled_by_policy: "sched.skipPolicy",
  agent_not_allowed: "sched.skipAgent",
  model_unavailable: "sched.skipModel",
  folder_missing: "sched.skipFolder",
  host_not_running: "sched.skipHost",
  document_not_open: "sched.skipDocument",
  previous_still_running: "sched.skipPrevious",
  missed_pc_off: "sched.skipPcOff",
};
export const skipText = (r: ScheduleSkipReason): string => t(SKIP_KEY[r]);

export const RUN_STATE: Record<ScheduleRun["state"], [string, MessageKey]> = {
  skipped: ["t3-status--ring", "sched.sSkipped"],
  running: ["t3-status--run", "common.running"],
  done: ["t3-status--ok", "common.done"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "sched.sCancelled"],
};

/** What one run found: "2 of 5 checks failed, 3 questions, 41,200 tokens", or why it was skipped. */
export function runResult(r: ScheduleRun): string {
  if (r.state === "skipped") return r.skipReason ? skipText(r.skipReason) : "";
  const parts: string[] = [];
  if (r.checks) {
    const total = r.checks.passed + r.checks.failed + r.checks.errors;
    parts.push(r.checks.failed || r.checks.errors ? t("sched.checksFailed", { failed: r.checks.failed + r.checks.errors, total }) : t("sched.checksPassed", { count: total }));
  }
  parts.push(t("sched.nQuestions", { count: r.questions.length }));
  if (r.usage?.tokens) parts.push(t("sched.nTokens", { count: Math.round(r.usage.tokens) }));
  return parts.join(", ");
}

/** "09:41" today, else "8 Dec 09:41", in the UI language. */
export function shortTime(iso: string | undefined, now = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === now.toDateString()) return hm;
  return t("sched.dayTime", { day: d.getDate(), month: d.getMonth() + 1, time: hm });
}

export const whoName = (w: ScheduleWho | undefined): string => (w ? w.device ?? w.label ?? w.windowsUser ?? w.id : "");

/** The line under a closed question: who chose what and when, or why it closed. */
export function closedLine(q: Question, now = new Date()): string {
  switch (q.state) {
    case "answered": {
      const label = q.choices.find((c) => c.id === q.answer?.choiceId)?.label ?? q.answer?.choiceId ?? "";
      return t("sched.answeredLine", { choice: label, who: whoName(q.answer?.answeredBy), time: shortTime(q.answer?.answeredAt, now) });
    }
    case "expired":
      return t("sched.expiredLine", { time: shortTime(q.expiresAt, now) });
    case "withdrawn":
      return t("sched.withdrawnLine");
    case "dismissed":
      return q.dismissed?.mutedUntil
        ? t("sched.mutedLine", { who: whoName(q.dismissed.by), until: shortTime(q.dismissed.mutedUntil, now) })
        : t("sched.dismissedLine", { who: whoName(q.dismissed?.by), time: shortTime(q.dismissed?.at, now) });
    default:
      return "";
  }
}

export interface QuestionGroup {
  scheduleId: string;
  title: string;
  projectId?: string;
  questions: Question[];
}

/** Questions grouped by schedule, newest first in each group and groups by their newest question. */
export function groupQuestions(questions: readonly Question[], schedules: readonly Schedule[]): QuestionGroup[] {
  const by = new Map<string, QuestionGroup>();
  const sorted = [...questions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const q of sorted) {
    const id = q.source.scheduleId;
    let g = by.get(id);
    if (!g) {
      const s = schedules.find((x) => x.id === id);
      g = { scheduleId: id, title: s?.title ?? t("sched.deletedSchedule"), ...(s ? { projectId: s.projectId } : {}), questions: [] };
      by.set(id, g);
    }
    g.questions.push(q);
  }
  return [...by.values()];
}

/** Element ids a "Select in Revit" can send: the add-in takes whole numbers. */
export function revitIds(q: Question): number[] {
  if (q.objects?.host !== "revit") return [];
  return q.objects.ids.map((i) => (typeof i === "number" ? i : Number(i))).filter((n) => Number.isInteger(n));
}
