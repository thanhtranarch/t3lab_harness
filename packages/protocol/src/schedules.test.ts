import { describe, expect, it } from "vitest";
import {
  describeWhen,
  nextDue,
  QuestionSchema,
  questionKey,
  ScheduleRunSchema,
  ScheduleSchema,
  sha256Hex,
  type Schedule,
  type ScheduleWhen,
} from "./schedules.js";

const NY = "America/New_York";
const HCM = "Asia/Ho_Chi_Minh";
const at = (when: ScheduleWhen) => ({ when });
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const daily = (time: string, days: (1 | 2 | 3 | 4 | 5 | 6 | 7)[] = [1, 2, 3, 4, 5, 6, 7]): ScheduleWhen => ({ kind: "daily", time, days });

describe("nextDue daily", () => {
  it("gives today's time when it is still ahead and tomorrow's when it has passed", () => {
    expect(iso(nextDue(at(daily("02:00")), new Date("2026-12-01T18:00:00Z"), HCM))).toBe("2026-12-01T19:00:00.000Z"); // 02:00 on Dec 2 at +07
    expect(iso(nextDue(at(daily("02:00")), new Date("2026-12-01T19:00:00Z"), HCM))).toBe("2026-12-02T19:00:00.000Z"); // strictly after
  });

  it("skips days that are not listed (Mon-Fri, ISO weekdays)", () => {
    // 2026-12-04 is a Friday. After Friday 02:00 the next weekday run is Monday Dec 7.
    const weekdays = at(daily("02:00", [1, 2, 3, 4, 5]));
    expect(iso(nextDue(weekdays, new Date("2026-12-04T02:00:00Z"), "UTC"))).toBe("2026-12-07T02:00:00.000Z");
    expect(iso(nextDue(weekdays, new Date("2026-12-04T01:00:00Z"), "UTC"))).toBe("2026-12-04T02:00:00.000Z");
    // Sunday only (7).
    expect(iso(nextDue(at(daily("09:30", [7])), new Date("2026-12-01T00:00:00Z"), "UTC"))).toBe("2026-12-06T09:30:00.000Z");
  });

  it("uses the local weekday, not the UTC one", () => {
    // Monday 01:00 in Ho Chi Minh is still Sunday 18:00 UTC.
    expect(iso(nextDue(at(daily("01:00", [1])), new Date("2026-12-05T00:00:00Z"), HCM))).toBe("2026-12-06T18:00:00.000Z");
  });

  it("returns null for a schedule that can never be due", () => {
    expect(nextDue(at({ kind: "daily", time: "25:00", days: [1] }), new Date(), "UTC")).toBeNull();
    expect(nextDue(at({ kind: "daily", time: "02:00", days: [] }), new Date(), "UTC")).toBeNull();
  });

  it("DST gap: 02:30 does not exist on 2026-03-08 in New York and runs at the first valid minute (03:00 EDT)", () => {
    const d = nextDue(at(daily("02:30")), new Date("2026-03-08T00:00:00Z"), NY);
    expect(iso(d)).toBe("2026-03-08T07:00:00.000Z"); // 03:00 EDT
    // The next one is the normal 02:30 EDT of the day after.
    expect(iso(nextDue(at(daily("02:30")), d!, NY))).toBe("2026-03-09T06:30:00.000Z");
  });

  it("DST gap: times that exist (01:30 and 03:30) are not moved on the same day", () => {
    expect(iso(nextDue(at(daily("01:30")), new Date("2026-03-08T00:00:00Z"), NY))).toBe("2026-03-08T06:30:00.000Z");
    expect(iso(nextDue(at(daily("03:30")), new Date("2026-03-08T00:00:00Z"), NY))).toBe("2026-03-08T07:30:00.000Z");
  });

  it("DST overlap: 01:30 occurs twice on 2026-11-01 and runs once, at the first occurrence", () => {
    const first = nextDue(at(daily("01:30")), new Date("2026-11-01T00:00:00Z"), NY);
    expect(iso(first)).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT
    // From the first run, the second 01:30 (06:30Z, EST) is not due: the next is the next day.
    expect(iso(nextDue(at(daily("01:30")), first!, NY))).toBe("2026-11-02T06:30:00.000Z"); // 01:30 EST
    // Even asked from between the two occurrences.
    expect(iso(nextDue(at(daily("01:30")), new Date("2026-11-01T05:45:00Z"), NY))).toBe("2026-11-02T06:30:00.000Z");
  });

  it("keeps the local time across the change", () => {
    expect(iso(nextDue(at(daily("04:00")), new Date("2026-03-07T12:00:00Z"), NY))).toBe("2026-03-08T08:00:00.000Z"); // 04:00 EDT
    expect(iso(nextDue(at(daily("04:00")), new Date("2026-03-06T12:00:00Z"), NY))).toBe("2026-03-07T09:00:00.000Z"); // 04:00 EST
  });
});

describe("nextDue every N hours", () => {
  it("adds N hours to the last start", () => {
    expect(iso(nextDue(at({ kind: "every", hours: 4 }), new Date("2026-12-01T10:00:00Z"), HCM))).toBe("2026-12-01T14:00:00.000Z");
    expect(iso(nextDue(at({ kind: "every", hours: 24 }), new Date("2026-03-07T12:00:00Z"), NY))).toBe("2026-03-08T12:00:00.000Z");
    expect(iso(nextDue(at({ kind: "every", hours: 1 }), new Date("2026-11-01T05:30:00Z"), NY))).toBe("2026-11-01T06:30:00.000Z");
  });
});

describe("describeWhen", () => {
  it("writes weekday ranges and lists", () => {
    expect(describeWhen(daily("02:00", [1, 2, 3, 4, 5]))).toBe("daily 02:00 Mon–Fri");
    expect(describeWhen(daily("07:30", [1, 3]))).toBe("daily 07:30 Mon, Wed");
    expect(describeWhen(daily("07:30"))).toBe("daily 07:30");
    expect(describeWhen({ kind: "every", hours: 6 })).toBe("every 6 h");
  });
});

describe("sha256Hex", () => {
  it("matches the standard test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Hex("Tường thấp hơn 1 m")).toHaveLength(64);
  });
});

describe("questionKey", () => {
  const base = { scheduleId: "sch_01ABC", checkId: "chk-1", host: "revit", document: "Tower.rvt" };
  it("is the same whatever the order of the ids, duplicates and number or string form", () => {
    const a = questionKey({ ...base, ids: [3, 1, 2, "10"] });
    expect(questionKey({ ...base, ids: ["10", 2, 1, 3] })).toBe(a);
    expect(questionKey({ ...base, ids: [1, 2, 3, "10", 3] })).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it("differs by schedule, check, ids and document", () => {
    const a = questionKey({ ...base, ids: [1, 2] });
    expect(questionKey({ ...base, scheduleId: "sch_02", ids: [1, 2] })).not.toBe(a);
    expect(questionKey({ ...base, checkId: "chk-2", ids: [1, 2] })).not.toBe(a);
    expect(questionKey({ ...base, ids: [1, 2, 3] })).not.toBe(a);
    expect(questionKey({ ...base, document: "Other.rvt", ids: [1, 2] })).not.toBe(a);
  });
  it("follows the check, not the wording, and follows the text when there is no check", () => {
    const a = questionKey({ scheduleId: "sch_1", checkId: "c", text: "Wall is thin", ids: [1] });
    expect(questionKey({ scheduleId: "sch_1", checkId: "c", text: "Totally different words", ids: [1] })).toBe(a);
    const t = questionKey({ scheduleId: "sch_1", text: "Is  this   door OK?", ids: [1] });
    expect(questionKey({ scheduleId: "sch_1", text: " is this door ok? ", ids: [1] })).toBe(t);
    expect(questionKey({ scheduleId: "sch_1", text: "Is this window OK?", ids: [1] })).not.toBe(t);
    expect(t).not.toBe(a);
  });
});

describe("schemas", () => {
  const who = { kind: "user" as const, id: "local" };
  const schedule: Schedule = {
    id: "sch_01HZX",
    projectId: "p1",
    title: "Night checks",
    enabled: true,
    when: daily("02:00", [1, 2, 3, 4, 5]),
    target: { kind: "model", host: "revit", document: "Tower.rvt" },
    checks: "all",
    limits: { maxTokens: 100_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
    catchUp: "once",
    createdBy: who,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  it("accepts a schedule and rejects bad times, days and hours", () => {
    expect(ScheduleSchema.safeParse(schedule).success).toBe(true);
    expect(ScheduleSchema.safeParse({ ...schedule, when: daily("24:00") }).success).toBe(false);
    expect(ScheduleSchema.safeParse({ ...schedule, when: { kind: "daily", time: "02:00", days: [0] } }).success).toBe(false);
    expect(ScheduleSchema.safeParse({ ...schedule, when: { kind: "every", hours: 25 } }).success).toBe(false);
    expect(ScheduleSchema.safeParse({ ...schedule, target: { kind: "model", host: "word" } }).success).toBe(false);
    expect(ScheduleSchema.safeParse({ ...schedule, id: "x" }).success).toBe(false);
  });
  it("accepts a run, and a question with 2-6 distinct choices", () => {
    expect(ScheduleRunSchema.safeParse({ id: "r1", scheduleId: schedule.id, dueAt: "2026-12-02T02:00:00Z", state: "skipped", skipReason: "host_not_running", questions: [] }).success).toBe(true);
    expect(ScheduleRunSchema.safeParse({ id: "r1", scheduleId: schedule.id, dueAt: "x", state: "weird", questions: [] }).success).toBe(false);
    const q = {
      id: "q_01HZY",
      source: { scheduleId: schedule.id, scheduleRunId: "r1", conversationId: "c1" },
      key: questionKey({ scheduleId: schedule.id, text: "x" }),
      text: "Is this wall meant to be 100 mm?",
      choices: [
        { id: "a", label: "Yes" },
        { id: "b", label: "No", followUp: "Fix it", mute: { days: 7 } },
      ],
      seen: 1,
      state: "open",
      expiresAt: "2026-12-09T00:00:00Z",
      createdAt: "2026-12-02T00:00:00Z",
      updatedAt: "2026-12-02T00:00:00Z",
    };
    expect(QuestionSchema.safeParse(q).success).toBe(true);
    expect(QuestionSchema.safeParse({ ...q, choices: [q.choices[0]] }).success).toBe(false);
    expect(QuestionSchema.safeParse({ ...q, choices: Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, label: "x" })) }).success).toBe(false);
    expect(QuestionSchema.safeParse({ ...q, choices: [q.choices[0], { id: "a", label: "dup" }] }).success).toBe(false);
    expect(QuestionSchema.safeParse({ ...q, text: "x".repeat(4001) }).success).toBe(false);
    expect(QuestionSchema.safeParse({ ...q, objects: { host: "revit", ids: Array.from({ length: 5001 }, (_, i) => i) } }).success).toBe(false);
  });
});
