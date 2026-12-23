/**
 * Scheduled checks and durable questions (roadmap/j-scheduled-checks.md, J.3.2, J.3.3, J.3.10).
 * Pure: schemas, the due-time rule, the dedup key and the audit payloads. The store (J02), the
 * service (J03) and the UI live elsewhere.
 *
 * This file must not import api.ts (api.ts spreads these schemas).
 */
import { z } from "zod";

const SCHEDULE_ID_RE = /^sch_[0-9A-Za-z]{1,40}$/;
const QUESTION_ID_RE = /^q_[0-9A-Za-z]{1,40}$/;
const Id = z.string().min(1).max(100);
const IsoTime = z.string().min(1).max(40);

export const SCHEDULE_HOSTS = ["revit", "autocad", "sketchup", "archicad", "tekla"] as const;
export type ScheduleHost = (typeof SCHEDULE_HOSTS)[number];

/** Limits of J.3.6. */
export const SCHEDULE_LIMITS = {
  questionsPerRun: 10,
  openQuestionsPerSchedule: 50,
  idsPerQuestion: 5000,
  choicesMin: 2,
  choicesMax: 6,
  textMax: 4000,
  labelMax: 200,
  runHistoryDays: 90,
} as const;

/** Who did it. `device` and `windowsUser` come from T25. */
export const ScheduleWhoSchema = z.object({
  kind: z.literal("user"),
  id: Id,
  label: z.string().max(200).optional(),
  device: z.string().max(200).optional(),
  windowsUser: z.string().max(200).optional(),
});
export type ScheduleWho = z.infer<typeof ScheduleWhoSchema>;

export const ScheduleWhenSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("daily"),
    /** PC local time, "HH:MM", 24 hours. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    /** ISO weekdays: 1 = Monday … 7 = Sunday. */
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  }),
  /** Every N hours counted from the last start. */
  z.object({ kind: z.literal("every"), hours: z.number().int().min(1).max(24) }),
]);
export type ScheduleWhen = z.infer<typeof ScheduleWhenSchema>;

export const ScheduleTargetSchema = z.discriminatedUnion("kind", [
  /** The project folder: file checks only. */
  z.object({ kind: z.literal("folder") }),
  /** An open model. `document` is a path or title the open document must match. We never open a model. */
  z.object({ kind: z.literal("model"), host: z.enum(SCHEDULE_HOSTS), document: z.string().min(1).max(500).optional() }),
]);
export type ScheduleTarget = z.infer<typeof ScheduleTargetSchema>;

export const ScheduleLimitsSchema = z.object({
  maxTokens: z.number().int().min(1),
  maxMinutes: z.number().min(1).max(24 * 60),
  maxCost: z.number().min(0).optional(),
  maxQuestionsPerRun: z.number().int().min(1).max(SCHEDULE_LIMITS.questionsPerRun).default(SCHEDULE_LIMITS.questionsPerRun),
});
export type ScheduleLimits = z.infer<typeof ScheduleLimitsSchema>;

export const ScheduleAgentSchema = z.object({
  /** Native, or an agent with delegatable === true (never googleLogin). */
  agentId: Id,
  accountId: Id.optional(),
  /** Chosen from the provider's live list when saved; never a constant in code. */
  model: z.string().min(1).max(200).optional(),
  /** Text, or "/<skill> …". */
  prompt: z.string().min(1).max(20_000),
});
export type ScheduleAgent = z.infer<typeof ScheduleAgentSchema>;

export const ScheduleSchema = z.object({
  id: z.string().regex(SCHEDULE_ID_RE),
  projectId: Id,
  title: z.string().min(1).max(200),
  enabled: z.boolean(),
  when: ScheduleWhenSchema,
  target: ScheduleTargetSchema,
  /** Check ids of the project's checks.json. */
  checks: z.union([z.literal("all"), z.literal("none"), z.array(Id).min(1).max(500)]),
  agent: ScheduleAgentSchema.optional(),
  limits: ScheduleLimitsSchema,
  /** Post the run's result to the project's Teams channel when it ends (TM03). Needs a webhook URL, and the IT policy's teamsAutoPost must not be "off". Off when left out. */
  teamsPost: z.boolean().optional(),
  /** A due time missed while the PC was off (J.3.8). */
  catchUp: z.enum(["once", "skip"]),
  /** The schedule's chat, made at the first run. */
  conversationId: Id.optional(),
  createdBy: ScheduleWhoSchema,
  createdAt: IsoTime,
  updatedAt: IsoTime,
});
export type Schedule = z.infer<typeof ScheduleSchema>;

export const SCHEDULE_RUN_STATES = ["skipped", "running", "done", "failed", "cancelled"] as const;
export const SCHEDULE_SKIP_REASONS = [
  "disabled_by_policy",
  "agent_not_allowed",
  "model_unavailable",
  "folder_missing",
  "host_not_running",
  "document_not_open",
  "previous_still_running",
  "missed_pc_off",
] as const;
export type ScheduleSkipReason = (typeof SCHEDULE_SKIP_REASONS)[number];

export const ScheduleRunSchema = z.object({
  id: Id,
  scheduleId: z.string().regex(SCHEDULE_ID_RE),
  dueAt: IsoTime,
  state: z.enum(SCHEDULE_RUN_STATES),
  skipReason: z.enum(SCHEDULE_SKIP_REASONS).optional(),
  /** The agent step's run, if any. */
  runId: Id.optional(),
  checks: z.object({ passed: z.number().int().min(0), failed: z.number().int().min(0), errors: z.number().int().min(0) }).optional(),
  /** Ids of the questions this run filed. */
  questions: z.array(z.string().regex(QUESTION_ID_RE)),
  usage: z.object({ tokens: z.number().min(0), ms: z.number().min(0), cost: z.number().min(0).optional() }).optional(),
  startedAt: IsoTime.optional(),
  endedAt: IsoTime.optional(),
});
export type ScheduleRun = z.infer<typeof ScheduleRunSchema>;

export const QuestionChoiceSchema = z.object({
  id: Id,
  label: z.string().min(1).max(SCHEDULE_LIMITS.labelMax),
  /** The message a follow-up run gets; none = only record the answer. */
  followUp: z.string().min(1).max(20_000).optional(),
  /** "Ignore this for N days": the same key is not asked again until then. */
  mute: z.object({ days: z.number().int().min(1).max(365) }).optional(),
});
export type QuestionChoice = z.infer<typeof QuestionChoiceSchema>;

/** "dismissed": a person closed it without a choice (questions.dismiss or questions.mute, J06); its key may be asked again unless muted. */
export const QUESTION_STATES = ["open", "answered", "expired", "withdrawn", "dismissed"] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];

export const QuestionSchema = z
  .object({
    id: z.string().regex(QUESTION_ID_RE),
    source: z.object({
      scheduleId: z.string().regex(SCHEDULE_ID_RE),
      scheduleRunId: Id,
      conversationId: Id,
      runId: Id.optional(),
      checkId: Id.optional(),
    }),
    /** Dedup key, see questionKey(). */
    key: z.string().regex(/^[0-9a-f]{64}$/),
    text: z.string().min(1).max(SCHEDULE_LIMITS.textMax),
    choices: z.array(QuestionChoiceSchema).min(SCHEDULE_LIMITS.choicesMin).max(SCHEDULE_LIMITS.choicesMax),
    /** For "Select in <host>". */
    objects: z
      .object({
        host: z.string().min(1).max(50),
        document: z.string().max(500).optional(),
        ids: z.array(z.union([z.string().max(200), z.number()])).max(SCHEDULE_LIMITS.idsPerQuestion),
      })
      .optional(),
    /** How many runs found it again. */
    seen: z.number().int().min(1),
    state: z.enum(QUESTION_STATES),
    expiresAt: IsoTime,
    answer: z
      .object({ choiceId: Id, note: z.string().max(4000).optional(), answeredBy: ScheduleWhoSchema, answeredAt: IsoTime })
      .optional(),
    /** Closed by a person without a choice (state "dismissed"); `mutedUntil` when it was muted. */
    dismissed: z.object({ by: ScheduleWhoSchema, at: IsoTime, mutedUntil: IsoTime.optional() }).optional(),
    createdAt: IsoTime,
    updatedAt: IsoTime,
  })
  .refine((q) => new Set(q.choices.map((c) => c.id)).size === q.choices.length, { message: "choice ids must be unique", path: ["choices"] });
export type Question = z.infer<typeof QuestionSchema>;

// ---------------------------------------------------------------- RPC (J.3.11)

/** The editing fields of a schedule: what `schedules.set` takes. `id` left out makes a new one. */
export const ScheduleInputSchema = ScheduleSchema.omit({ createdBy: true, createdAt: true, updatedAt: true, conversationId: true }).partial({ id: true });
export type ScheduleInput = z.infer<typeof ScheduleInputSchema>;

/**
 * Schedule editing, run now, mute and dismiss are UI token only. `questions.list` and `questions.get`
 * are also for a paired device with the read or approve scope; answering is `question.respond`
 * (api.ts), which a device with the approve scope may call (devices.ts).
 */
export const ScheduleRequestSchemas = {
  "schedules.list": z.object({ projectId: Id.optional() }),
  "schedules.get": z.object({ id: z.string().regex(SCHEDULE_ID_RE) }),
  "schedules.set": ScheduleInputSchema,
  "schedules.delete": z.object({ id: z.string().regex(SCHEDULE_ID_RE) }),
  "schedules.runNow": z.object({ id: z.string().regex(SCHEDULE_ID_RE) }),
  "schedules.runs": z.object({ id: z.string().regex(SCHEDULE_ID_RE), limit: z.number().int().min(1).max(500).default(50) }),
  "questions.list": z.object({ state: z.enum(QUESTION_STATES).optional(), projectId: Id.optional(), scheduleId: z.string().regex(SCHEDULE_ID_RE).optional() }),
  "questions.get": z.object({ id: z.string().regex(QUESTION_ID_RE) }),
  /** Closes an open question and does not ask its key again for `days` days. */
  "questions.mute": z.object({ id: z.string().regex(QUESTION_ID_RE), days: z.number().int().min(1).max(365) }),
  /** Closes an open question without an answer; a later run may ask it again. */
  "questions.dismiss": z.object({ id: z.string().regex(QUESTION_ID_RE) }),
};

export interface ScheduleResults {
  "schedules.list": Schedule[];
  "schedules.get": Schedule | null;
  "schedules.set": Schedule;
  "schedules.delete": { ok: boolean };
  "schedules.runNow": ScheduleRun;
  "schedules.runs": ScheduleRun[];
  "questions.list": Question[];
  "questions.get": Question | null;
  "questions.mute": Question;
  "questions.dismiss": Question;
}

/** What `question.respond` (api.ts) answers. For a durable question: the stored question and the follow-up run it started, if any. */
export interface QuestionRespondResult {
  ok: boolean;
  question?: Question;
  /** Set when the chosen choice has a follow-up: the run started in the schedule's chat, or why none could start. */
  followUp?: { conversationId: string; runId?: string; error?: string };
}

// ---------------------------------------------------------------- Event payloads (J.3.10)

/** schedule.changed: a schedule was created, edited, switched on or off, or deleted. */
export interface ScheduleChangedPayload {
  scheduleId: string;
  projectId: string;
  title: string;
  change: "created" | "edited" | "enabled" | "disabled" | "deleted";
  /** For example "daily 02:00 Mon–Fri" (see describeWhen). */
  when?: string;
}

/** schedule.run: one due time of a schedule started, was skipped, or ended. */
export interface ScheduleRunPayload {
  scheduleId: string;
  scheduleRunId: string;
  title: string;
  phase: "started" | "skipped" | "ended";
  /** The due time, ISO. */
  dueAt: string;
  /** Local "HH:MM" of the due time, for the detail line. Optional; the audit falls back to dueAt. */
  dueLocal?: string;
  /** The open document or the project folder. */
  target?: string;
  skipReason?: ScheduleSkipReason;
  state?: ScheduleRun["state"];
  checks?: { passed: number; failed: number; errors: number };
  questions?: number;
  tokens?: number;
}

// ---------------------------------------------------------------- Describing a schedule

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "daily 02:00 Mon–Fri", "daily 07:30 Mon, Wed", "every 4 h". Runs of three or more days become a range. */
export function describeWhen(when: ScheduleWhen): string {
  if (when.kind === "every") return `every ${when.hours} h`;
  const days = [...new Set(when.days)].sort((a, b) => a - b);
  if (days.length === 7) return `daily ${when.time}`;
  const name = (d: number) => DAY_NAMES[d - 1]!;
  const parts: string[] = [];
  for (let i = 0; i < days.length; ) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === days[j]! + 1) j++;
    parts.push(j - i >= 2 ? `${name(days[i]!)}–${name(days[j]!)}` : days.slice(i, j + 1).map(name).join(", "));
    i = j + 1;
  }
  return `daily ${when.time} ${parts.join(", ")}`;
}

// ---------------------------------------------------------------- nextDue (J.3.3)

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

/** Offset of the zone from UTC at an instant, in ms (local wall time = instant + offset). Whole seconds. */
export function zoneOffsetMs(instantMs: number, tz: string): number {
  const t = Math.floor(instantMs / 1000) * 1000;
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(t))) if (part.type !== "literal") p[part.type] = Number(part.value);
  const wall = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return wall - t;
}

/**
 * The instant of a wall-clock time in a zone. In a daylight-saving gap (the time does not exist)
 * it is the first valid minute after the gap starts, i.e. the moment the clock jumps. When the
 * time occurs twice (the clocks go back) it is the first occurrence.
 */
function wallToInstant(wallMs: number, tz: string): number {
  const before = zoneOffsetMs(wallMs - 36 * HOUR, tz);
  const after = zoneOffsetMs(wallMs + 36 * HOUR, tz);
  const valid = [...new Set([before, after])].map((o) => wallMs - o).filter((c) => zoneOffsetMs(c, tz) === wallMs - c);
  if (valid.length) return Math.min(...valid);
  // Gap: find the first minute where the offset is no longer the one before the jump.
  let lo = Math.floor((wallMs - before - 2 * DAY) / MIN);
  let hi = Math.floor((wallMs - after + 2 * DAY) / MIN);
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (zoneOffsetMs(mid * MIN, tz) === before) lo = mid;
    else hi = mid;
  }
  return hi * MIN;
}

/**
 * The next due time strictly after `after`, or null for a schedule that can never be due.
 * "daily": in the zone's local time on the listed ISO weekdays; a time in a daylight-saving gap
 * runs at the first valid minute after the gap starts; a time that occurs twice runs once (at the
 * first occurrence). "every": `after` plus N hours (pass the last start).
 */
export function nextDue(schedule: Pick<Schedule, "when">, after: Date, tz: string): Date | null {
  const w = schedule.when;
  const a = after.getTime();
  if (Number.isNaN(a)) return null;
  if (w.kind === "every") {
    if (!Number.isFinite(w.hours) || w.hours <= 0) return null;
    return new Date(a + w.hours * HOUR);
  }
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(w.time);
  const days = new Set(w.days.filter((d) => d >= 1 && d <= 7));
  if (!m || days.size === 0) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  const localDay0 = Math.floor((a + zoneOffsetMs(a, tz)) / DAY) * DAY; // local midnight of `after`, as a UTC-style number
  for (let i = 0; i <= 9; i++) {
    const dayMs = localDay0 + i * DAY;
    const dow = new Date(dayMs).getUTCDay() || 7;
    if (!days.has(dow)) continue;
    const at = wallToInstant(dayMs + minutes * MIN, tz);
    if (at > a) return new Date(at);
  }
  return null;
}

// ---------------------------------------------------------------- Dedup key (J.3.6)

/** SHA-256 of a string as lowercase hex. Pure, so the UI and the Core give the same key. */
export function sha256Hex(input: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bytes = new TextEncoder().encode(input);
  const total = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor((bytes.length * 8) / 2 ** 32));
  view.setUint32(total - 4, (bytes.length * 8) >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0;
    H[1] = (H[1]! + b) >>> 0;
    H[2] = (H[2]! + c) >>> 0;
    H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0;
    H[5] = (H[5]! + f) >>> 0;
    H[6] = (H[6]! + g) >>> 0;
    H[7] = (H[7]! + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, "0")).join("");
}

export interface QuestionKeyInput {
  scheduleId: string;
  /** A finding of a check: the key follows the check, not the wording. */
  checkId?: string;
  /** Free-form question: the key follows the text (whitespace and case folded). Ignored when checkId is set. */
  text?: string;
  host?: string;
  document?: string;
  /** Element ids the question is about, in any order. */
  ids?: readonly (string | number)[];
}

/** Dedup key of a question: the same schedule, check (or text) and set of elements give the same key whatever the order of the ids. */
export function questionKey(input: QuestionKeyInput): string {
  const ids = [...new Set((input.ids ?? []).map((i) => String(i)))].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const subject = input.checkId ? ["check", input.checkId] : ["text", (input.text ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase()];
  return sha256Hex(JSON.stringify(["q1", input.scheduleId, subject, input.host ?? "", input.document ?? "", ids]));
}
