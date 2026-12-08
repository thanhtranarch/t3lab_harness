import { request } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, type ItPolicy, type Schedule, type ScheduleRun, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import { KNOWN_AGENTS } from "../src/agents/known.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { AgentStateStore } from "../src/agents/state.js";
import { startCore, type Core } from "../src/app.js";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

/** A Core with the Gemini CLI entry (Google sign-in, rule 9) next to the native agent. */
async function boot(policy?: ItPolicy) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const gem = KNOWN_AGENTS.find((k) => k.config.id === "gemini-cli")!;
  const agents = new AgentRegistry().add(new AcpAgent({ ...gem.config, command: process.execPath }, { clientVersion: "t", state: new AgentStateStore(), meta: gem.meta }));
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, agents, ...(policy ? { policy } : {}) });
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

function http(port: number, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method, headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

const input = (projectId: string, over: Record<string, unknown> = {}) => ({
  projectId,
  title: "Nightly naming",
  enabled: true,
  when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
  target: { kind: "folder" },
  checks: "all",
  limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
  catchUp: "once",
  ...over,
});

describe("schedules RPC (J.3.11)", () => {
  it("the desktop makes, runs, lists and deletes a schedule; /health counts enabled schedules", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-sch-")));
    expect(JSON.parse((await http(c.port, "/health?runs=1")).body)).toMatchObject({ activeRuns: 0, schedules: 0 });

    const s = (await ui.call("schedules.set", input(project.id))) as Schedule;
    expect(s).toMatchObject({ id: expect.stringMatching(/^sch_/), createdBy: { kind: "user" }, conversationId: expect.any(String) });
    expect(await ui.call("schedules.get", { id: s.id })).toEqual(s);
    expect(await ui.call("schedules.list", { projectId: project.id })).toEqual([s]);
    expect(JSON.parse((await http(c.port, "/health?runs=1")).body)).toMatchObject({ schedules: 1 });
    // A plain /health says nothing about runs or schedules.
    expect(JSON.parse((await http(c.port, "/health")).body).schedules).toBeUndefined();

    const run = (await ui.call("schedules.runNow", { id: s.id })) as ScheduleRun;
    expect(run).toMatchObject({ scheduleId: s.id, state: "running" });
    await new Promise((r) => setTimeout(r, 20));
    expect(((await ui.call("schedules.runs", { id: s.id })) as ScheduleRun[])[0]).toMatchObject({ id: run.id, state: "done" });
    expect(await ui.call("questions.list", { projectId: project.id })).toEqual([]);
    // The audit events are in the schedule's chat.
    const types = c.store.events(s.conversationId!).map((e) => e.type);
    expect(types).toEqual(["schedule.changed", "schedule.run", "schedule.run"]);

    const off = (await ui.call("schedules.set", { ...input(project.id), id: s.id, enabled: false })) as Schedule;
    expect(off.enabled).toBe(false);
    expect(JSON.parse((await http(c.port, "/health?runs=1")).body)).toMatchObject({ schedules: 0 });
    expect(await ui.call("schedules.delete", { id: s.id })).toEqual({ ok: true });
    expect(await ui.call("schedules.get", { id: s.id })).toBeNull();
    expect(await ui.call("schedules.delete", { id: s.id })).toEqual({ ok: false });
    await expect(ui.call("schedules.runNow", { id: s.id })).rejects.toMatchObject({ code: "not_found" });
    await expect(ui.call("schedules.set", input("nope"))).rejects.toMatchObject({ code: "not_found" });
    ui.ws.close();
  });

  it("after approvals.subscribe the desktop is pushed schedule.changed and schedule.run (the Schedules view needs no polling)", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-sch-")));
    const pushed: { type: string; payload: Record<string, unknown> }[] = [];
    ui.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval") pushed.push(m.event as never);
    });
    await ui.call("approvals.subscribe");
    const s = (await ui.call("schedules.set", input(project.id))) as Schedule;
    await ui.call("schedules.runNow", { id: s.id });
    for (let i = 0; i < 100 && !pushed.some((e) => e.type === "schedule.run" && e.payload.phase === "ended"); i++) await new Promise((r) => setTimeout(r, 20));
    expect(pushed.filter((e) => e.type === "schedule.changed").map((e) => e.payload.change)).toEqual(["created"]);
    expect(pushed.filter((e) => e.type === "schedule.run").map((e) => [e.payload.phase, e.payload.scheduleId])).toEqual([["started", s.id], ["ended", s.id]]);
    ui.ws.close();
  });

  it("an agent with a Google sign-in is refused when saved, and again when it fires (the Hub's delegatable check)", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-sch-")));
    expect(c.hub.delegatable(c.runner.agents.get("gemini-cli")!.descriptor)).toBe(false);
    await expect(ui.call("schedules.set", input(project.id, { agent: { agentId: "gemini-cli", prompt: "Review" } }))).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/Google account/) });
    // Saved some other way (an old file, team sync): refused when it fires, and switched off.
    const s = c.schedules.save(input(project.id, { agent: { agentId: "gemini-cli", prompt: "Review" } }) as Parameters<typeof c.schedules.save>[0], { kind: "user", id: "user" });
    expect(await ui.call("schedules.runNow", { id: s.id })).toMatchObject({ state: "skipped", skipReason: "agent_not_allowed" });
    expect(c.schedules.get(s.id)!.enabled).toBe(false);
    // The native agent is fine.
    expect(await ui.call("schedules.set", input(project.id, { title: "Native", agent: { agentId: "native", prompt: "Review" } }))).toMatchObject({ agent: { agentId: "native" } });
    ui.ws.close();
  });

  it("the IT policy switch: schedules off skips Run now and keeps nothing in the tray", async () => {
    const c = await boot({ schedules: "off" });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-sch-")));
    const s = (await ui.call("schedules.set", input(project.id))) as Schedule;
    expect(await ui.call("schedules.runNow", { id: s.id })).toMatchObject({ state: "skipped", skipReason: "disabled_by_policy" });
    expect(JSON.parse((await http(c.port, "/health?runs=1")).body)).toMatchObject({ schedules: 0 });
    await c.policy.update({});
    expect(JSON.parse((await http(c.port, "/health?runs=1")).body)).toMatchObject({ schedules: 1 });
    ui.ws.close();
  });

  it("scopes: schedules, mute and dismiss are the desktop's; a phone lists and reads questions; the CLI token gets nothing", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = c.store.createProject("Tower A", "");
    const { code } = (await ui.call("devices.pairStart")) as { code: string };
    const { token } = JSON.parse((await http(c.port, "/api/pair", "POST", { code, name: "Phone" })).body) as { token: string };
    const { ticket } = JSON.parse((await http(c.port, "/api/ticket", "POST", undefined, { authorization: `Bearer ${token}` })).body) as { ticket: string };
    const phone = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await phone.open;
    expect(await phone.call("questions.list", { projectId: project.id })).toEqual([]);
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    const methods = ["schedules.list", "schedules.get", "schedules.set", "schedules.delete", "schedules.runNow", "schedules.runs"] as const;
    for (const m of methods) {
      await expect(phone.call(m, { id: "sch_X", projectId: project.id }), m).rejects.toMatchObject({ code: "forbidden" });
      await expect(cli.call(m, { id: "sch_X" }), m).rejects.toMatchObject({ code: "forbidden" });
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    await expect(cli.call("questions.list", {})).rejects.toMatchObject({ code: "forbidden" });
    // J06's table: questions.list / get for a phone with read or approve; question.respond with approve;
    // schedules.*, questions.mute and questions.dismiss at the desktop only; nothing for the CLI.
    for (const m of ["questions.list", "questions.get"] as const) {
      expect(DEVICE_SCOPE_METHODS.approve).toContain(m);
      expect(DEVICE_SCOPE_METHODS.read).toContain(m);
    }
    expect(DEVICE_SCOPE_METHODS.approve).toContain("question.respond");
    for (const m of ["questions.mute", "questions.dismiss"] as const) {
      await expect(phone.call(m, { id: "q_X", days: 7 }), m).rejects.toMatchObject({ code: "forbidden" });
      await expect(cli.call(m, { id: "q_X", days: 7 }), m).rejects.toMatchObject({ code: "forbidden" });
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    phone.ws.close();
    cli.ws.close();
    ui.ws.close();
  });
});
