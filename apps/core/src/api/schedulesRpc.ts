/**
 * Scheduled checks RPCs (roadmap/j-scheduled-checks.md J.3.11): schedules.list, .get, .set, .delete,
 * .runNow, .runs and questions.list. Schedule methods are the person at the desktop's
 * (USER_ONLY_METHODS, DEVICE_NEVER_METHODS); questions.list has the approve scope of question.respond.
 * question.respond with a choice and follow-up runs come with J06.
 */
import { ScheduleRequestSchemas, type RpcError, type ScheduleResults, type ScheduleWho } from "@t3lab/protocol";
import type { z } from "zod";
import { ScheduleServiceError, type ScheduleService } from "../schedules/service.js";
import { ScheduleStoreError, type ScheduleStore } from "../schedules/store.js";

export const isSchedulesRpc = (m: string) => m.startsWith("schedules.") || m === "questions.list";

export class SchedulesRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface SchedulesDeps {
  store: ScheduleStore;
  service: ScheduleService;
  /** Precondition 2 at save time: why this agent may not run on a schedule, or undefined. */
  agentRefusal: (agentId: string) => string | undefined;
  projectExists: (projectId: string) => boolean;
}

type P<M extends keyof typeof ScheduleRequestSchemas> = z.infer<(typeof ScheduleRequestSchemas)[M]>;

/** The person at the desktop (T25 adds the Windows user and device). */
const DESKTOP_USER: ScheduleWho = { kind: "user", id: "user", label: "You" };

const STORE_CODES: Record<ScheduleStoreError["code"], RpcError["code"]> = {
  not_found: "not_found",
  limit: "bad_request",
  invalid: "bad_request",
  already_answered: "bad_request",
  not_open: "bad_request",
  bad_choice: "bad_request",
};

export async function schedulesRpc(d: { schedules?: SchedulesDeps }, method: string, raw: Record<string, unknown>, who: ScheduleWho = DESKTOP_USER): Promise<unknown> {
  const s = d.schedules;
  if (!s) throw new SchedulesRpcError("internal", "Schedules are not available in this setup");
  const schema = (ScheduleRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new SchedulesRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new SchedulesRpcError("bad_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const p = parsed.data as Record<string, unknown>;
  try {
    switch (method) {
      case "schedules.list":
        return s.store.list((p as P<"schedules.list">).projectId ? { projectId: (p as P<"schedules.list">).projectId! } : {}) satisfies ScheduleResults["schedules.list"];
      case "schedules.get":
        return s.store.get((p as P<"schedules.get">).id) satisfies ScheduleResults["schedules.get"];
      case "schedules.set": {
        const input = p as P<"schedules.set">;
        if (!s.projectExists(input.projectId)) throw new SchedulesRpcError("not_found", `Project ${input.projectId} does not exist`);
        // Rule 9 and "Can be delegated to" at save time too (J.1), not only when it fires.
        const why = input.agent ? s.agentRefusal(input.agent.agentId) : undefined;
        if (why) throw new SchedulesRpcError("bad_request", why);
        const before = input.id ? s.store.get(input.id) : null;
        if (input.id && !before) throw new SchedulesRpcError("not_found", `Schedule ${input.id} does not exist`);
        const saved = s.store.save(input, who);
        const change = !before ? "created" : before.enabled !== saved.enabled ? (saved.enabled ? "enabled" : "disabled") : "edited";
        s.service.changed(saved, change);
        return s.store.get(saved.id)! satisfies ScheduleResults["schedules.set"];
      }
      case "schedules.delete": {
        const id = (p as P<"schedules.delete">).id;
        const sch = s.store.get(id);
        if (!sch) return { ok: false } satisfies ScheduleResults["schedules.delete"];
        // The event goes to the schedule's chat first: the chat stays after the schedule is gone.
        s.service.changed(sch, "deleted");
        return { ok: s.store.delete(id) } satisfies ScheduleResults["schedules.delete"];
      }
      case "schedules.runNow":
        return (await s.service.runNow((p as P<"schedules.runNow">).id)) satisfies ScheduleResults["schedules.runNow"];
      case "schedules.runs": {
        const q = p as P<"schedules.runs">;
        if (!s.store.get(q.id)) throw new SchedulesRpcError("not_found", `Schedule ${q.id} does not exist`);
        return s.store.runs(q.id, q.limit) satisfies ScheduleResults["schedules.runs"];
      }
      case "questions.list": {
        const q = p as P<"questions.list">;
        return s.store.listQuestions({ ...(q.state ? { state: q.state } : {}), ...(q.projectId ? { projectId: q.projectId } : {}) }) satisfies ScheduleResults["questions.list"];
      }
    }
  } catch (err) {
    if (err instanceof ScheduleStoreError) throw new SchedulesRpcError(STORE_CODES[err.code], err.message);
    if (err instanceof ScheduleServiceError) throw new SchedulesRpcError(err.code, err.message);
    throw err;
  }
  throw new SchedulesRpcError("unknown_method", `Unknown method: ${method}`);
}
