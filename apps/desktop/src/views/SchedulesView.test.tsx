import type { AgentDescriptor, CheckDef, ProviderAccount, Question, Schedule, ScheduleRun } from "@t3lab/protocol";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fmtDuration } from "../core/runView";
import { setLanguagePref } from "../i18n";
import { NeedsYouView, QuestionCard, ScheduleEditorView, ScheduleList, ScheduleRunsView } from "./SchedulesView";
import { closedLine, draftOf, emptyDraft, groupQuestions, inputOf, liveEffect, revitIds, runResult, scheduleAgents, selectionFor, SELECT_TOOLS, whenLine } from "./schedulesModel";

const NOW = new Date(2026, 11, 8, 9, 30);
const iso = (h: number, m = 0, day = 8) => new Date(2026, 11, day, h, m).toISOString();
const caps = { choosesModel: false, tools: true, images: false, reasoning: false };

const agents: AgentDescriptor[] = [
  { id: "native", name: "Assistant", kind: "native", description: "", caps: { ...caps, choosesModel: true }, status: "ready", delegatable: true },
  { id: "claude-code", name: "Your Claude Code", kind: "acp", description: "", caps, status: "ready", delegatable: true },
  // Signs in with a Google account: never listed, even with its switch on (rule 9).
  { id: "gemini", name: "Your Gemini CLI", kind: "acp", description: "", caps, status: "ready", delegatable: true, googleLogin: true },
  { id: "codex", name: "Your Codex", kind: "acp", description: "", caps, status: "ready", delegatable: false },
  { id: "off", name: "Turned off", kind: "acp", description: "", caps, status: "unavailable", delegatable: true, enabled: false },
] as AgentDescriptor[];

const accounts: ProviderAccount[] = [{ id: "acc-1", kind: "anthropic", label: "My key", credential: "keychain" } as ProviderAccount];
const checks: CheckDef[] = [
  { id: "sheets", name: "Sheet numbers", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: "^A\\d{3}$", scope: "document" },
  { id: "warn", name: "No new warnings", enabled: false, kind: "revit_warnings", maxNew: 0 },
];

const schedule: Schedule = {
  id: "sch_01", projectId: "p1", title: "Nightly model check", enabled: true,
  when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
  target: { kind: "model", host: "revit", document: "Tower.rvt" },
  checks: ["sheets"],
  agent: { agentId: "native", accountId: "acc-1", model: "listed-model", prompt: "Review doors" },
  limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
  catchUp: "once", conversationId: "c1",
  createdBy: { kind: "user", id: "local" }, createdAt: iso(1), updatedAt: iso(1),
};

const q = (id: string, patch: Partial<Question> = {}): Question => ({
  id, source: { scheduleId: "sch_01", scheduleRunId: "r1", conversationId: "c1", checkId: "sheets" },
  key: "a".repeat(64), text: "Sheet numbers: 3 of 40 fail in Tower.rvt", seen: 1, state: "open", expiresAt: iso(2, 0, 15),
  choices: [
    { id: "fix", label: "Open a chat to fix", followUp: "Fix the failures" },
    { id: "mute", label: "Ignore for 7 days", mute: { days: 7 } },
    { id: "ok", label: "Not a problem" },
  ],
  objects: { host: "revit", document: "Tower.rvt", ids: [101, "102", "x"] },
  createdAt: iso(2), updatedAt: iso(2), ...patch,
});

describe("the schedule editor", () => {
  it("lists only agents that may run unattended: never a Google-login agent", () => {
    expect(scheduleAgents(agents).map((a) => a.id)).toEqual(["native", "claude-code"]);
    const html = renderToStaticMarkup(<ScheduleEditorView draft={{ ...emptyDraft(), agentOn: true }} checks={checks} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
    expect(html).toContain(">Assistant</option>");
    expect(html).toContain(">Your Claude Code</option>");
    expect(html).not.toContain("Gemini");
    expect(html).not.toContain("Your Codex");
    // The assistant picks its model from the provider's list; nothing is hard-coded.
    expect(html).toContain(">My key</option>");
    expect(html).toContain("Pick a provider first");
  });

  it("shows a saved agent that is no longer allowed as not allowed, with a warning", () => {
    const html = renderToStaticMarkup(<ScheduleEditorView draft={{ ...emptyDraft(), agentOn: true, agentId: "gemini" }} agents={agents} accounts={[]} onChange={() => {}} onSave={() => {}} />);
    expect(html).toContain("Your Gemini CLI (not allowed)");
    expect(html).toContain("cannot run on a schedule");
  });

  it("lists the provider's models and keeps a saved model that is gone", () => {
    const draft = { ...draftOf(schedule), model: "gone-model" };
    const html = renderToStaticMarkup(<ScheduleEditorView draft={draft} agents={agents} accounts={accounts} models={[{ id: "listed-model", displayName: "Listed", caps: {} } as never]} onChange={() => {}} onSave={() => {}} />);
    expect(html).toContain(">Listed</option>");
    expect(html).toContain("gone-model (no longer listed)");
  });

  it("says schedules run only while the app runs, and shows the picked checks", () => {
    const html = renderToStaticMarkup(<ScheduleEditorView draft={draftOf(schedule)} checks={checks} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
    expect(html).toContain("Schedules run only while T3Lab Harness runs (in the tray).");
    expect(html).toContain("Sheet numbers");
    expect(html).toContain("(off in the project)");
    expect(html).toContain('value="Tower.rvt"');
    expect(html).toContain("Save schedule");
    expect(html).toContain('aria-pressed="true">Mon<');
    expect(html).toContain('aria-pressed="false">Sat<');
  });

  it("the Teams switch is off by default, round-trips, and is disabled with a tooltip under the policy", () => {
    const on = renderToStaticMarkup(<ScheduleEditorView draft={{ ...draftOf(schedule), teamsPost: true }} checks={checks} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
    expect(on).toContain("Post the result to Teams when it ends");
    expect(on).toMatch(/<input type="checkbox" checked=""\/><span>Post the result/);
    const off = renderToStaticMarkup(<ScheduleEditorView draft={emptyDraft()} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
    expect(off).toMatch(/<input type="checkbox"\/><span>Post the result/);
    const blocked = renderToStaticMarkup(<ScheduleEditorView draft={{ ...draftOf(schedule), teamsPost: true }} teamsAutoOff checks={checks} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
    expect(blocked).toContain("Turned off by your organization");
    expect(blocked).toMatch(/<input type="checkbox" disabled=""\/><span>Post the result/);
    const r = inputOf({ ...draftOf(schedule), teamsPost: true }, "p1", { choosesModel: true });
    expect(r.ok && r.input.teamsPost).toBe(true);
    const r2 = inputOf(draftOf(schedule), "p1", { choosesModel: true });
    expect(r2.ok && "teamsPost" in r2.input).toBe(false);
    expect(draftOf({ ...schedule, teamsPost: true }).teamsPost).toBe(true);
  });

  it("turns a draft into the input of schedules.set and back", () => {
    const r = inputOf(draftOf(schedule), "p1", { choosesModel: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { createdBy: _c, createdAt: _a, updatedAt: _u, conversationId: _v, ...want } = schedule;
    expect(r.input).toEqual(want);
    // An external agent sends no model.
    const ext = inputOf({ ...draftOf(schedule), agentId: "claude-code" }, "p1", { choosesModel: false });
    expect(ext.ok && ext.input.agent).toEqual({ agentId: "claude-code", prompt: "Review doors" });
  });

  it("refuses an incomplete draft with the field and a message", () => {
    const base = { ...emptyDraft(), title: "x" };
    const cases: [Partial<typeof base>, string][] = [
      [{ title: " " }, "title"],
      [{ days: [] }, "days"],
      [{ whenKind: "every", hours: "25" }, "hours"],
      [{ checksMode: "some", checkIds: [] }, "checkIds"],
      [{ checksMode: "none" }, "checksMode"],
      [{ agentOn: true, prompt: "check" }, "model"],
      [{ agentOn: true, accountId: "a", model: "m", prompt: "" }, "prompt"],
      [{ maxQuestionsPerRun: "11" }, "maxQuestionsPerRun"],
      [{ maxCost: "-1" }, "maxCost"],
    ];
    for (const [patch, field] of cases) {
      const r = inputOf({ ...base, ...patch }, "p1", { choosesModel: true });
      expect(r.ok ? "ok" : r.field, JSON.stringify(patch)).toBe(field);
    }
    expect(inputOf({ ...base, whenKind: "every", hours: "6" }, "p1").ok).toBe(true);
  });
});

describe("the schedule list and runs", () => {
  it("names the when in words", () => {
    expect(whenLine(schedule.when)).toBe("Daily at 02:00, Mon–Fri");
    expect(whenLine({ kind: "daily", time: "07:30", days: [1, 3] })).toBe("Daily at 07:30, Mon, Wed");
    expect(whenLine({ kind: "daily", time: "07:30", days: [1, 2, 3, 4, 5, 6, 7] })).toBe("Daily at 07:30");
    expect(whenLine({ kind: "every", hours: 4 })).toBe("Every 4 h");
  });

  it("shows Needs you with its count and the project's schedules", () => {
    const html = renderToStaticMarkup(<ScheduleList schedules={[schedule, { ...schedule, id: "sch_02", title: "Folder files", enabled: false }]} selected="needs" openCount={3} onSelect={() => {}} />);
    expect(html).toContain("Needs you");
    expect(html).toContain('aria-label="3 open questions">3<');
    expect(html).toContain("Nightly model check");
    expect(html).toContain("t3-status--ring\">Off<");
  });

  it("lists recent runs with their result or skip reason", () => {
    const runs: ScheduleRun[] = [
      { id: "r2", scheduleId: "sch_01", dueAt: iso(2), state: "done", checks: { passed: 4, failed: 1, errors: 0 }, questions: ["q_1", "q_2"], usage: { tokens: 41_200, ms: 95_000 } },
      { id: "r1", scheduleId: "sch_01", dueAt: iso(2, 0, 7), state: "skipped", skipReason: "host_not_running", questions: [] },
    ];
    expect(runResult(runs[0]!)).toBe("1 of 5 checks failed, 2 questions, 41,200 tokens");
    const html = renderToStaticMarkup(<ScheduleRunsView runs={runs} now={NOW} />);
    expect(html).toContain("02:00");
    expect(html).toContain("7/12 02:00");
    expect(html).toContain("the program was not running");
    expect(html).toContain(fmtDuration(95_000));
    expect(renderToStaticMarkup(<ScheduleRunsView runs={[]} />)).toContain("No runs yet.");
  });
});

describe("the Needs you list", () => {
  it("shows an open question with its choices, note, Open chat, Select in Revit, mute and dismiss", () => {
    const html = renderToStaticMarkup(<QuestionCard q={q("q_1", { seen: 3 })} now={NOW} />);
    expect(html).toContain("Sheet numbers: 3 of 40 fail in Tower.rvt");
    expect(html).toContain("Open a chat to fix");
    expect(html).toContain('title="Opens a chat run with this task"');
    expect(html).toContain('title="Not asked again for 7 days"');
    expect(html).toContain("Not a problem");
    expect(html).toContain("Note for the answer (optional)");
    expect(html).toContain("Open chat");
    expect(html).toContain("Select in Revit");
    expect(html).toContain(">Mute<");
    expect(html).toContain(">Dismiss<");
    expect(html).toContain("Found in 3 runs");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*Not a problem/);
    expect(revitIds(q("q_1"))).toEqual([101, 102]);
  });

  it("after an answer shows who chose what, and the follow-up run", () => {
    const answered = q("q_2", { state: "answered", answer: { choiceId: "fix", note: "Level 3 only", answeredBy: { kind: "user", id: "local", label: "thanh", windowsUser: "thanh" }, answeredAt: iso(8, 15) } });
    expect(closedLine(answered, NOW)).toBe("Open a chat to fix, answered by thanh at 08:15");
    const html = renderToStaticMarkup(<QuestionCard q={answered} now={NOW} ui={{ followUp: { conversationId: "c1", runId: "run1" } }} />);
    expect(html).toContain("answered by thanh at 08:15");
    expect(html).toContain("Note: Level 3 only");
    expect(html).toContain("A chat run started with this answer.");
    // A closed question has no choices left.
    expect(html).not.toContain(">Not a problem<");
  });

  it("shows expired and muted questions as closed", () => {
    const expired = q("q_3", { state: "expired", expiresAt: iso(2, 0, 7) });
    const muted = q("q_4", { state: "dismissed", dismissed: { by: { kind: "user", id: "device:1", label: "Phone", device: "Thanh's phone" }, at: iso(7), mutedUntil: iso(7, 0, 15) } });
    const dismissed = q("q_5", { state: "dismissed", dismissed: { by: { kind: "user", id: "local", label: "You" }, at: iso(7) } });
    expect(closedLine(expired, NOW)).toBe("Expired 7/12 02:00 without an answer");
    expect(closedLine(muted, NOW)).toBe("Muted by Thanh's phone until 15/12 07:00");
    expect(closedLine(dismissed, NOW)).toBe("Dismissed by You at 07:00");
    const html = renderToStaticMarkup(<NeedsYouView groups={groupQuestions([expired, muted], [schedule])} show="closed" counts={{ open: 0, closed: 2 }} now={NOW} onShow={() => {}} />);
    expect(html).toContain("Nightly model check");
    expect(html).toContain("Expired 7/12 02:00 without an answer");
    expect(html).toContain("Muted by Thanh&#x27;s phone until 15/12 07:00");
    expect(html).not.toContain(">Dismiss<");
  });

  it("groups by schedule, newest first, and says when nothing needs you", () => {
    const groups = groupQuestions([q("q_a", { createdAt: iso(1) }), q("q_b", { createdAt: iso(3) }), q("q_c", { source: { scheduleId: "sch_09", scheduleRunId: "r", conversationId: "c9" } })], [schedule]);
    expect(groups.map((g) => g.title)).toEqual(["Nightly model check", "Deleted schedule"]);
    expect(groups[0]!.questions.map((x) => x.id)).toEqual(["q_b", "q_a"]);
    const empty = renderToStaticMarkup(<NeedsYouView groups={[]} show="open" counts={{ open: 0, closed: 0 }} onShow={() => {}} />);
    expect(empty).toContain("Nothing needs you.");
  });

  it("names the project of a schedule from another project", () => {
    const html = renderToStaticMarkup(<NeedsYouView groups={groupQuestions([q("q_1")], [schedule])} show="open" counts={{ open: 1, closed: 0 }} projects={{ p1: "Tower A" }} currentProjectId="p2" onShow={() => {}} />);
    expect(html).toContain("in Tower A");
  });
});

describe("in Vietnamese", () => {
  it("the editor and a question card use the glossary terms", async () => {
    await setLanguagePref("vi", { remember: false });
    try {
      const editor = renderToStaticMarkup(<ScheduleEditorView draft={{ ...draftOf(schedule), agentId: "claude-code" }} checks={checks} agents={agents} accounts={accounts} onChange={() => {}} onSave={() => {}} />);
      for (const s of ["Lịch chỉ chạy khi T3Lab Harness đang chạy", "Bước agent", "Lưu lịch", ">T2<", "Có thể được giao việc"]) expect(editor).toContain(s);
      expect(whenLine(schedule.when)).toBe("Hằng ngày lúc 02:00, T2–T6");
      const card = renderToStaticMarkup(<QuestionCard q={q("q_1")} now={NOW} />);
      for (const s of ["Mở chat", "Chọn trong Revit", "Tạm ẩn", "Bỏ qua"]) expect(card).toContain(s);
      expect(card).not.toContain("Open chat");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});

describe("Select in <host>", () => {
  const on = (host: string, ids: (string | number)[]) => q("q_s", { objects: { host, document: "Doc", ids } });

  it("sends each host's own select tool with the arguments it takes", () => {
    expect(selectionFor(on("revit", [101, "102", "x"]))).toMatchObject({ app: "Revit", toolId: "revit__set_selection", args: { element_ids: [101, 102], zoom: true }, count: 2 });
    expect(selectionFor(on("autocad", ["2F1", "3A0"]))).toMatchObject({ app: "AutoCAD", toolId: "autocad__selection", args: { action: "set", handles: ["2F1", "3A0"] } });
    expect(selectionFor(on("sketchup", [11, "12"]))).toMatchObject({ app: "SketchUp", toolId: "t3lab-sketchup__select_entities", args: { ids: [11, 12], zoom: true } });
    expect(selectionFor(on("archicad", ["A1B2-C3"]))).toMatchObject({ app: "Archicad", toolId: "t3lab-archicad__select_elements", args: { add: ["A1B2-C3"] } });
    expect(selectionFor(on("tekla", [7]))).toMatchObject({ app: "Tekla Structures", toolId: "t3lab-tekla__select_objects", args: { ids: [7] } });
  });

  it("hides the button for a host with no select tool, no usable ids, or a tool the Core does not list", () => {
    expect(selectionFor(on("navisworks", [1]))).toBeUndefined();
    expect(selectionFor(on("files", [1]))).toBeUndefined();
    expect(selectionFor(on("toString", [1]))).toBeUndefined();
    expect(selectionFor(on("revit", ["a", "b"]))).toBeUndefined();
    expect(selectionFor(q("q_n", { objects: undefined }))).toBeUndefined();
    expect(selectionFor(on("sketchup", [1]), new Set(["revit__set_selection"]))).toBeUndefined();
    expect(selectionFor(on("sketchup", [1]), new Set(["t3lab-sketchup__select_entities"]))).toBeDefined();
  });

  it("the card names the host and is absent where there is no tool", () => {
    expect(renderToStaticMarkup(<QuestionCard q={on("autocad", ["2F1"])} now={NOW} />)).toContain("Select in AutoCAD");
    expect(renderToStaticMarkup(<QuestionCard q={on("tekla", [7])} now={NOW} />)).toContain("Select in Tekla Structures");
    expect(renderToStaticMarkup(<QuestionCard q={on("navisworks", [7])} now={NOW} />)).not.toContain("Select in");
    expect(renderToStaticMarkup(<QuestionCard q={on("sketchup", [7])} tools={new Set(["revit__set_selection"])} now={NOW} />)).not.toContain("Select in");
  });

  it("every tool named here exists in the add-in's pinned snapshot, with the argument it is given", () => {
    const dir = new URL("../../../core/test/fixtures/addins/", import.meta.url);
    const snap: Record<string, string> = {
      revit: "revit-v1.3.0-1cb046d", autocad: "autocad-v1.3.0-5b8361b", sketchup: "sketchup-v1.3.0-9eca4d3", archicad: "archicad-v1.3.0-4b67694", tekla: "tekla-v1.3.0-fa4f769",
    };
    for (const tool of Object.values(SELECT_TOOLS)) {
      const { tools } = JSON.parse(readFileSync(new URL(`${snap[tool.host]}.tools_snapshot.json`, dir), "utf8")) as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] };
      const name = tool.toolId.split("__")[1]!;
      const found = tools.find((x) => x.name === name);
      expect(found, tool.toolId).toBeDefined();
      for (const arg of Object.keys(tool.args(tool.ids === "int" ? [1] : ["a"]))) expect(Object.keys(found!.inputSchema.properties), `${tool.toolId}.${arg}`).toContain(arg);
    }
  });
});

describe("live updates from Core events", () => {
  const known = new Set(["q_1"]);
  const ev = (type: string, payload: Record<string, unknown>) => ({ type, payload });

  it("a schedule run reloads the lists and that schedule's runs", () => {
    for (const phase of ["started", "skipped", "ended"]) expect(liveEffect(ev("schedule.run", { scheduleId: "sch_01", phase }), known)).toEqual({ lists: true, runs: "sch_01" });
  });

  it("a schedule change, a new durable question and a closed question reload the lists", () => {
    expect(liveEffect(ev("schedule.changed", { scheduleId: "sch_01", change: "edited" }), known)).toEqual({ lists: true });
    expect(liveEffect(ev("question.asked", { questionId: "q_9", durable: true }), known)).toEqual({ lists: true });
    for (const closed of ["answered", "muted", "dismissed", "expired"]) expect(liveEffect(ev("question.answered", { questionId: "q_1", closed }), known)).toEqual({ lists: true });
  });

  it("ignores chat questions, questions the view does not list, and other events", () => {
    expect(liveEffect(ev("question.asked", { questionId: "q_9" }), known)).toEqual({ lists: false });
    expect(liveEffect(ev("question.answered", { questionId: "q_other", status: "answered" }), known)).toEqual({ lists: false });
    expect(liveEffect(ev("permission.requested", {}), known)).toEqual({ lists: false });
    expect(liveEffect(ev("message.delta", undefined as never), known)).toEqual({ lists: false });
  });
});
