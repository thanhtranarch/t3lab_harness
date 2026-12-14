import { describe, expect, it } from "vitest";
import { teamsMessageText, type Schedule, type ScheduleRun, type TeamsMessage } from "@t3lab/protocol";
import { TeamsAutoPoster } from "../src/notify/autoPost.js";
import { TeamsNotifier } from "../src/notify/teams.js";
import { ScheduleService } from "../src/schedules/service.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";

const URL_PP = "https://default1234abcd.56.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/0a1b/triggers/manual/paths/invoke?sig=S3cr3t";

function rig(o: { allowed?: boolean; url?: boolean; approvalCards?: boolean } = {}) {
  const posts: { url: string; message: TeamsMessage }[] = [];
  const logs: string[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    posts.push({ url: String(url), message: JSON.parse(String(init.body)) as TeamsMessage });
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;
  const state = { allowed: o.allowed ?? true };
  const teams = new TeamsNotifier({ file: null, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => true, persistence: "memory", fetch: fakeFetch, log: (l) => logs.push(l) });
  if (o.url !== false) teams.set("p1", URL_PP);
  if (o.url !== false && o.approvalCards !== false) teams.setOptions("p1", { approvalCards: true });
  const poster = new TeamsAutoPoster({ teams, allowed: () => state.allowed, projectName: () => "Tower A", conversation: (id) => (id === "conv1" ? { projectId: "p1", title: "Level 3" } : undefined), lang: () => "en", pairBase: () => "https://pc.tail.ts.net/", log: (l) => logs.push(l) });
  return { posts, logs, state, poster };
}

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  id: "sch_1", projectId: "p1", title: "Nightly naming", enabled: true, when: { kind: "daily", time: "02:00", days: [1] }, target: { kind: "folder" }, checks: "all",
  limits: { maxTokens: 1000, maxMinutes: 5, maxQuestionsPerRun: 10 }, catchUp: "once", createdBy: { kind: "user", id: "user", label: "You" }, createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z", ...patch,
});
const run: ScheduleRun = { id: "r1", scheduleId: "sch_1", dueAt: "2026-12-14T02:00:00Z", state: "done", checks: { passed: 3, failed: 1, errors: 0 }, questions: ["q_1"], endedAt: "2026-12-14T02:05:00Z" };

describe("Teams auto-post of a scheduled run (TM03)", () => {
  it("posts the result when policy, URL and the schedule's switch are all on", async () => {
    const r = rig();
    const res = await r.poster.scheduleEnded(schedule({ teamsPost: true }), run);
    expect(res).toMatchObject({ ok: true });
    expect(r.posts).toHaveLength(1);
    expect(r.posts[0]!.url).toBe(URL_PP);
    const text = teamsMessageText(r.posts[0]!.message);
    expect(text).toContain("Scheduled check: Nightly naming");
    expect(text).toContain("Checks: 3 passed, 1 failed, 0 errors");
  });

  it("posts nothing without the schedule's switch, without the policy, or without a URL", async () => {
    const off = rig();
    expect(await off.poster.scheduleEnded(schedule(), run)).toBeUndefined();
    expect(await off.poster.scheduleEnded(schedule({ teamsPost: false }), run)).toBeUndefined();
    const policy = rig({ allowed: false });
    expect(await policy.poster.scheduleEnded(schedule({ teamsPost: true }), run)).toBeUndefined();
    const noUrl = rig({ url: false });
    expect(await noUrl.poster.scheduleEnded(schedule({ teamsPost: true }), run)).toMatchObject({ ok: false, reason: "no_url" });
    expect([off, policy, noUrl].flatMap((x) => x.posts)).toHaveLength(0);
  });

  it("a failed post is logged without the URL and does not throw", async () => {
    const r = rig();
    const failing = new TeamsAutoPoster({ teams: { entry: () => undefined, post: async () => { throw new Error("boom"); } }, allowed: () => true, projectName: () => undefined, lang: () => "en", pairBase: () => undefined, log: (l) => r.logs.push(l) });
    await expect(failing.scheduleEnded(schedule({ teamsPost: true }), run)).resolves.toBeUndefined();
    expect(r.logs.join("\n")).toContain("boom");
    expect(r.logs.join("\n")).not.toContain("S3cr3t");
  });

  it("the schedule service calls the hook once the run's end is recorded", async () => {
    const db = openDatabase(":memory:");
    const chats = new Store(db);
    const project = chats.createProject("Tower A", "", "C:/x");
    const store = new ScheduleStore(db);
    const seen: ScheduleRun[] = [];
    const svc = new ScheduleService({
      store, chats, policyAllows: () => true, agentRefusal: () => undefined, projectFolder: () => null, hostState: async () => "ok",
      executor: async () => ({ checks: { passed: 1, failed: 0, errors: 0 } }), onRunEnded: (_s, r) => void seen.push(r), log: () => {},
    });
    const s = store.save({ projectId: project.id, title: "T", enabled: true, when: { kind: "daily", time: "02:00", days: [1] }, target: { kind: "model", host: "revit" }, checks: "all", limits: { maxTokens: 10, maxMinutes: 5, maxQuestionsPerRun: 10 }, catchUp: "once", teamsPost: true }, { kind: "user", id: "user", label: "You" });
    expect(store.get(s.id)!.teamsPost).toBe(true);
    await svc.runNow(s.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ state: "done", checks: { passed: 1, failed: 0, errors: 0 } });
  });
});

describe("Teams approval card (TM04)", () => {
  const ev = (requestId: string, conversationId = "conv1") => ({ type: "permission.requested", conversationId, payload: { requestId, name: "delete_elements", server: "t3lab-revit-mcp", risk: "destructive" } }) as never;
  const settle = () => new Promise((r) => setTimeout(r, 10));

  it("posts the card with the app link and the phone link when the project opted in", async () => {
    const r = rig();
    await r.poster.approvalWaiting("p1", "conv1", "Level 3", { requestId: "req1", name: "delete_elements", server: "t3lab-revit-mcp", risk: "destructive" });
    const card = r.posts[0]!.message.attachments[0]!.content;
    expect(card.actions!.map((a) => a.url)).toEqual(["t3lab://approvals?conversation=conv1&request=req1", "https://pc.tail.ts.net/"]);
  });

  it("posts nothing by default, under the policy, or for a chat outside a project", async () => {
    const off = rig({ approvalCards: false });
    off.poster.onEvent(ev("a"));
    const policy = rig({ allowed: false });
    policy.poster.onEvent(ev("b"));
    const other = rig();
    other.poster.onEvent(ev("c", "unknown"));
    await settle();
    expect([off, policy, other].flatMap((x) => x.posts)).toHaveLength(0);
  });

  it("posts once per waiting approval, and again for another one", async () => {
    const r = rig();
    r.poster.onEvent(ev("a"));
    r.poster.onEvent(ev("a"));
    await settle();
    expect(r.posts).toHaveLength(1);
    r.poster.onEvent({ type: "tool.call", conversationId: "conv1", payload: {} } as never);
    await settle();
    expect(r.posts).toHaveLength(1);
  });

  it("the project's switch is kept with the URL, needs a URL and the policy, and survives a new URL", () => {
    const r = rig({ url: false });
    const teams = new TeamsNotifier({ file: null, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => true, persistence: "memory" });
    expect(teams.setOptions("p1", { approvalCards: true })).toEqual({ ok: false, reason: "no_url" });
    teams.set("p1", URL_PP);
    expect(teams.entry("p1")?.approvalCards).toBeUndefined();
    expect(teams.setOptions("p1", { approvalCards: true })).toMatchObject({ ok: true, entry: { approvalCards: true } });
    teams.set("p1", URL_PP);
    expect(teams.entry("p1")?.approvalCards).toBe(true);
    expect(teams.setOptions("p1", { approvalCards: false })).toMatchObject({ ok: true });
    expect(teams.entry("p1")?.approvalCards).toBeUndefined();
    expect(r.posts).toHaveLength(0);
  });
});
