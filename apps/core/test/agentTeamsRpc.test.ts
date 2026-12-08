/**
 * agentTeams.* over the socket (roadmap/n-agent-teams-plan.md N01b): the desktop may do everything;
 * the CLI token and a paired device are refused save, remove, templates and fromTemplate; a device's
 * list is trimmed; the IT policy `agentTeams: "off"` refuses save and fromTemplate with `forbidden`.
 */
import { request } from "node:http";
import { AGENT_TEAM_TEMPLATES, type AgentPreset, type AgentTeamInfo, type ItPolicy, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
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

async function boot(policy?: ItPolicy) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, ...(policy ? { policy } : {}) });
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

const BRIEF = "Writes the plan and checks every answer.";
const input = (over: Record<string, unknown> = {}) => ({
  name: "Plan team",
  leadAgentId: "native",
  members: [
    { agentId: "native", role: "Lead", brief: BRIEF, tools: { mode: "only", servers: ["files"], tools: [], readOnly: true }, knowledge: { mode: "only", kbIds: ["kb1"] } },
    { agentId: "preset-team-bim-clash", role: "Clash", brief: "Reads clashes." },
  ],
  ...over,
});

const withTemplate = (ui: ReturnType<typeof connect>) => ui.call<{ team: AgentTeamInfo; presets: AgentPreset[] }>("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model: "mock-echo" });

describe("agentTeams.* over the socket", () => {
  it("the desktop lists, saves, edits, makes a team from the template (twice), and removes", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    expect(await ui.call("agentTeams.list")).toEqual([]);
    expect(await ui.call("agentTeams.templates")).toEqual(JSON.parse(JSON.stringify(AGENT_TEAM_TEMPLATES)));

    await expect(ui.call("agentTeams.save", { team: input() })).rejects.toMatchObject({ code: "not_found", message: "Unknown agent: preset-team-bim-clash" });
    const made = await withTemplate(ui);
    expect(made.presets).toHaveLength(5);
    expect(made.team).toMatchObject({ id: "team-bim-coordination", origin: "template", usable: true });
    const agents = await ui.call<{ id: string }[]>("agents.list");
    for (const p of made.presets) expect(agents.map((a) => a.id)).toContain(p.id);
    const again = await withTemplate(ui);
    expect(again.team.id).toBe("team-bim-coordination-2");
    expect((await ui.call<{ id: string }[]>("agents.list")).filter((a) => a.id.startsWith("preset-team-bim-"))).toHaveLength(5);

    const saved = await ui.call<AgentTeamInfo>("agentTeams.save", { team: input() });
    expect(saved).toMatchObject({ id: "team-plan-team", revision: 1, usable: true });
    expect(saved.members.map((m) => [m.name, m.isLead, m.ready])).toEqual([["Assistant", true, true], ["Clash", false, true]]);
    const edited = await ui.call<AgentTeamInfo>("agentTeams.save", { team: input({ id: saved.id, name: "Plan team 2" }) });
    expect(edited).toMatchObject({ id: saved.id, name: "Plan team 2", revision: 2 });
    await expect(ui.call("agentTeams.save", { team: input({ id: "team-ghost" }) })).rejects.toMatchObject({ code: "not_found", message: "Team not found" });
    await expect(ui.call("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model: "nope" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/not in the model list/) });
    await expect(ui.call("agentTeams.fromTemplate", { templateId: "zzz", accountId: "mock", model: "mock-echo" })).rejects.toMatchObject({ code: "not_found", message: "Unknown template" });

    const list = await ui.call<AgentTeamInfo[]>("agentTeams.list");
    expect(list.map((t) => t.name)).toEqual(["BIM coordination", "BIM coordination", "Plan team 2"]);
    expect(await ui.call("agentTeams.remove", { id: saved.id })).toEqual({ ok: true, chats: 0 });
    expect(await ui.call("agentTeams.remove", { id: saved.id })).toEqual({ ok: false, chats: 0 });
    ui.ws.close();
  });

  it("the CLI token is refused every method; a device is refused save, remove, templates and fromTemplate; the device's list has no brief, tools or knowledge", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await withTemplate(ui);
    const saved = await ui.call<AgentTeamInfo>("agentTeams.save", { team: input() });
    expect(saved.members[0]).toMatchObject({ brief: BRIEF, tools: { mode: "only" }, knowledge: { mode: "only" } });

    const calls: [string, unknown][] = [
      ["agentTeams.save", { team: input() }],
      ["agentTeams.remove", { id: saved.id }],
      ["agentTeams.templates", {}],
      ["agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model: "mock-echo" }],
    ];
    const dev = await pairedDevice(c, ui);
    for (const [m, p] of calls) await expect(dev.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const [m, p] of [...calls, ["agentTeams.list", {}] as [string, unknown]]) await expect(cli.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    expect(await ui.call<unknown[]>("agentTeams.list")).toHaveLength(2);

    const trimmed = await dev.call<AgentTeamInfo[]>("agentTeams.list");
    expect(trimmed.map((t) => t.id).sort()).toEqual(["team-bim-coordination", "team-plan-team"]);
    for (const t of trimmed) {
      for (const m of t.members) {
        expect(Object.keys(m), m.agentId).not.toContain("brief");
        expect(Object.keys(m), m.agentId).not.toContain("tools");
        expect(Object.keys(m), m.agentId).not.toContain("knowledge");
        expect(m).toMatchObject({ name: expect.any(String), role: expect.any(String), ready: true });
      }
    }
    expect(trimmed.find((t) => t.id === saved.id)).toMatchObject({ name: "Plan team", usable: true, revision: 1 });
    for (const s of [ui, dev, cli]) s.ws.close();
  });

  it("with the IT policy agentTeams off, save and fromTemplate answer forbidden; list, templates and remove still work", async () => {
    const c = await boot({ agentTeams: "off" });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await expect(ui.call("agentTeams.save", { team: input() })).rejects.toMatchObject({ code: "forbidden", message: "Turned off by your organization's policy." });
    await expect(withTemplate(ui)).rejects.toMatchObject({ code: "forbidden", message: "Turned off by your organization's policy." });
    expect(await ui.call("agentTeams.list")).toEqual([]);
    expect(await ui.call<unknown[]>("agentTeams.templates")).toHaveLength(1);
    expect(await ui.call("agentTeams.remove", { id: "team-x" })).toEqual({ ok: false, chats: 0 });
    expect((await ui.call<{ id: string }[]>("agents.list")).filter((a) => a.id.startsWith("preset-"))).toEqual([]);
    ui.ws.close();
  });
});
