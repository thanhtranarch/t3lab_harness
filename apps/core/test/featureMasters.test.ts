/** FT06: the master switches. Off stops each function's background work; on brings it back with what was stored. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FEATURE_OFF_MESSAGE, USER_TOOL_SERVER,
  type FeatureId, type ItPolicy, type PacksState, type PlannerSession, type Schedule, type ScheduleInput, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { AgentRuntime } from "../src/agents/runtime.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { Store } from "../src/bus/store.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { PackService } from "../src/packs/service.js";
import { LocalModelService } from "../src/providers/localModel.js";
import { MockAdapter } from "../src/providers/mock.js";
import { PackManager } from "../src/providers/packs.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ScheduleService, TICK_MS } from "../src/schedules/service.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { ToolHost } from "../src/tools/host.js";

let core: Core | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await core?.close();
  core = undefined;
});

const tmp = () => mkdtempSync(join(tmpdir(), "t3-masters-"));
const schedule = (projectId: string): ScheduleInput => ({
  projectId, title: "Nightly", enabled: true, when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5, 6, 7] }, target: { kind: "folder" },
  checks: "all", limits: { maxTokens: 1000, maxMinutes: 30, maxQuestionsPerRun: 1 }, catchUp: "once",
});

async function boot(o: { policy?: ItPolicy; agents?: AgentRegistry; teamsFetch?: typeof fetch } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:", cliAccess: false },
    {
      db: ":memory:", providers, tools: new ToolHost(), userTools: true, artifactTools: true, policy: o.policy ?? {}, assistant: { timer: false }, remote: { env: { PATH: "" } },
      ...(o.agents ? { agents: o.agents } : {}), ...(o.teamsFetch ? { teams: { fetch: o.teamsFetch } } : {}),
    },
  );
  return core;
}

async function ui(c: Core) {
  const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  const inbox: ServerMessage[] = [];
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  let next = 1;
  const raw = async (method: string, params: unknown = {}): Promise<{ result?: unknown; error?: { code: string; message: string } }> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 1000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) return m as never;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`no answer to ${method}`);
  };
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const r = await raw(method, params);
    if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
    return r.result as T;
  };
  const set = (id: FeatureId, on: boolean) => call("features.set", { id, on });
  return { raw, call, set };
}

const OFF = { code: "forbidden", message: FEATURE_OFF_MESSAGE };

describe("schedules", () => {
  it("off: the tick does nothing, Run now is refused, the tray count is 0; on: what was due while off is not caught up", async () => {
    vi.useFakeTimers({ now: new Date("2026-03-02T00:00:00Z") });
    const db = openDatabase(":memory:");
    const chats = new Store(db);
    const project = chats.createProject("A", "", tmp());
    const store = new ScheduleStore(db);
    let off = false;
    const executor = vi.fn(async () => ({}));
    const svc = new ScheduleService({
      store, chats, policyAllows: () => true, switchedOff: () => off, agentRefusal: () => undefined,
      projectFolder: (id) => chats.getProject(id)?.rootFolder ?? null, executor, timeZone: () => "UTC", log: () => {},
    });
    const s = store.save(schedule(project.id), { kind: "user", id: "user", label: "You" });
    svc.start();
    expect(svc.enabledCount()).toBe(1);

    off = true;
    await svc.applySwitch();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    await svc.tick();
    expect(executor).not.toHaveBeenCalled();
    expect(store.lastRun(s.id)).toBeFalsy();
    await expect(svc.runNow(s.id)).rejects.toMatchObject({ message: FEATURE_OFF_MESSAGE });
    expect(svc.enabledCount()).toBe(0);

    off = false;
    await svc.applySwitch();
    expect(svc.enabledCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(executor).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(executor).toHaveBeenCalledTimes(1);
    await svc.stop();
  });

  it("in the Core: Run now is refused with the Features text, and on again the schedule is still listed", async () => {
    const c = await boot();
    const s = await ui(c);
    const project = (await s.call<{ id: string }[]>("project.list"))[0]!;
    c.schedules.save(schedule(project.id), { kind: "user", id: "user", label: "You" });
    await s.set("schedules", false);
    expect((await s.raw("schedules.runNow", { id: "x" })).error).toEqual(OFF);
    await expect(c.scheduleService.runNow(c.schedules.list({})[0]!.id)).rejects.toMatchObject({ message: FEATURE_OFF_MESSAGE });
    expect(c.scheduleService.enabledCount()).toBe(0);
    await s.set("schedules", true);
    expect(c.scheduleService.enabledCount()).toBe(1);
    expect(c.schedules.list({}) as Schedule[]).toMatchObject([{ title: "Nightly", enabled: true }]);
  });
});

describe("agent teams", () => {
  it("off: no new team chat, a running plan pauses; on: the team is still listed", async () => {
    const c = await boot();
    const s = await ui(c);
    const saved = (await s.call<{ team: { id: string } }>("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model: "mock-echo" })).team;
    vi.spyOn(c.planner, "list").mockReturnValue([{ id: "plan1", state: "running" } as PlannerSession]);
    const control = vi.spyOn(c.planner, "control").mockReturnValue({} as PlannerSession);
    await s.set("agentTeams", false);
    expect(control).toHaveBeenCalledWith("plan1", "pause");
    expect((await s.raw("conversation.create", { teamId: saved.id })).error).toEqual(OFF);
    expect((await s.raw("agentTeams.templates")).result).toBeDefined();
    expect((await s.raw("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model: "mock-echo" })).error).toEqual(OFF);
    await s.set("agentTeams", true);
    expect((await s.call<{ id: string }[]>("agentTeams.list")).map((t) => t.id)).toEqual([saved.id]);
    expect((await s.raw("conversation.create", { teamId: saved.id })).result).toBeDefined();
  });
});

describe("Builder tools", () => {
  it("off: the tool server leaves; on: it is back", async () => {
    const c = await boot();
    const s = await ui(c);
    expect(c.tools.has(USER_TOOL_SERVER)).toBe(true);
    await s.set("userTools", false);
    expect(c.tools.has(USER_TOOL_SERVER)).toBe(false);
    await s.set("userTools", true);
    expect(c.tools.has(USER_TOOL_SERVER)).toBe(true);
  });
});

describe("artifacts", () => {
  it("off: the agents lose the artifact tools, also by the IT policy; on: they are back", async () => {
    const c = await boot();
    const s = await ui(c);
    expect(c.tools.has("artifacts")).toBe(true);
    await s.set("artifacts", false);
    expect(c.tools.has("artifacts")).toBe(false);
    await s.set("artifacts", true);
    expect(c.tools.has("artifacts")).toBe(true);
    await c.close();
    const locked = await boot({ policy: { features: { artifacts: "off" } } });
    expect(locked.tools.has("artifacts")).toBe(false);
  });
});

describe("A2A agents", () => {
  it("nobody decided: published agents answer as before; off: no Agent Card is served; on: served again, the agent is still saved", async () => {
    const c = await boot();
    const s = await ui(c);
    const card = async () => (await fetch(`http://127.0.0.1:${c.port}/a2a/spec-reader/.well-known/agent-card.json`)).status;
    await s.call("a2aPublish.saveAgent", { agent: { id: "spec-reader", agentId: "native", name: "Spec Reader", description: "Reads specs.", accountId: "mock", model: "mock-echo", mode: "read-only", enabled: true } });
    await s.call("a2aPublish.setEnabled", { enabled: true });
    expect(await card()).toBe(200);
    await s.set("a2a", false);
    expect(await card()).toBe(404);
    await s.set("a2a", true);
    expect(await card()).toBe(200);
  });
});

describe("external agents", () => {
  it("off: an external agent does not run and says why; the built-in one does; on: as before", async () => {
    const agents = new AgentRegistry();
    agents.add({ descriptor: { id: "codex", name: "Codex", kind: "acp", caps: {}, status: "ready" } } as unknown as AgentRuntime);
    const c = await boot({ agents });
    const s = await ui(c);
    await s.set("externalAgents", false);
    expect(agents.blocked("codex")).toBe(FEATURE_OFF_MESSAGE);
    expect(agents.descriptor("codex")).toMatchObject({ status: "unavailable", detail: FEATURE_OFF_MESSAGE });
    expect(agents.blocked("native")).toBeUndefined();
    await s.set("externalAgents", true);
    expect(agents.descriptor("codex")).toMatchObject({ status: "ready" });
  });
});

describe("Teams posts", () => {
  it("off: nothing is posted by itself; on: posted again", async () => {
    const posts = vi.fn(async () => new Response("1", { status: 202 }));
    const c = await boot({ teamsFetch: posts as unknown as typeof fetch });
    const s = await ui(c);
    const project = (await s.call<{ id: string }[]>("project.list"))[0]!;
    await s.call("notify.teams.set", { projectId: project.id, url: "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?api-version=2016-06-01&sig=TestSig_0123456789" });
    await s.call("notify.teams.options", { projectId: project.id, approvalCards: true });
    const chat = c.store.createConversation("Chat", project.id);
    const waiting = (requestId: string) =>
      c.bus.publish({ conversationId: chat.id, type: "permission.requested", from: { kind: "system", id: "t", label: "T" }, payload: { requestId, name: "x", server: "y", risk: "write" } });
    await s.set("teamsPosts", false);
    waiting("r1");
    await new Promise((r) => setTimeout(r, 30));
    expect(posts).not.toHaveBeenCalled();
    await s.set("teamsPosts", true);
    waiting("r2");
    await vi.waitFor(() => expect(posts).toHaveBeenCalledTimes(1));
  });
});

describe("batch", () => {
  it("off: Start is refused with the Features text and the reports are still listed", async () => {
    const s = await ui(await boot());
    await s.set("batch", false);
    expect((await s.raw("batch.start", { id: "x" })).error).toEqual(OFF);
    expect((await s.raw("batch.list")).result).toEqual([]);
  });
});

describe("knowledge packs", () => {
  it("off: the daily update check does not run; on: it does again, and the packs are listed", async () => {
    vi.useFakeTimers();
    let off = false;
    const svc = new PackService({
      dataDir: null, builtin: null, team: { folder: () => "", role: () => "follow", enabled: () => false, me: { user: "u", machine: "m" } },
      policy: () => ({}), projectRoot: () => null, switchedOff: () => off,
    });
    const check = vi.spyOn(svc, "autoUpdate");
    svc.start(1000);
    off = true;
    svc.applySwitch();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).not.toHaveBeenCalled();
    off = false;
    svc.applySwitch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(check).toHaveBeenCalled();
    svc.stop();
  });

  it("in the Core: the list answers while off and after on", async () => {
    const s = await ui(await boot());
    const before = (await s.call<PacksState>("packs.list")).packs.map((p) => p.id);
    await s.set("knowledgePacks", false);
    expect((await s.raw("packs.updates.check")).error).toEqual(OFF);
    await s.set("knowledgePacks", true);
    expect((await s.call<PacksState>("packs.list")).packs.map((p) => p.id)).toEqual(before);
  });
});

describe("local model", () => {
  it("off: the built-in model is stopped and not warmed, no pack downloads; on: allowed again", async () => {
    let off = true;
    const stop = vi.fn(async () => {});
    const post = vi.fn(async () => ({ loaded: true }));
    const svc = new LocalModelService({
      dir: null, packs: new PackManager({ dir: tmp() }), builtin: { stop, post, running: () => ({ baseUrl: "x" }) } as never,
      account: () => ({ id: "builtin", kind: "openai-compatible", label: "Built-in", credential: "local", where: "this-pc" }) as never,
      policy: () => ({}), switchedOff: () => off,
    });
    await svc.applySwitch();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(await svc.warm("builtin", "m")).toMatchObject({ loaded: false });
    await svc.keepLoaded("builtin", "m", true);
    expect(post).not.toHaveBeenCalled();
    await expect(svc.installPack("starter")).rejects.toMatchObject({ message: FEATURE_OFF_MESSAGE });
    off = false;
    expect(await svc.warm("builtin", "m")).toMatchObject({ loaded: true });
  });
});
