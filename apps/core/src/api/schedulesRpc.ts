/**
 * Scheduled checks and their durable questions (roadmap/j-scheduled-checks.md, J.3.7 and J.3.11):
 * schedules.* (list, get, set, delete, runNow, runs) and questions.* (list, get, mute, dismiss),
 * plus the durable branch of `question.respond` (answerDurable), which server.ts calls.
 *
 * Scopes (server.ts USER_ONLY_METHODS, devices.ts DEVICE_SCOPE_METHODS): schedules.*, questions.mute
 * and questions.dismiss are the UI token's only. questions.list / questions.get are also for a paired
 * device with read or approve, and question.respond for a device with approve: a phone may answer
 * with one of the question's choices (the owner's decision of 2026-11-27 that a phone answers agents'
 * questions). The answer records who: the Windows user at the desktop, or the device's name (T25).
 *
 * An answer whose choice has a follow-up starts one run in the schedule's chat, in the chat's own
 * permission mode (startFollowUpRun). One answer per question: a second is refused with who and when.
 *
 * Saving checks the project and, like the timer (J.1, rule 9), whether the schedule's agent may run
 * unattended ("Can be delegated to"). Run now goes to the schedule service (J03): the same
 * preconditions as a due run.
 */
import {
  ScheduleRequestSchemas,
  describeWhen,
  type Actor,
  type EventVia,
  type QuestionAnsweredPayload,
  type Question,
  type QuestionRespondResult,
  type RpcError,
  type Schedule,
  type ScheduleChangedPayload,
  type ScheduleResults,
  type ScheduleRun,
  type ScheduleWho,
} from "@t3lab/protocol";
import type { z } from "zod";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { Runner } from "../orchestrator/runner.js";
import { scheduleConversation, startFollowUpRun } from "../schedules/run.js";
import { ScheduleServiceError, publishExpired, type ScheduleService } from "../schedules/service.js";
import { ScheduleStoreError, type ScheduleStore } from "../schedules/store.js";

export const isSchedulesRpc = (m: string) => m.startsWith("schedules.") || m.startsWith("questions.");

/** What the RPCs work with (app.ts wires the one shared ScheduleStore). */
export interface SchedulesService {
  schedules: ScheduleStore;
  store: Store;
  bus: EventBus;
  runner: Runner;
  /** The schedule service (J03): Run now, and the count of enabled schedules for /health. */
  service?: Pick<ScheduleService, "runNow" | "enabledCount">;
  /** Run now without the whole service (tests). The service's runNow is used when this is not given. */
  runNow?: (scheduleId: string) => ScheduleRun | Promise<ScheduleRun>;
  /** Precondition 2 at save time: why this agent may not run on a schedule, or undefined (J.1). */
  agentRefusal?: (agentId: string) => string | undefined;
  /** Why this model account may not run on a schedule (a plan credential, 4.3 B rule 6), or undefined. */
  accountRefusal?: (accountId: string) => string | undefined;
}

/** Who calls: the person at the desktop (UI token) or a paired device. */
export interface Caller {
  who: ScheduleWho;
  via?: EventVia;
}

export class SchedulesRpcError extends Error {
  constructor(
    readonly code: RpcError["code"],
    message: string,
  ) {
    super(message);
  }
}

/**
 * Who answered, from T25's `via`: at the desktop the Windows user (label too); from a phone the
 * device's name. A device never gets the PC's Windows user.
 */
export function whoFromVia(via: EventVia | undefined): ScheduleWho {
  if (via?.device) return { kind: "user", id: `device:${via.device.id}`, label: via.device.name, device: via.device.name };
  return { kind: "user", id: "local", label: via?.osUser ?? "You", ...(via?.osUser ? { windowsUser: via.osUser } : {}) };
}

const actorOf = (c: Caller): Actor => ({ kind: "user", id: c.who.id, ...(c.who.label ? { label: c.who.label } : {}) });

function storeError(err: unknown): never {
  if (err instanceof ScheduleServiceError) throw new SchedulesRpcError(err.code, err.message);
  if (err instanceof ScheduleStoreError) {
    const code: RpcError["code"] = err.code === "not_found" ? "not_found" : "bad_request";
    throw new SchedulesRpcError(code, err.message);
  }
  throw err;
}

function publishChanged(s: SchedulesService, caller: Caller, schedule: Schedule, change: ScheduleChangedPayload["change"], conversationId: string): void {
  s.bus.publish<ScheduleChangedPayload>({
    conversationId, type: "schedule.changed", from: actorOf(caller), ...(caller.via ? { meta: { via: caller.via } } : {}),
    payload: { scheduleId: schedule.id, projectId: schedule.projectId, title: schedule.title, change, when: describeWhen(schedule.when) },
  });
}

/** question.answered for a durable question, in the schedule's chat: the audit row (J.3.10) and the UI's card. */
function publishAnswered(s: SchedulesService, caller: Caller, q: Question, extra: Pick<QuestionAnsweredPayload, "choiceId" | "choiceLabel" | "note" | "answer" | "closed">): void {
  if (!s.store.getConversation(q.source.conversationId)) return;
  const who = q.answer?.answeredBy ?? q.dismissed?.by ?? caller.who;
  s.bus.publish<QuestionAnsweredPayload>({
    conversationId: q.source.conversationId, type: "question.answered", from: actorOf(caller), ...(caller.via ? { meta: { via: caller.via } } : {}),
    payload: {
      questionId: q.id, status: "answered", ...extra,
      who: { id: who.id, ...(who.label ? { label: who.label } : {}), ...(who.device ? { device: who.device } : {}), ...(who.windowsUser ? { windowsUser: who.windowsUser } : {}) },
      ...(q.objects?.document ? { document: q.objects.document } : {}),
    },
  });
}

/**
 * `question.respond` for a durable question: the choice is required, the answer stored with who and
 * when, published, and the choice's follow-up (if any) started as one run. A second answer is
 * refused ("already answered by … at …"). It never touches a permission request.
 */
export function answerDurable(s: SchedulesService, caller: Caller, questionId: string, choiceId: string | undefined, note?: string): QuestionRespondResult {
  if (!choiceId) throw new SchedulesRpcError("bad_request", "Pick one of the question's choices (choiceId).");
  let q: Question;
  try {
    q = s.schedules.answer(questionId, choiceId, caller.who, note?.trim() || undefined);
  } catch (err) {
    storeError(err);
  }
  const choice = q.choices.find((c) => c.id === choiceId)!;
  publishAnswered(s, caller, q, { choiceId, choiceLabel: choice.label, answer: choice.label, closed: "answered", ...(q.answer?.note ? { note: q.answer.note } : {}) });
  if (!choice.followUp) return { ok: true, question: q };
  const followUp = startFollowUpRun(s, q, choice, { ...(q.answer?.note ? { note: q.answer.note } : {}), ...(caller.via ? { via: caller.via } : {}) });
  if (followUp.error) console.warn(`[schedules] follow-up of ${q.id}: ${followUp.error}`);
  return { ok: true, question: q, followUp };
}

type P<M extends keyof typeof ScheduleRequestSchemas> = z.infer<(typeof ScheduleRequestSchemas)[M]>;

export async function schedulesRpc(d: { schedules?: SchedulesService }, caller: Caller, method: string, raw: Record<string, unknown>): Promise<unknown> {
  const s = d.schedules;
  if (!s) throw new SchedulesRpcError("internal", "Scheduled checks are not available in this setup");
  const schema = (ScheduleRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new SchedulesRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new SchedulesRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const p = parsed.data as Record<string, unknown>;
  try {
    switch (method) {
      case "schedules.list": {
        const q = p as P<"schedules.list">;
        return s.schedules.list(q.projectId ? { projectId: q.projectId } : {}) satisfies ScheduleResults["schedules.list"];
      }
      case "schedules.get":
        return s.schedules.get((p as P<"schedules.get">).id) satisfies ScheduleResults["schedules.get"];
      case "schedules.set": {
        const input = p as P<"schedules.set">;
        const before = input.id ? s.schedules.get(input.id) : null;
        if (input.id && !before) throw new SchedulesRpcError("not_found", `Schedule ${input.id} does not exist`);
        if (!s.store.getProject(input.projectId)) throw new SchedulesRpcError("not_found", `Project ${input.projectId} does not exist`);
        // Rule 9 and "Can be delegated to" at save time too (J.1), not only when it fires.
        const why = input.agent ? s.agentRefusal?.(input.agent.agentId) ?? (input.agent.accountId ? s.accountRefusal?.(input.agent.accountId) : undefined) : undefined;
        if (why) throw new SchedulesRpcError("bad_request", why);
        const saved = s.schedules.save(input, caller.who);
        const { updatedAt: _a, enabled: wasOn, ...restBefore } = before ?? ({} as Partial<Schedule>);
        const { updatedAt: _b, enabled: isOn, ...restAfter } = saved;
        const change: ScheduleChangedPayload["change"] = !before
          ? "created"
          : JSON.stringify(restBefore) === JSON.stringify(restAfter) && wasOn !== isOn
            ? isOn ? "enabled" : "disabled"
            : "edited";
        // The schedule's chat holds its audit rows; it is made now if the schedule has none yet.
        const conversationId = scheduleConversation(s, saved);
        publishChanged(s, caller, saved, change, conversationId);
        return (s.schedules.get(saved.id) ?? saved) satisfies ScheduleResults["schedules.set"];
      }
      case "schedules.delete": {
        const id = (p as P<"schedules.delete">).id;
        const sch = s.schedules.get(id);
        if (!sch) return { ok: false } satisfies ScheduleResults["schedules.delete"];
        // The chat and its events stay: the audit log reads them.
        if (sch.conversationId && s.store.getConversation(sch.conversationId)) publishChanged(s, caller, sch, "deleted", sch.conversationId);
        return { ok: s.schedules.delete(id) } satisfies ScheduleResults["schedules.delete"];
      }
      case "schedules.runNow": {
        const id = (p as P<"schedules.runNow">).id;
        if (!s.schedules.get(id)) throw new SchedulesRpcError("not_found", `Schedule ${id} does not exist`);
        const service = s.service;
        const runNow = s.runNow ?? (service ? (x: string) => service.runNow(x) : undefined);
        if (!runNow) throw new SchedulesRpcError("internal", "The schedule service is not running in this Core");
        return (await runNow(id)) satisfies ScheduleResults["schedules.runNow"];
      }
      case "schedules.runs": {
        const q = p as P<"schedules.runs">;
        if (!s.schedules.get(q.id)) throw new SchedulesRpcError("not_found", `Schedule ${q.id} does not exist`);
        return s.schedules.runs(q.id, q.limit) satisfies ScheduleResults["schedules.runs"];
      }
      case "questions.list": {
        const q = p as P<"questions.list">;
        // Expired ones are shown as expired, not as open, whether or not the service swept yet.
        publishExpired(s.bus, (id) => s.store.getConversation(id), s.schedules.expireDue());
        return s.schedules.listQuestions({ ...(q.state ? { state: q.state } : {}), ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.scheduleId ? { scheduleId: q.scheduleId } : {}) }) satisfies ScheduleResults["questions.list"];
      }
      case "questions.get":
        publishExpired(s.bus, (id) => s.store.getConversation(id), s.schedules.expireDue());
        return s.schedules.getQuestion((p as P<"questions.get">).id) satisfies ScheduleResults["questions.get"];
      case "questions.mute": {
        const q = p as P<"questions.mute">;
        const out = s.schedules.dismiss(q.id, caller.who, q.days);
        publishAnswered(s, caller, out, { choiceLabel: `Muted for ${q.days} day${q.days === 1 ? "" : "s"}`, closed: "muted" });
        return out satisfies ScheduleResults["questions.mute"];
      }
      case "questions.dismiss": {
        const out = s.schedules.dismiss((p as P<"questions.dismiss">).id, caller.who);
        publishAnswered(s, caller, out, { choiceLabel: "Dismissed", closed: "dismissed" });
        return out satisfies ScheduleResults["questions.dismiss"];
      }
      default:
        throw new SchedulesRpcError("unknown_method", `Unknown method: ${method}`);
    }
  } catch (err) {
    storeError(err);
  }
}
