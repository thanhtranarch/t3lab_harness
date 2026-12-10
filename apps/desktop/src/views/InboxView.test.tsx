import type { BusEvent, InboxChat, InboxPlan, InboxRun, PermissionRequestedPayload, Project, Question, QuestionAskedPayload } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyWaitingEvent, badgeText, inboxCounts, inboxItems, inboxWhere, unnamedChats, type Waiting } from "../core/inbox";
import { setLanguagePref } from "../i18n";
import { InboxFilters, InboxList, type InboxListProps } from "./InboxView";

const NOW = new Date("2026-12-08T10:00:00Z");
const from = { kind: "agent" as const, id: "native", label: "Assistant" };

const approval = (id: string, ts: string, conversationId = "c1", patch: Partial<PermissionRequestedPayload> = {}, runId = "run_1"): BusEvent<PermissionRequestedPayload> => ({
  id: `e_${id}`, seq: 1, ts, conversationId, runId, type: "permission.requested", from,
  payload: { requestId: id, callId: `call_${id}`, toolId: "files__write", server: "files", name: "write", args: { path: "notes.txt" }, risk: "write", ...patch } as PermissionRequestedPayload,
});
const ask = (id: string, ts: string, patch: Partial<QuestionAskedPayload> = {}): BusEvent<QuestionAskedPayload> => ({
  id: `e_${id}`, seq: 2, ts, conversationId: "c2", runId: "run_2", type: "question.asked", from,
  payload: { questionId: id, question: "Which level?", options: ["Level 1", "Level 2"], agentLabel: "Assistant", expiresAt: "2026-12-08T11:00:00Z", ...patch },
});
const question = (id: string, createdAt: string, patch: Partial<Question> = {}): Question => ({
  id, source: { scheduleId: "sch_01", scheduleRunId: "r1", conversationId: "c3" }, key: "a".repeat(64),
  text: "Doors have a fire rating: 4 of 212 fail", choices: [{ id: "fix", label: "Open a chat to fix", followUp: "Fix them" }, { id: "ok", label: "Not a problem" }],
  seen: 1, state: "open", expiresAt: "2026-12-15T02:00:00Z", createdAt, updatedAt: createdAt, ...patch,
});
const run = (id: string, at: string, patch: Partial<InboxRun> = {}): InboxRun => ({ id, conversationId: "c1", runId: "run_9", status: "finished", finished: 2, failed: 1, agents: ["Clash check", "Sheet naming", "Door schedule"], at, ...patch });

const projects: Project[] = [{ id: "p1", name: "Riverside", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" } as Project];
const chats = new Map<string, InboxChat>([
  ["c1", { id: "c1", title: "Coordination", projectId: "p1" }],
  ["c2", { id: "c2", title: "Levels", projectId: null }],
  ["c3", { id: "c3", title: "Nightly model check", projectId: "p1" }],
]);
const noop = () => {};
const actions = { approve: noop, answerAsk: async () => {}, answerQuestion: async () => ({ ok: true }), markSeen: noop, open: noop, openSchedules: noop };

describe("inbox model (F01)", () => {
  it("merges approvals, questions and finished runs newest first; expired, closed and durable copies are left out", () => {
    const items = inboxItems({
      approvals: [approval("a1", "2026-12-08T09:00:00Z")],
      asks: [ask("q1", "2026-12-08T09:30:00Z"), ask("q_old", "2026-12-08T08:00:00Z", { expiresAt: "2026-12-08T09:00:00Z" }), ask("q_dur", "2026-12-08T09:40:00Z", { durable: true })],
      questions: [question("q2", "2026-12-08T07:00:00Z"), question("q3", "2026-12-08T07:30:00Z", { state: "answered" }), question("q4", "2026-12-01T07:00:00Z", { expiresAt: "2026-12-08T00:00:00Z" })],
      runs: [run("orc_1", "2026-12-08T09:45:00Z")],
    }, NOW);
    expect(items.map((i) => i.key)).toEqual(["r:orc_1", "q:q1", "a:a1", "q:q2"]);
    expect(inboxCounts(items)).toEqual({ all: 4, approval: 1, question: 2, run: 1, plan: 0 });
  });

  it("names where an item waits, and which chats the Core has not named yet", () => {
    const items = inboxItems({ approvals: [approval("a1", "2026-12-08T09:00:00Z"), approval("a2", "2026-12-08T09:01:00Z", "c9", {}, "cli_1")], asks: [ask("q1", "2026-12-08T09:30:00Z")], questions: [], runs: [] }, NOW);
    const [q, cli, a] = items;
    expect(inboxWhere(a!, chats, projects)).toEqual({ chat: "Coordination", project: { id: "p1", name: "Riverside" } });
    expect(inboxWhere(q!, chats, projects)).toEqual({ chat: "Levels" });
    expect(inboxWhere(cli!, chats, projects)).toEqual({ cli: true });
    expect(unnamedChats(items, chats)).toEqual(["c9"]);
  });

  it("follows the approval events: requested, resolved, ask_user asked and answered; a durable question asks for questions.list", () => {
    let w: Waiting = { approvals: [], asks: [], questions: [question("q2", "2026-12-08T07:00:00Z")] };
    w = applyWaitingEvent(w, approval("a1", "2026-12-08T09:00:00Z")).next;
    w = applyWaitingEvent(w, approval("a1", "2026-12-08T09:00:00Z")).next;
    expect(w.approvals).toHaveLength(1);
    w = applyWaitingEvent(w, ask("q1", "2026-12-08T09:30:00Z")).next;
    expect(w.asks).toHaveLength(1);
    expect(applyWaitingEvent(w, ask("q5", "2026-12-08T09:30:00Z", { durable: true })).reloadQuestions).toBe(true);
    w = applyWaitingEvent(w, { ...approval("a1", ""), type: "permission.resolved", payload: { requestId: "a1", decision: "deny" } } as unknown as BusEvent).next;
    expect(w.approvals).toEqual([]);
    w = applyWaitingEvent(w, { ...ask("q1", ""), type: "question.answered", payload: { questionId: "q1", status: "answered" } } as unknown as BusEvent).next;
    w = applyWaitingEvent(w, { ...ask("q2", ""), type: "question.answered", payload: { questionId: "q2", status: "answered" } } as unknown as BusEvent).next;
    expect(w).toEqual({ approvals: [], asks: [], questions: [] });
  });

  it("shows the rail badge only when something waits", () => {
    expect(badgeText(0)).toBe("");
    expect(badgeText(7)).toBe("7");
    expect(badgeText(140)).toBe("99+");
  });
});

describe("InboxList", () => {
  const items = inboxItems({
    approvals: [approval("a1", "2026-12-08T09:00:00Z", "c1", { risk: "destructive" })],
    asks: [ask("q1", "2026-12-08T09:30:00Z")],
    questions: [question("q2", "2026-12-08T07:00:00Z")],
    runs: [run("orc_1", "2026-12-08T09:45:00Z")],
  }, NOW);
  const props: InboxListProps = { items, counts: inboxCounts(items), chats, projects, loaded: true, now: NOW, ...actions };

  it("renders each row with what, where, when and its action; an approval is the chat's own card", () => {
    const html = renderToStaticMarkup(<InboxList {...props} />);
    expect(html).toContain("Riverside");
    expect(html).toContain("Coordination");
    expect(html).toContain("Allow once");
    expect(html).toContain("Deny");
    // A destructive call asks every time: the inbox offers no "Allow in this chat" either.
    expect(html).not.toContain("Allow in this chat");
    expect(html).toContain("Level 2");
    expect(html).toContain("Open a chat to fix");
    expect(html).toContain("Subagents: Clash check, Sheet naming, Door schedule");
    expect(html).toContain("2 of 3 finished");
    expect(html).toContain("Mark as seen");
    expect(html.match(/Open chat</g)?.length).toBe(4);
    expect(html).toContain('dateTime="2026-12-08T09:45:00Z"');
  });

  it("offers the same remember choices as the chat for a write in a project chat", () => {
    const only = inboxItems({ approvals: [approval("a1", "2026-12-08T09:00:00Z")], asks: [], questions: [], runs: [] }, NOW);
    const html = renderToStaticMarkup(<InboxList {...props} items={only} counts={inboxCounts(only)} />);
    expect(html).toContain("Allow once");
    expect(html).toContain("Always allow in this project");
  });

  it("says when nothing waits, in English and Vietnamese", async () => {
    const empty = { ...props, items: [], counts: inboxCounts([]) };
    expect(renderToStaticMarkup(<InboxList {...empty} />)).toContain("Nothing waits for you.");
    await setLanguagePref("vi", { remember: false });
    try {
      const html = renderToStaticMarkup(<InboxList {...empty} />);
      expect(html).toContain("Hộp thư đến");
      expect(html).toContain("Không có việc nào đang chờ bạn.");
      expect(renderToStaticMarkup(<InboxList {...props} />)).toContain("Đánh dấu đã xem");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});

describe("Inbox kind Plans (N03c)", () => {
  const plan = (id: string, kind: InboxPlan["kind"], at: string, patch: Partial<InboxPlan> = {}): InboxPlan => ({ id: `pls_1:${kind}:${id}`, sessionId: "pls_1", conversationId: "c1", title: "Check the doors on level 2", kind, done: 2, total: 5, at, ...patch });
  const items = inboxItems({ approvals: [], asks: [], questions: [], runs: [run("orc_1", "2026-12-08T08:00:00Z")], plans: [plan("1", "proposed", "2026-12-08T09:00:00Z"), plan("2", "done", "2026-12-08T09:30:00Z", { done: 5 }), plan("3", "failed", "2026-12-08T09:40:00Z"), plan("4", "paused", "2026-12-08T09:50:00Z")] }, NOW);
  const props: InboxListProps = { items, counts: inboxCounts(items), chats, projects, loaded: true, now: NOW, ...actions };

  it("merges plans into the list newest first and counts them as their own kind", () => {
    expect(items.map((i) => i.key)).toEqual(["p:pls_1:paused:4", "p:pls_1:failed:3", "p:pls_1:done:2", "p:pls_1:proposed:1", "r:orc_1"]);
    expect(inboxCounts(items)).toEqual({ all: 5, approval: 0, question: 0, run: 1, plan: 4 });
    expect(inboxWhere(items[0]!, chats, projects)).toEqual({ chat: "Coordination", project: { id: "p1", name: "Riverside" } });
  });

  it("says what each plan needs: Accept in the planner chat, or Mark as seen", () => {
    const html = renderToStaticMarkup(<InboxList {...props} />);
    // The kind is a filter of the side list, with its count; picked, it titles the page.
    const side = renderToStaticMarkup(<InboxFilters counts={props.counts} filter="all" onFilter={() => {}} />);
    expect(side).toContain("Plans");
    expect(renderToStaticMarkup(<InboxList {...props} filter="plan" />)).toContain(">Plans</h1>");
    for (const s of ["Plan waiting for you", "Accept it in the planner chat.", "Plan finished: 5 of 5 steps", "Plan failed after 2 of 5 steps", "Plan paused after 2 of 5 steps", "Check the doors on level 2"]) expect(html).toContain(s);
    // Three plans that ended or stopped can be marked seen, a proposal cannot, and the run has its own button.
    expect(html.match(/Mark as seen/g)?.length).toBe(4);
  });
});
