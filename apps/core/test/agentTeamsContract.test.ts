/**
 * Agent teams, the contract (roadmap/n-agent-teams-plan.md N01a): who may call the new
 * agentTeams.*, teamChat.* and planner.* methods. All of them are built now (agentTeams.* N01b,
 * teamChat.* N02c, planner.* N03a: see planner.test.ts); none answers "Not built yet" any more.
 * Existing methods keep working without the new fields.
 */
import { request } from "node:http";
import { AgentTeamsRequestSchemas, DEVICE_NEVER_METHODS, PlannerRequestSchemas, deviceMayCall, type Method, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const NEW = [...Object.keys(AgentTeamsRequestSchemas), ...Object.keys(PlannerRequestSchemas)] as Method[];
const PLANNER = NEW.filter((m) => m.startsWith("planner."));
const UI_ONLY: Method[] = ["agentTeams.save", "agentTeams.remove", "agentTeams.templates", "agentTeams.fromTemplate", "teamChat.detach"];

/** Valid params for each new method, so a refusal is never about the params. */
const team = { name: "BIM", leadAgentId: "native", members: [{ agentId: "native", role: "Coordinator" }, { agentId: "other", role: "Clash" }] };
const PARAMS: Record<string, unknown> = {
  "agentTeams.list": {},
  "agentTeams.save": { team },
  "agentTeams.remove": { id: "team-bim" },
  "agentTeams.templates": {},
  "agentTeams.fromTemplate": { templateId: "bim-coordination", accountId: "mock", model: "any" },
  "teamChat.attach": { conversationId: "c1", teamId: "team-bim" },
  "teamChat.detach": { conversationId: "c1" },
  "teamChat.setLead": { conversationId: "c1", agentId: "other" },
  "teamChat.status": {},
  "planner.start": {},
  "planner.get": { sessionId: "pls_1" },
  "planner.list": {},
  "planner.accept": { sessionId: "pls_1", revision: 1, team: { kind: "existing", teamId: "team-bim" } },
  "planner.control": { sessionId: "pls_1", action: "pause" },
};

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
  const call = <T = unknown>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: T }).result);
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

async function pairedDevice(c: Core, ui: ReturnType<typeof connect>) {
  const { code } = await ui.call<{ code: string }>("devices.pairStart");
  const { token } = JSON.parse((await post(c.port, "/api/pair", { code, name: "Phone" })).body) as { token: string };
  const { ticket } = JSON.parse((await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` })).body) as { ticket: string };
  const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
  await dev.open;
  return dev;
}

describe("agent teams: scopes (NP.1.1)", () => {
  it("team definitions, templates and detach are the desktop's only; the CLI token gets nothing new", () => {
    for (const m of UI_ONLY) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    for (const m of NEW) {
      expect(CLI_METHODS.has(m), m).toBe(false);
      if (!UI_ONLY.includes(m)) {
        expect(USER_ONLY_METHODS.has(m), m).toBe(false);
        expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(true);
      }
    }
    expect(NEW.sort()).toEqual(Object.keys(PARAMS).sort());
  });
});

describe("agent teams: every method is built (N03a built planner.*)", () => {
  it("the desktop and a device reach the planner methods (unknown ids are not_found, never \"Not built yet\"); the CLI is refused all", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const answer = (m: string) => (m === "planner.list" || m === "planner.start" ? "ok" : "not_found");
    for (const m of PLANNER) {
      if (answer(m) === "ok") await expect(ui.call(m, PARAMS[m]), m).resolves.toBeDefined();
      else await expect(ui.call(m, PARAMS[m]), m).rejects.toMatchObject({ code: "not_found" });
    }
    // Bad params are still refused by the schema first.
    await expect(ui.call("agentTeams.save", { team: { ...team, leadAgentId: "nobody" } })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/The lead must be one of the members/) });

    const dev = await pairedDevice(c, ui);
    for (const m of PLANNER) {
      if (answer(m) === "ok") await expect(dev.call(m, PARAMS[m]), m).resolves.toBeDefined();
      else await expect(dev.call(m, PARAMS[m]), m).rejects.toMatchObject({ code: "not_found" });
    }
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const m of NEW) await expect(cli.call(m, PARAMS[m]), m).rejects.toMatchObject({ code: "forbidden" });
    for (const s of [ui, dev, cli]) s.ws.close();
  });

  it("a chat with an unknown team is refused and makes no chat; the same calls without the new fields work as before (N02c)", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await expect(ui.call("conversation.create", { teamId: "team-bim" })).rejects.toMatchObject({ code: "not_found", message: "Team not found" });
    const conv = await ui.call<{ id: string; team?: unknown }>("conversation.create", {});
    expect(conv.team).toBeUndefined();
    // A memberId in a chat that has no team is ignored by the Runner (an ordinary chat).
    expect((await ui.call<{ id: string }[]>("conversation.list")).map((x) => x.id)).toEqual([conv.id]);
    ui.ws.close();
  });
});
