import { request } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEVICE_NEVER_METHODS,
  DEVICE_SCOPE_METHODS,
  questionKey,
  type ChatRequest,
  type ProviderAdapter,
  type QuestionRespondResult,
  type Schedule,
  type ServerMessage,
  type ToolPermissionRow,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import type { ToolDef, ToolOutput, ToolServer } from "../src/tools/types.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools });
  return core;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = (method: string, params: unknown = {}) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: unknown }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

const RULE = { effect: "allow", scope: "global", tool: "files__write" };

describe("who may edit rules, checks and copies (9.3, 9.7)", () => {
  it("the desktop edits rules and modes and sees why each tool is allowed or asked", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-sc-")));
    const r = (await ui.call("permissions.addRule", { rule: RULE })) as { id: string; source: string };
    expect(r.source).toBe("user");
    // Read-only is a level only the IT policy sets now.
    await c.policy.update({ maxMode: "read-only" });
    const why = (await ui.call("permissions.explain", { projectId: project.id })) as ToolPermissionRow[];
    expect(why.find((t) => t.toolId === "files__read")!.verdict).toMatchObject({ decision: "allow", reason: "Reads run without asking." });
    expect(why.find((t) => t.toolId === "files__write")!).toMatchObject({ risk: "write", staged: true, verdict: { decision: "deny", source: "mode" } });
    await c.policy.update({});
    // An old UI's "ask" is read as Accept edits.
    await ui.call("permissions.setMode", { mode: "ask" });
    const again = (await ui.call("permissions.explain", { projectId: project.id })) as ToolPermissionRow[];
    // Staged in this project: the rule is matched, but a staged write only proposes.
    expect(again.find((t) => t.toolId === "files__write")!.verdict.decision).toBe("allow");
    expect(((await ui.call("permissions.get")) as { rules: unknown[]; mode: string }).mode).toBe("accept-edits");
    expect(await ui.call("permissions.deleteRule", { id: r.id })).toEqual({ ok: true });
    await expect(ui.call("permissions.addRule", { rule: { effect: "allow", scope: "project", tool: "x" } })).rejects.toMatchObject({ code: "bad_request" });
    // Checks of a project.
    const got = (await ui.call("checks.get", { projectId: project.id })) as { defaults: boolean; checks: unknown[] };
    expect(got.defaults).toBe(true);
    const set = (await ui.call("checks.set", { projectId: project.id, checks: [{ id: "j", name: "JSON", kind: "json_parse" }] })) as { checks: { glob: string; enabled: boolean }[] };
    expect(set.checks).toMatchObject([{ glob: "**/*.json", enabled: true }]);
    await expect(ui.call("checks.set", { projectId: "nope", checks: [] })).rejects.toMatchObject({ code: "not_found" });
    ui.ws.close();
  });

  it("the CLI token gains no new method: no rules, modes, checks, copies or reports", async () => {
    const c = await boot();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const [m, p] of [
      ["permissions.get", {}], ["permissions.addRule", { rule: RULE }], ["permissions.setMode", { mode: "auto" }], ["permissions.deleteRule", { id: "x" }], ["permissions.explain", {}],
      ["checks.get", { projectId: "x" }], ["checks.set", { projectId: "x", checks: [] }], ["changeset.applyToCopy", { changeSetId: "cs_X" }], ["report.export", { source: { kind: "changeset", id: "cs_X" }, format: "csv" }],
    ] as const) await expect(cli.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    // agents.* (2026-12-01): other apps (Claude Desktop, Codex, Antigravity) give the Harness agents tasks through `t3lab mcp`.
    expect([...CLI_METHODS].sort()).toEqual(["agents.ask", "agents.list", "agents.result", "core.info", "project.list", "tools.call", "tools.list", "tools.servers"]);
    cli.ws.close();
  });

  it("a device may read checks and export reports (read scope), and nothing else new", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("P", "");
    const { code } = (await ui.call("devices.pairStart")) as { code: string };
    const paired = await post(c.port, "/api/pair", { code, name: "Phone" });
    const { token } = JSON.parse(paired.body) as { token: string };
    const t = await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` });
    const { ticket } = JSON.parse(t.body) as { ticket: string };
    const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await dev.open;
    expect(((await dev.call("checks.get", { projectId: project.id })) as { defaults: boolean }).defaults).toBe(true);
    // Allowed, and the set does not exist: not_found, not forbidden.
    await expect(dev.call("report.export", { source: { kind: "changeset", id: "cs_NOPE" }, format: "bcf" })).rejects.toMatchObject({ code: "not_found" });
    for (const [m, p] of [
      ["permissions.get", {}], ["permissions.addRule", { rule: RULE }], ["permissions.updateRule", { id: "x", rule: RULE }], ["permissions.deleteRule", { id: "x" }], ["permissions.setMode", { mode: "auto" }], ["permissions.explain", {}],
      ["checks.set", { projectId: project.id, checks: [] }], ["changeset.applyToCopy", { changeSetId: "cs_X" }],
    ] as const) await expect(dev.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    // The allow-lists: only checks.get and report.export are new, both under read.
    const all = Object.values(DEVICE_SCOPE_METHODS).flat();
    expect(all.filter((m) => m.startsWith("permissions.") || m === "checks.set" || m === "changeset.applyToCopy")).toEqual([]);
    expect(DEVICE_SCOPE_METHODS.read).toEqual(expect.arrayContaining(["checks.get", "report.export"]));
    for (const m of ["permissions.addRule", "permissions.setMode", "permissions.setWeakModels", "checks.set", "changeset.applyToCopy"] as const) expect(USER_ONLY_METHODS.has(m)).toBe(true);
    dev.ws.close();
    ui.ws.close();
  });
});

/** Waits until a run has its end event in the store. */
async function ended(store: Core["store"], runId: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (store.runEvents(runId).some((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled")) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`run ${runId} did not end`);
}

describe("durable questions of scheduled checks: who may answer, mute and edit (J06, J.3.11)", () => {
  /** A write tool that always asks, so a chat run waits on a permission request. */
  class AskingServer implements ToolServer {
    readonly id = "fake";
    readonly label = "Fake";
    readonly kind = "builtin" as const;
    async start() {}
    async stop() {}
    info() {
      return { id: this.id, label: this.label, kind: this.kind, status: "ready" as const, toolCount: 1 };
    }
    listTools(): ToolDef[] {
      return [{ name: "change", description: "Change something", inputSchema: { type: "object", properties: {} }, risk: "write" }];
    }
    async call(): Promise<ToolOutput> {
      return { text: "changed", isError: false };
    }
  }

  /** A chat whose last message is "change" calls the asking tool; anything else gets a text answer. */
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      const last = req.messages.at(-1)!;
      const text = last.role === "user" ? last.parts.map((p) => ("text" in p ? p.text : "")).join("") : "";
      if (text === "change") {
        yield { type: "tool_call_start", id: "c1", name: "fake__change" };
        yield { type: "tool_call_end", id: "c1", args: {} };
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: "ok" };
      yield { type: "finish", reason: "stop" };
    },
  };

  async function bootWithQuestions() {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, adapter);
    const tools = new ToolHost();
    tools.add(new AskingServer());
    // Ask, so a write waits for approval (an IT policy cap now; a user picks Accept edits or Auto).
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, policy: { maxMode: "ask" } });
    const c = core;
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower", "");
    const schedule = (await ui.call("schedules.set", {
      projectId: project.id, title: "Nightly", enabled: true, when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] }, target: { kind: "folder" }, checks: "all",
      agent: { agentId: "native", accountId: "mock", model: "test-model", prompt: "Check." }, limits: { maxTokens: 1000, maxMinutes: 10 }, catchUp: "once",
    })) as Schedule;
    const file = (text: string) => {
      const run = c.schedules.createRun({ scheduleId: schedule.id, dueAt: new Date().toISOString(), state: "running" });
      const r = c.schedules.fileQuestion({
        scheduleId: schedule.id, scheduleRunId: run.id, conversationId: schedule.conversationId!, key: questionKey({ scheduleId: schedule.id, text }), text,
        choices: [{ id: "fix", label: "Fix it", followUp: "Fix it." }, { id: "ok", label: "Not a problem" }, { id: "mute", label: "Ignore for 7 days", mute: { days: 7 } }],
      });
      if (r.status !== "created") throw new Error(r.status);
      return r.question;
    };
    const pair = async (name: string, scopes?: string[]) => {
      const { code } = (await ui.call("devices.pairStart")) as { code: string };
      const paired = JSON.parse((await post(c.port, "/api/pair", { code, name })).body) as { token: string; device: { id: string } };
      if (scopes) await ui.call("devices.update", { id: paired.device.id, scopes });
      const t = JSON.parse((await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${paired.token}` })).body) as { ticket: string };
      const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${t.ticket}`);
      await dev.open;
      return dev;
    };
    return { c, ui, project, schedule, file, pair };
  }

  it("a phone with the approve scope lists and answers with a choice; the answer names the device and starts the follow-up", async () => {
    const { c, ui, schedule, file, pair } = await bootWithQuestions();
    const q = file("Sheet names fail");
    const phone = await pair("Site phone");
    expect(((await phone.call("questions.list", { state: "open" })) as { id: string }[]).map((x) => x.id)).toEqual([q.id]);
    await expect(phone.call("question.respond", { questionId: q.id })).rejects.toMatchObject({ code: "bad_request" });
    await expect(phone.call("question.respond", { questionId: q.id, answer: "yes" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/choice/) });
    const r = (await phone.call("question.respond", { questionId: q.id, choiceId: "fix", note: "from site" })) as QuestionRespondResult;
    expect(r.ok).toBe(true);
    expect(r.question!.answer).toMatchObject({ choiceId: "fix", note: "from site", answeredBy: { id: expect.stringMatching(/^device:/), label: "Site phone", device: "Site phone" } });
    // The PC's Windows user is not recorded for a phone's answer.
    expect(r.question!.answer!.answeredBy.windowsUser).toBeUndefined();
    expect(r.followUp).toMatchObject({ conversationId: schedule.conversationId, runId: expect.any(String) });
    await ended(c.store, r.followUp!.runId!);
    // Answering again, from anywhere, is refused with who and when.
    await expect(ui.call("question.respond", { questionId: q.id, choiceId: "ok" })).rejects.toThrow(/Already answered by Site phone at /);
    // The phone's answer is in the device trail.
    const audit = await ui.call("devices.audit", {});
    expect(JSON.stringify(audit)).toContain(q.id);
    phone.ws.close();
    ui.ws.close();
  });

  it("the desktop answers as the local user; mute, dismiss and schedule editing are the desktop's only", async () => {
    const { ui, schedule, file, pair } = await bootWithQuestions();
    const a = file("A fails");
    const b = file("B fails");
    const r = (await ui.call("question.respond", { questionId: a.id, choiceId: "ok" })) as QuestionRespondResult;
    expect(r.question!.answer!.answeredBy).toMatchObject({ id: "local" });
    expect(r.followUp).toBeUndefined();

    const phone = await pair("Phone");
    for (const [m, p] of [
      ["questions.mute", { id: b.id, days: 7 }], ["questions.dismiss", { id: b.id }],
      ["schedules.list", {}], ["schedules.get", { id: schedule.id }], ["schedules.set", { ...schedule }], ["schedules.delete", { id: schedule.id }], ["schedules.runNow", { id: schedule.id }], ["schedules.runs", { id: schedule.id }],
    ] as const) await expect(phone.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    expect(await ui.call("questions.mute", { id: b.id, days: 7 })).toMatchObject({ state: "dismissed" });
    for (const m of ["questions.mute", "questions.dismiss", "schedules.set", "schedules.delete", "schedules.runNow"] as const) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    expect(DEVICE_SCOPE_METHODS.approve).toEqual(expect.arrayContaining(["question.respond", "questions.list", "questions.get"]));
    expect(DEVICE_SCOPE_METHODS.send).not.toContain("question.respond");
    phone.ws.close();
    ui.ws.close();
  });

  it("a device without approve may list but not answer; the CLI token may do neither", async () => {
    const { c, ui, file, pair } = await bootWithQuestions();
    const q = file("C fails");
    const reader = await pair("Reader", ["read"]);
    expect(((await reader.call("questions.list", {})) as unknown[]).length).toBe(1);
    await expect(reader.call("question.respond", { questionId: q.id, choiceId: "ok" })).rejects.toMatchObject({ code: "forbidden" });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const [m, p] of [["questions.list", {}], ["question.respond", { questionId: q.id, choiceId: "ok" }], ["questions.mute", { id: q.id, days: 1 }]] as const) {
      await expect(cli.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(c.schedules.getQuestion(q.id)!.state).toBe("open");
    cli.ws.close();
    reader.ws.close();
    ui.ws.close();
  });

  it("an answer never resolves a permission request, from the desktop or a phone", async () => {
    const { c, ui, project, pair } = await bootWithQuestions();
    const conv = c.store.createConversation("Chat", project.id);
    const run = c.runner.send({ conversationId: conv.id, accountId: "mock", model: "test-model", text: "change" });
    for (let i = 0; i < 200 && !c.runner.pendingApprovals().length; i++) await new Promise((r) => setTimeout(r, 10));
    const requestId = (c.runner.pendingApprovals()[0]!.payload as { requestId: string }).requestId;
    const phone = await pair("Phone");
    expect(await phone.call("question.respond", { questionId: requestId, choiceId: "fix" })).toEqual({ ok: false });
    expect(await ui.call("question.respond", { questionId: requestId, answer: "allow" })).toEqual({ ok: false });
    expect(c.runner.pendingApprovals().map((e) => (e.payload as { requestId: string }).requestId)).toEqual([requestId]);
    c.runner.cancel(run.runId);
    await run.done.catch(() => undefined);
    phone.ws.close();
    ui.ws.close();
  });
});
