/**
 * Store for scheduled checks (roadmap/j-scheduled-checks.md, J.3.2 and J.3.6): schedules, their
 * runs and durable questions, in SQLite. No timer and no run logic here (J03, J04).
 *
 * Questions are deduplicated by `key` among the open ones of a schedule. A question answered with a
 * choice that has `mute` keeps its key silent until the mute ends. Time comes from an injected clock
 * so tests and the service agree.
 */
import {
  QuestionChoiceSchema,
  SCHEDULE_LIMITS,
  ScheduleInputSchema,
  type Question,
  type QuestionChoice,
  type QuestionState,
  type Schedule,
  type ScheduleInput,
  type ScheduleRun,
  type ScheduleWho,
} from "@t3lab/protocol";
import { ulid } from "ulid";
import type { Db } from "../db/database.js";

/** Default life of a question [ASSUMPTION: 7 days, J.3.6]. */
export const QUESTION_TTL_DAYS = 7;
/** Schedules per project (J.3.9). */
export const MAX_SCHEDULES_PER_PROJECT = 10;

export class ScheduleStoreError extends Error {
  constructor(
    readonly code: "not_found" | "limit" | "invalid" | "already_answered" | "not_open" | "bad_choice",
    message: string,
  ) {
    super(message);
    this.name = "ScheduleStoreError";
  }
}

const DAY_MS = 86_400_000;

type ScheduleBody = Omit<Schedule, "id" | "projectId" | "title" | "enabled" | "conversationId" | "createdAt" | "updatedAt">;

interface ScheduleRow {
  id: string;
  project_id: string;
  title: string;
  enabled: number;
  conversation_id: string | null;
  body_json: string;
  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: string;
  schedule_id: string;
  due_at: string;
  state: string;
  skip_reason: string | null;
  run_id: string | null;
  checks_json: string | null;
  questions_json: string;
  usage_json: string | null;
  started_at: string | null;
  ended_at: string | null;
}

interface QuestionRow {
  id: string;
  schedule_id: string;
  project_id: string;
  schedule_run_id: string;
  conversation_id: string;
  run_id: string | null;
  check_id: string | null;
  key: string;
  text: string;
  choices_json: string;
  objects_json: string | null;
  seen: number;
  state: string;
  expires_at: string;
  answer_json: string | null;
  muted_until: string | null;
  created_at: string;
  updated_at: string;
}

const toSchedule = (r: ScheduleRow): Schedule => ({
  ...(JSON.parse(r.body_json) as ScheduleBody),
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  enabled: r.enabled === 1,
  ...(r.conversation_id ? { conversationId: r.conversation_id } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toRun = (r: RunRow): ScheduleRun => ({
  id: r.id,
  scheduleId: r.schedule_id,
  dueAt: r.due_at,
  state: r.state as ScheduleRun["state"],
  ...(r.skip_reason ? { skipReason: r.skip_reason as ScheduleRun["skipReason"] } : {}),
  ...(r.run_id ? { runId: r.run_id } : {}),
  ...(r.checks_json ? { checks: JSON.parse(r.checks_json) as NonNullable<ScheduleRun["checks"]> } : {}),
  questions: JSON.parse(r.questions_json) as string[],
  ...(r.usage_json ? { usage: JSON.parse(r.usage_json) as NonNullable<ScheduleRun["usage"]> } : {}),
  ...(r.started_at ? { startedAt: r.started_at } : {}),
  ...(r.ended_at ? { endedAt: r.ended_at } : {}),
});

/** answer_json holds the answer, or `{ dismissed }` for a question a person closed without a choice. */
type Closed = NonNullable<Question["answer"]> | { dismissed: NonNullable<Question["dismissed"]> };
const closedOf = (json: string | null): Pick<Question, "answer" | "dismissed"> => {
  if (!json) return {};
  const v = JSON.parse(json) as Closed;
  return "dismissed" in v ? { dismissed: v.dismissed } : { answer: v };
};

const toQuestion = (r: QuestionRow): Question => ({
  id: r.id,
  source: {
    scheduleId: r.schedule_id,
    scheduleRunId: r.schedule_run_id,
    conversationId: r.conversation_id,
    ...(r.run_id ? { runId: r.run_id } : {}),
    ...(r.check_id ? { checkId: r.check_id } : {}),
  },
  key: r.key,
  text: r.text,
  choices: JSON.parse(r.choices_json) as QuestionChoice[],
  ...(r.objects_json ? { objects: JSON.parse(r.objects_json) as NonNullable<Question["objects"]> } : {}),
  seen: r.seen,
  state: r.state as QuestionState,
  expiresAt: r.expires_at,
  ...closedOf(r.answer_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface FileQuestionInput {
  scheduleId: string;
  scheduleRunId: string;
  /** The schedule's chat. */
  conversationId: string;
  runId?: string;
  checkId?: string;
  /** From questionKey(). */
  key: string;
  text: string;
  choices: QuestionChoice[];
  objects?: Question["objects"];
  /** Overrides the default life of a question. */
  ttlDays?: number;
}

export type FileQuestionResult =
  | { status: "created"; question: Question }
  /** An open question with the same key: `seen`, text and objects were updated. */
  | { status: "seen"; question: Question }
  /** The key was answered with a mute that has not ended. Nothing was filed. */
  | { status: "muted"; until: string };

export interface QuestionFilter {
  state?: QuestionState;
  projectId?: string;
  scheduleId?: string;
}

export class ScheduleStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private iso(): string {
    return this.now().toISOString();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // ------------------------------------------------------------ Schedules

  /** Creates a schedule, or edits the one with `input.id` (its chat, creator and creation time stay). */
  save(inputRaw: ScheduleInput, by: ScheduleWho): Schedule {
    const parsed = ScheduleInputSchema.safeParse(inputRaw);
    if (!parsed.success) throw new ScheduleStoreError("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const input = parsed.data;
    const { id, projectId, title, enabled, ...body } = input;
    const now = this.iso();
    return this.tx(() => {
      if (id) {
        const row = this.db.prepare("SELECT * FROM schedule WHERE id = ?").get(id) as ScheduleRow | undefined;
        if (!row) throw new ScheduleStoreError("not_found", `Schedule ${id} does not exist`);
        if (row.project_id !== projectId) throw new ScheduleStoreError("invalid", "A schedule cannot move to another project");
        const old = JSON.parse(row.body_json) as ScheduleBody;
        const stored: ScheduleBody = { ...body, createdBy: old.createdBy };
        this.db
          .prepare("UPDATE schedule SET title = ?, enabled = ?, body_json = ?, updated_at = ? WHERE id = ?")
          .run(title, enabled ? 1 : 0, JSON.stringify(stored), now, id);
        return this.mustGet(id);
      }
      const count = (this.db.prepare("SELECT COUNT(*) AS n FROM schedule WHERE project_id = ?").get(projectId) as { n: number }).n;
      if (count >= MAX_SCHEDULES_PER_PROJECT) throw new ScheduleStoreError("limit", `A project has at most ${MAX_SCHEDULES_PER_PROJECT} schedules`);
      const newId = `sch_${ulid()}`;
      const stored: ScheduleBody = { ...body, createdBy: by };
      try {
        this.db
          .prepare("INSERT INTO schedule (id, project_id, title, enabled, conversation_id, body_json, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)")
          .run(newId, projectId, title, enabled ? 1 : 0, JSON.stringify(stored), now, now);
      } catch (err) {
        if (String(err).includes("FOREIGN KEY")) throw new ScheduleStoreError("not_found", `Project ${projectId} does not exist`);
        throw err;
      }
      return this.mustGet(newId);
    });
  }

  private mustGet(id: string): Schedule {
    const s = this.get(id);
    if (!s) throw new ScheduleStoreError("not_found", `Schedule ${id} does not exist`);
    return s;
  }

  get(id: string): Schedule | null {
    const row = this.db.prepare("SELECT * FROM schedule WHERE id = ?").get(id) as ScheduleRow | undefined;
    return row ? toSchedule(row) : null;
  }

  list(filter: { projectId?: string; enabled?: boolean } = {}): Schedule[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.projectId) {
      where.push("project_id = ?");
      args.push(filter.projectId);
    }
    if (filter.enabled !== undefined) {
      where.push("enabled = ?");
      args.push(filter.enabled ? 1 : 0);
    }
    const sql = `SELECT * FROM schedule${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at, id`;
    return (this.db.prepare(sql).all(...args) as unknown as ScheduleRow[]).map(toSchedule);
  }

  setEnabled(id: string, enabled: boolean): Schedule {
    const r = this.db.prepare("UPDATE schedule SET enabled = ?, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, this.iso(), id);
    if (r.changes === 0) throw new ScheduleStoreError("not_found", `Schedule ${id} does not exist`);
    return this.mustGet(id);
  }

  /** The schedule's chat, made at its first run. Set once. */
  setConversation(id: string, conversationId: string): Schedule {
    const r = this.db.prepare("UPDATE schedule SET conversation_id = ? WHERE id = ?").run(conversationId, id);
    if (r.changes === 0) throw new ScheduleStoreError("not_found", `Schedule ${id} does not exist`);
    return this.mustGet(id);
  }

  /** Deletes a schedule with its runs and questions. */
  delete(id: string): boolean {
    return this.db.prepare("DELETE FROM schedule WHERE id = ?").run(id).changes > 0;
  }

  // ------------------------------------------------------------ Runs

  /** Records one due time. Pass `state: "running"` with `startedAt`, or `skipped` with a reason. */
  createRun(input: { scheduleId: string; dueAt: string; state: ScheduleRun["state"]; skipReason?: ScheduleRun["skipReason"]; startedAt?: string; endedAt?: string }): ScheduleRun {
    const id = `sr_${ulid()}`;
    const now = this.iso();
    const startedAt = input.startedAt ?? (input.state === "running" ? now : undefined);
    const endedAt = input.endedAt ?? (input.state === "skipped" ? now : undefined);
    try {
      this.db
        .prepare("INSERT INTO schedule_run (id, schedule_id, due_at, state, skip_reason, questions_json, started_at, ended_at) VALUES (?, ?, ?, ?, ?, '[]', ?, ?)")
        .run(id, input.scheduleId, input.dueAt, input.state, input.skipReason ?? null, startedAt ?? null, endedAt ?? null);
    } catch (err) {
      if (String(err).includes("FOREIGN KEY")) throw new ScheduleStoreError("not_found", `Schedule ${input.scheduleId} does not exist`);
      throw err;
    }
    return this.mustGetRun(id);
  }

  /** Changes the state and result fields of a run. Setting a final state without `endedAt` stamps it now. */
  updateRun(id: string, patch: Partial<Pick<ScheduleRun, "state" | "skipReason" | "runId" | "checks" | "usage" | "startedAt" | "endedAt">>): ScheduleRun {
    const cur = this.mustGetRun(id);
    const next: ScheduleRun = { ...cur, ...patch };
    if (patch.state && patch.state !== "running" && !next.endedAt) next.endedAt = this.iso();
    this.db
      .prepare("UPDATE schedule_run SET state = ?, skip_reason = ?, run_id = ?, checks_json = ?, usage_json = ?, started_at = ?, ended_at = ? WHERE id = ?")
      .run(
        next.state,
        next.skipReason ?? null,
        next.runId ?? null,
        next.checks ? JSON.stringify(next.checks) : null,
        next.usage ? JSON.stringify(next.usage) : null,
        next.startedAt ?? null,
        next.endedAt ?? null,
        id,
      );
    return this.mustGetRun(id);
  }

  private mustGetRun(id: string): ScheduleRun {
    const r = this.getRun(id);
    if (!r) throw new ScheduleStoreError("not_found", `Schedule run ${id} does not exist`);
    return r;
  }

  getRun(id: string): ScheduleRun | null {
    const row = this.db.prepare("SELECT * FROM schedule_run WHERE id = ?").get(id) as RunRow | undefined;
    return row ? toRun(row) : null;
  }

  /** Newest due time first. */
  runs(scheduleId: string, limit = 50): ScheduleRun[] {
    return (this.db.prepare("SELECT * FROM schedule_run WHERE schedule_id = ? ORDER BY due_at DESC, id DESC LIMIT ?").all(scheduleId, limit) as unknown as RunRow[]).map(toRun);
  }

  /** The newest run of a schedule, or null. */
  lastRun(scheduleId: string): ScheduleRun | null {
    return this.runs(scheduleId, 1)[0] ?? null;
  }

  /** Runs of a schedule that are still `running`. */
  runningRuns(scheduleId?: string): ScheduleRun[] {
    const rows = scheduleId
      ? this.db.prepare("SELECT * FROM schedule_run WHERE state = 'running' AND schedule_id = ?").all(scheduleId)
      : this.db.prepare("SELECT * FROM schedule_run WHERE state = 'running'").all();
    return (rows as unknown as RunRow[]).map(toRun);
  }

  /** At Core start: a run left `running` by a crash or restart can no longer be going. Returns how many. */
  cancelStaleRuns(): number {
    return this.db.prepare("UPDATE schedule_run SET state = 'cancelled', ended_at = ? WHERE state = 'running'").run(this.iso()).changes as number;
  }

  /** Deletes finished runs older than `days` (90 by default). Returns how many. */
  cleanupRuns(days: number = SCHEDULE_LIMITS.runHistoryDays): number {
    const cutoff = new Date(this.now().getTime() - days * DAY_MS).toISOString();
    return this.db.prepare("DELETE FROM schedule_run WHERE state != 'running' AND COALESCE(ended_at, started_at, due_at) < ?").run(cutoff).changes as number;
  }

  // ------------------------------------------------------------ Questions

  /**
   * Files a question, or finds the open one with the same key and records that it was seen again.
   * A key muted by an earlier answer is not filed until the mute ends. A new question counts against
   * the schedule's cap of open questions: the oldest ones expire first.
   */
  fileQuestion(input: FileQuestionInput): FileQuestionResult {
    if (input.text.length < 1 || input.text.length > SCHEDULE_LIMITS.textMax) throw new ScheduleStoreError("invalid", `Question text must be 1–${SCHEDULE_LIMITS.textMax} characters`);
    const choices = input.choices;
    if (choices.length < SCHEDULE_LIMITS.choicesMin || choices.length > SCHEDULE_LIMITS.choicesMax) throw new ScheduleStoreError("invalid", `A question has ${SCHEDULE_LIMITS.choicesMin}–${SCHEDULE_LIMITS.choicesMax} choices`);
    for (const c of choices) {
      const p = QuestionChoiceSchema.safeParse(c);
      if (!p.success) throw new ScheduleStoreError("invalid", `Choice ${c.id}: ${p.error.issues[0]?.message ?? "invalid"}`);
    }
    if (new Set(choices.map((c) => c.id)).size !== choices.length) throw new ScheduleStoreError("invalid", "Choice ids must be unique");
    if (input.objects && input.objects.ids.length > SCHEDULE_LIMITS.idsPerQuestion) throw new ScheduleStoreError("invalid", `At most ${SCHEDULE_LIMITS.idsPerQuestion} object ids`);
    const nowDate = this.now();
    const now = nowDate.toISOString();

    return this.tx(() => {
      const schedule = this.db.prepare("SELECT project_id FROM schedule WHERE id = ?").get(input.scheduleId) as { project_id: string } | undefined;
      if (!schedule) throw new ScheduleStoreError("not_found", `Schedule ${input.scheduleId} does not exist`);

      const open = this.db.prepare("SELECT * FROM question WHERE schedule_id = ? AND key = ? AND state = 'open'").get(input.scheduleId, input.key) as QuestionRow | undefined;
      if (open) {
        this.db
          .prepare("UPDATE question SET seen = seen + 1, text = ?, objects_json = ?, updated_at = ? WHERE id = ?")
          .run(input.text, input.objects ? JSON.stringify(input.objects) : null, now, open.id);
        return { status: "seen" as const, question: this.mustGetQuestion(open.id) };
      }

      const muted = this.db
        .prepare("SELECT MAX(muted_until) AS until FROM question WHERE schedule_id = ? AND key = ? AND state IN ('answered', 'dismissed') AND muted_until > ?")
        .get(input.scheduleId, input.key, now) as { until: string | null };
      if (muted.until) return { status: "muted" as const, until: muted.until };

      // Cap of open questions per schedule: expire the oldest to make room for this one.
      const room = SCHEDULE_LIMITS.openQuestionsPerSchedule - 1;
      this.db
        .prepare(
          `UPDATE question SET state = 'expired', updated_at = ? WHERE id IN (
             SELECT id FROM question WHERE schedule_id = ? AND state = 'open' ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)`,
        )
        .run(now, input.scheduleId, room);

      const id = `q_${ulid()}`;
      const expiresAt = new Date(nowDate.getTime() + (input.ttlDays ?? QUESTION_TTL_DAYS) * DAY_MS).toISOString();
      this.db
        .prepare(
          `INSERT INTO question (id, schedule_id, project_id, schedule_run_id, conversation_id, run_id, check_id, key, text, choices_json, objects_json, seen, state, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'open', ?, ?, ?)`,
        )
        .run(
          id,
          input.scheduleId,
          schedule.project_id,
          input.scheduleRunId,
          input.conversationId,
          input.runId ?? null,
          input.checkId ?? null,
          input.key,
          input.text,
          JSON.stringify(choices),
          input.objects ? JSON.stringify(input.objects) : null,
          expiresAt,
          now,
          now,
        );
      const run = this.getRun(input.scheduleRunId);
      if (run) this.db.prepare("UPDATE schedule_run SET questions_json = ? WHERE id = ?").run(JSON.stringify([...run.questions, id]), run.id);
      return { status: "created" as const, question: this.mustGetQuestion(id) };
    });
  }

  private mustGetQuestion(id: string): Question {
    const q = this.getQuestion(id);
    if (!q) throw new ScheduleStoreError("not_found", `Question ${id} does not exist`);
    return q;
  }

  getQuestion(id: string): Question | null {
    const row = this.db.prepare("SELECT * FROM question WHERE id = ?").get(id) as QuestionRow | undefined;
    return row ? toQuestion(row) : null;
  }

  /** The open question of a schedule with this key. */
  openByKey(scheduleId: string, key: string): Question | null {
    const row = this.db.prepare("SELECT * FROM question WHERE schedule_id = ? AND key = ? AND state = 'open'").get(scheduleId, key) as QuestionRow | undefined;
    return row ? toQuestion(row) : null;
  }

  /** Newest first. */
  listQuestions(filter: QuestionFilter = {}): Question[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.state) {
      where.push("state = ?");
      args.push(filter.state);
    }
    if (filter.projectId) {
      where.push("project_id = ?");
      args.push(filter.projectId);
    }
    if (filter.scheduleId) {
      where.push("schedule_id = ?");
      args.push(filter.scheduleId);
    }
    const sql = `SELECT * FROM question${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, id DESC`;
    return (this.db.prepare(sql).all(...args) as unknown as QuestionRow[]).map(toQuestion);
  }

  /**
   * Records the answer to an open question. One answer only: a second one is refused with who and
   * when. A choice with `mute` silences the key for that many days from now.
   */
  answer(id: string, choiceId: string, by: ScheduleWho, note?: string): Question {
    const nowDate = this.now();
    const now = nowDate.toISOString();
    return this.tx(() => {
      const q = this.mustGetQuestion(id);
      if (q.state === "answered" && q.answer) {
        const who = q.answer.answeredBy.label ?? q.answer.answeredBy.id;
        throw new ScheduleStoreError("already_answered", `Already answered by ${who} at ${q.answer.answeredAt}`);
      }
      if (q.state !== "open") throw new ScheduleStoreError("not_open", `Question ${id} is ${q.state}`);
      const choice = q.choices.find((c) => c.id === choiceId);
      if (!choice) throw new ScheduleStoreError("bad_choice", `Question ${id} has no choice ${choiceId}`);
      const answer = { choiceId, ...(note ? { note } : {}), answeredBy: by, answeredAt: now };
      const mutedUntil = choice.mute ? new Date(nowDate.getTime() + choice.mute.days * DAY_MS).toISOString() : null;
      this.db.prepare("UPDATE question SET state = 'answered', answer_json = ?, muted_until = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(answer), mutedUntil, now, id);
      return this.mustGetQuestion(id);
    });
  }

  /**
   * A person closes an open question without a choice (J06): state "dismissed", with who and when.
   * With `muteDays` the key is not asked again until then; without, the next run may ask it again.
   * A question that is no longer open is refused like a second answer.
   */
  dismiss(id: string, by: ScheduleWho, muteDays?: number): Question {
    const nowDate = this.now();
    const now = nowDate.toISOString();
    return this.tx(() => {
      const q = this.mustGetQuestion(id);
      if (q.state === "answered" && q.answer) {
        const who = q.answer.answeredBy.label ?? q.answer.answeredBy.id;
        throw new ScheduleStoreError("already_answered", `Already answered by ${who} at ${q.answer.answeredAt}`);
      }
      if (q.state !== "open") throw new ScheduleStoreError("not_open", `Question ${id} is ${q.state}`);
      const mutedUntil = muteDays ? new Date(nowDate.getTime() + muteDays * DAY_MS).toISOString() : undefined;
      const closed: Closed = { dismissed: { by, at: now, ...(mutedUntil ? { mutedUntil } : {}) } };
      this.db.prepare("UPDATE question SET state = 'dismissed', answer_json = ?, muted_until = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(closed), mutedUntil ?? null, now, id);
      return this.mustGetQuestion(id);
    });
  }

  /** A run found the problem gone: withdraws the open question with that key. Returns it, or null. */
  withdrawByKey(scheduleId: string, key: string): Question | null {
    const open = this.openByKey(scheduleId, key);
    if (!open) return null;
    this.db.prepare("UPDATE question SET state = 'withdrawn', updated_at = ? WHERE id = ?").run(this.iso(), open.id);
    return this.mustGetQuestion(open.id);
  }

  /** Open questions past their time become `expired` (no audit "answered" row; the key may be asked again). Returns them. */
  expireDue(): Question[] {
    const now = this.iso();
    return this.tx(() => {
      const due = (this.db.prepare("SELECT id FROM question WHERE state = 'open' AND expires_at <= ?").all(now) as { id: string }[]).map((r) => r.id);
      for (const id of due) this.db.prepare("UPDATE question SET state = 'expired', updated_at = ? WHERE id = ?").run(now, id);
      return due.map((id) => this.mustGetQuestion(id));
    });
  }
}
