/**
 * "A paired phone may run everything" (docs/architecture.md 9.7, the owner's decision of
 * 2026-11-27): a Revit write tool of an agent runs in the (fake, external) add-in after the user
 * allows it; with a device token, accept and reject memory proposals, run a pipeline, a parallel
 * run and a handoff; batches are refused (the external add-in has no batch methods). The per-call
 * checks on top of the scopes are tested here too.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type BatchRun, type BusEvent, type Device, type Memory, type MemoryProposedPayload, type PermissionRequestedPayload, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

let core: Core | undefined;
let addin: FakeAddin | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
  await addin?.close();
  addin = undefined;
});

const REVIT_TOOLS = [
  { name: "query_elements", description: "Find elements", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "set_parameter", description: "Set parameter values", inputSchema: { type: "object", properties: { element_ids: { type: "array" }, values: { type: "object" } } }, annotations: { readOnlyHint: false } },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | false, ms = 20_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}

function connect(port: number, query: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
        return (m as { result: T }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

function http(o: { port: number; path: string; method?: string; headers?: Record<string, string>; body?: unknown }) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = request({ host: "127.0.0.1", port: o.port, path: o.path, method: o.method ?? "GET", headers: { ...(data ? { "content-type": "application/json" } : {}), ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (x) => (body += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "t3-devrun-"));
  const models = join(dir, "models");
  mkdirSync(models);
  for (const n of ["A.rvt", "B.rvt"]) writeFileSync(join(models, n), "");
  const ports = await freePorts(1);
  const app = await fakeAddin(ports.min, { tools: REVIT_TOOLS, activeDocument: "Riverside-ARC", onCall: (name, args) => ({ tool: name, changed: (args.element_ids as unknown[] | undefined)?.length ?? 0 }) });
  addin = app;
  const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
  await revit.refresh();
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  providers.add({ id: "lan", kind: "openai-compatible", label: "Office GPU", credential: "none", where: "lan", baseUrl: "http://10.0.0.9:8000/v1?key=secret", custom: true, keyRef: "OFFICE_KEY" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(revit);
  const agents = new AgentRegistry().add(new AcpAgent({ id: "fake", name: "Fake Agent", command: process.execPath, args: [fake], env: { FAKE_NAME: "fake" }, enabled: true }, { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, agents, hubTools: true, hubRelay: null });
  const ui = connect(core.port, "token=ui-token");
  await ui.open;
  const root = join(dir, "project");
  mkdirSync(root);
  writeFileSync(join(root, "notes.txt"), "Corridor clear height 2.6 m\n");
  const project = await ui.call<{ id: string }>("project.create", { name: "Riverside", rootFolder: root });
  const conv = await ui.call<{ id: string }>("conversation.create", { projectId: project.id });
  // The phone, paired with the default scopes (read + approve + send).
  const { code } = await ui.call<{ code: string }>("devices.pairStart");
  const paired = JSON.parse((await http({ port: core.port, path: "/api/pair", method: "POST", body: { code, name: "Phone" } })).body) as { token: string; device: Device };
  const ticket = JSON.parse((await http({ port: core.port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${paired.token}` } })).body) as { ticket: string };
  const phone = connect(core.port, `ticket=${ticket.ticket}`);
  await phone.open;
  return { core, ui, phone, app, project, conv, models, root, device: paired.device };
}

const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const auditMethods = async (ui: ReturnType<typeof connect>) => (await ui.call<{ detail?: { method?: string } }[]>("devices.audit")).flatMap((a) => (a.detail?.method ? [a.detail.method] : []));

describe("a phone runs everything (9.7)", () => {
  it("an agent's Revit write runs in the add-in only after the user allows it at the PC; a phone cannot call tools", async () => {
    const { core: c, ui, phone, app, project, conv } = await boot();
    await ui.call("approvals.subscribe");
    const asked: string[] = [];
    ui.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
        const p = m.event.payload as PermissionRequestedPayload;
        asked.push(p.toolId);
        void ui.call("permission.respond", { requestId: p.requestId, decision: "allow_once" });
      }
    });
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    const read = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "revit__query_elements", args: { categories: ["Walls"] }, projectId: project.id, client: "claude-code" });
    expect(read.isError, read.text).toBe(false);
    expect(asked).toEqual([]);
    const wrote = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "revit__set_parameter", args: { element_ids: [1001, 1002], values: { Comments: "Checked" } }, projectId: project.id, client: "claude-code" });
    expect(wrote.isError, wrote.text).toBe(false);
    expect(JSON.parse(wrote.text)).toEqual({ tool: "set_parameter", changed: 2 });
    expect(asked).toEqual(["revit__set_parameter"]);
    expect(app.calls.filter((x) => x.method === "tools/call").map((x) => x.params!.name)).toEqual(["query_elements", "set_parameter"]);
    // The CLI token keeps to its project's Agent CLI chat: naming another chat is refused (that chat's mode is not the CLI's).
    await expect(cli.call("tools.call", { toolId: "revit__query_elements", args: {}, projectId: project.id, conversationId: conv.id })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("tools.call", { toolId: "revit__set_parameter", args: {} })).rejects.toMatchObject({ code: "forbidden" });
  }, 30_000);

  it("accepts (with an edit) and rejects memory proposals; active memories stay desktop-only", async () => {
    const { core: c, ui, phone, project, conv } = await boot();
    for (const fact of ["Doors are 900 mm", "Corridors are 1800 mm"]) {
      const r = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: `remember that ${fact}` });
      await until(() => ended(c, r.runId));
    }
    // A phone connecting after the proposals still sees them.
    const sub = await phone.call<{ proposals: BusEvent<MemoryProposedPayload>[] }>("approvals.subscribe");
    expect(sub.proposals.map((e) => e.payload.memory.body)).toEqual(["Doors are 900 mm", "Corridors are 1800 mm"]);
    const [a, b] = sub.proposals.map((e) => e.payload.memory);
    const accepted = await phone.call<Memory>("memory.update", { id: a!.id, status: "active", body: "Doors are 900 mm wide" });
    expect(accepted).toMatchObject({ status: "active", body: "Doors are 900 mm wide", projectId: project.id });
    expect(c.store.events(conv.id).filter((e) => e.type === "memory.write")).toHaveLength(1);
    expect(await phone.call("memory.delete", { id: b!.id })).toEqual({ ok: true });
    expect(c.store.events(conv.id).filter((e) => e.type === "memory.rejected")).toHaveLength(1);
    expect((await phone.call<{ proposals: unknown[] }>("approvals.subscribe")).proposals).toEqual([]);

    // An active memory: not from a phone (edit, archive, delete), and never a new one.
    await expect(phone.call("memory.update", { id: a!.id, status: "active", body: "x" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("memory.update", { id: a!.id, status: "archived" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("memory.delete", { id: a!.id })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("memory.create", { projectId: null, body: "x" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("memory.list", {})).rejects.toMatchObject({ code: "forbidden" });
    // A proposal must be accepted as it is, or rejected: not archived, not moved to another project.
    const r = await ui.call<{ runId: string }>("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "remember that Stairs are 1200 mm" });
    await until(() => ended(c, r.runId));
    const p = (await phone.call<{ proposals: BusEvent<MemoryProposedPayload>[] }>("approvals.subscribe")).proposals[0]!.payload.memory;
    await expect(phone.call("memory.update", { id: p.id, status: "archived" })).rejects.toMatchObject({ code: "forbidden" });
    const other = await ui.call<{ id: string }>("project.create", { name: "Other" });
    await expect(phone.call("memory.update", { id: p.id, status: "active", projectId: other.id })).rejects.toMatchObject({ code: "forbidden" });
    expect((await phone.call<Memory>("memory.update", { id: p.id, status: "active", projectId: null })).projectId).toBeNull();
    expect(await auditMethods(ui)).toEqual(expect.arrayContaining(["memory.update", "memory.delete"]));
  }, 30_000);

  it("lists saved pipelines and runs one, runs agents in parallel, and hands off, with its own model pick", async () => {
    const { core: c, ui, phone, conv } = await boot();
    const saved = await ui.call<{ id: string }>("pipeline.save", { pipeline: { name: "Check", steps: [{ agentId: "native", instruction: "Read {{task}}." }, { agentId: "native", instruction: "Check {{previous}}." }] } });
    // The picker lists: agents, accounts (no server address or key reference) and live models.
    const agents = await phone.call<{ id: string; program?: string }[]>("agents.list");
    expect(agents.map((a) => a.id)).toEqual(expect.arrayContaining(["native", "fake"]));
    expect(agents.every((a) => a.program === undefined)).toBe(true);
    const accounts = await phone.call<Record<string, unknown>[]>("providers.list");
    expect(accounts.find((a) => a.id === "lan")).toMatchObject({ label: "Office GPU", where: "lan" });
    expect(JSON.stringify(accounts)).not.toMatch(/secret|OFFICE_KEY|10\.0\.0\.9/);
    expect((await phone.call<{ id: string }[]>("provider.models", { accountId: "mock" })).map((m) => m.id)).toContain("mock-echo");

    expect((await phone.call<{ id: string }[]>("pipeline.list")).map((p) => p.id)).toEqual([saved.id]);
    const run = await phone.call<{ runId: string }>("pipeline.run", { conversationId: conv.id, pipelineId: saved.id, task: "corridor heights", accountId: "mock", model: "mock-echo" });
    expect(ended(c, run.runId) ?? (await until(() => ended(c, run.runId)))).toMatchObject({ type: "run.finished" });
    expect(c.store.events(conv.id).some((e) => e.type === "pipeline.finished")).toBe(true);

    const par = await phone.call<{ runId: string }>("parallel.run", { conversationId: conv.id, agentIds: ["native", "fake"], judgeId: "native", task: "wall types", accountId: "mock", model: "mock-echo" });
    await until(() => ended(c, par.runId), 40_000);
    expect(c.store.events(conv.id).some((e) => e.type === "parallel.judged")).toBe(true);

    const h = await phone.call<{ runId: string }>("chat.handoff", { conversationId: conv.id, agentId: "fake", note: "take over" });
    await until(() => ended(c, h.runId), 40_000);
    expect(c.store.events(conv.id).some((e) => e.type === "agent.handoff")).toBe(true);

    // The phone picks a model for a message.
    const s = await phone.call<{ runId: string }>("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "hello" });
    await until(() => ended(c, s.runId));
    expect(c.store.runEvents(s.runId).find((e) => e.type === "run.started")!.payload).toMatchObject({ accountId: "mock", model: "mock-echo" });

    // Editing pipelines and the Hub settings stay at the PC.
    for (const [m, p] of [["pipeline.save", { pipeline: { name: "x", steps: [{ agentId: "native", instruction: "x" }] } }], ["pipeline.delete", { id: saved.id }], ["hub.settings", {}], ["hub.setSettings", { settings: { delegateModel: null } }]] as const) {
      await expect(phone.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await auditMethods(ui)).toEqual(expect.arrayContaining(["pipeline.run", "parallel.run", "chat.handoff"]));
  }, 90_000);

  it("names the paired device on the events it causes, and keeps the PC's Windows user and name away from it (T25)", async () => {
    const { core: c, ui, phone, conv } = await boot();
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    await phone.call("events.subscribe", { conversationId: conv.id, afterSeq: 0 });
    await phone.call("approvals.subscribe");
    const sent = await phone.call<{ runId: string }>("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "please write a note" });
    const req = await until(() => phone.inbox.flatMap((m) => ("type" in m && m.type === "approval" && m.event.type === "permission.requested" ? [m.event.payload as PermissionRequestedPayload] : []))[0]);
    expect(await phone.call("permission.respond", { requestId: req.requestId, decision: "allow_once" })).toEqual({ ok: true });
    await until(() => ended(c, sent.runId));

    // Stored on the PC: the device, the Windows user and the PC name.
    const stored = c.store.runEvents(sent.runId).filter((e) => (e.type === "message.created" && (e.payload as { role: string }).role === "user") || e.type === "permission.resolved");
    expect(stored.map((e) => e.type)).toEqual(["message.created", "permission.resolved"]);
    for (const e of stored) expect(e.meta?.via).toMatchObject({ device: { name: "Phone" } });
    expect(stored[0]!.meta!.via!.machine).toBeTruthy();

    // The audit row names the device.
    const { rows } = await ui.call<{ rows: { action: string; who: { kind: string; label?: string } }[] }>("audit.list", { since: "2020-01-01T00:00:00.000Z" });
    expect(rows.find((r) => r.action === "approval_allowed")).toMatchObject({ who: { kind: "user", label: "Phone (device)" } });

    // The phone's own stream keeps the device but never the PC's Windows user or name.
    const seen = phone.inbox.flatMap((m) => ("type" in m && (m.type === "event" || m.type === "approval") ? [m.event as BusEvent] : []));
    const viaSeen = seen.filter((e) => e.meta?.via);
    expect(viaSeen.length).toBeGreaterThan(0);
    for (const e of viaSeen) {
      expect(e.meta!.via).toEqual({ device: expect.objectContaining({ name: "Phone" }) });
    }
    const replay = await phone.call<BusEvent[]>("conversation.events", { conversationId: conv.id, afterSeq: 0 });
    expect(JSON.stringify(replay)).not.toMatch(/osUser|"machine"/);
  }, 30_000);

  it("batches are refused with a clear message (the external add-in has no batch methods); the list stays readable", async () => {
    const { core: c, ui, phone, models } = await boot();
    const files = [join(models, "A.rvt"), join(models, "B.rvt")];
    await expect(ui.call<BatchRun>("batch.start", { folder: models, files, task: { kind: "check", checks: ["counts"] } })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/not available with the T3Lab Revit MCP add-in/) });
    expect(await phone.call<BatchRun[]>("batch.list")).toEqual([]);
    await expect(phone.call("batch.scan", { folder: models })).rejects.toMatchObject({ code: "forbidden" });
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    for (const m of ["batch.start", "batch.apply", "batch.list"]) await expect(cli.call(m, { id: "x", save: { mode: "inPlace" } }), m).rejects.toMatchObject({ code: "forbidden" });
  }, 30_000);

  it("serves a cited sheet to a device with send, never to the CLI token or a device without send", async () => {
    const { core: c, ui, root, project, device } = await boot();
    writeFileSync(join(root, "A-101.pdf"), "%PDF-1.4\n%fake\n");
    const pairAgain = async () => {
      const { code } = await ui.call<{ code: string }>("devices.pairStart");
      return JSON.parse((await http({ port: c.port, path: "/api/pair", method: "POST", body: { code, name: "Second" } })).body) as { token: string; device: Device };
    };
    const second = await pairAgain();
    const path = `/drawings/file?project=${project.id}&path=A-101.pdf`;
    expect((await http({ port: c.port, path, headers: { authorization: `Bearer ${second.token}` } })).status).toBe(200);
    expect((await http({ port: c.port, path, headers: { authorization: "Bearer cli-token" } })).status).toBe(401);
    expect((await http({ port: c.port, path: `/drawings/file?project=${project.id}&path=../x.pdf`, headers: { authorization: `Bearer ${second.token}` } })).status).toBe(403);
    await ui.call("devices.update", { id: second.device.id, scopes: ["read", "approve"] });
    expect((await http({ port: c.port, path, headers: { authorization: `Bearer ${second.token}` } })).status).toBe(401);
    expect(device.scopes).toContain("send");
  }, 30_000);

  it("a phone starts a team chat, changes the lead and reads the team status with its pushes; it cannot detach or edit teams; read only may read the status (N02c)", async () => {
    const { core: c, ui, phone } = await boot();
    const team = await ui.call<{ id: string }>("agentTeams.save", { team: { name: "Duo", leadAgentId: "native", members: [{ agentId: "native", role: "Lead" }, { agentId: "fake", role: "Helper" }] } });
    // The phone lists teams (trimmed), starts a team chat and changes its lead.
    expect(await phone.call<{ id: string }[]>("agentTeams.list")).toHaveLength(1);
    const conv = await phone.call<{ id: string; team?: { leadAgentId: string } }>("conversation.create", { teamId: team.id });
    expect(conv.team).toMatchObject({ role: "lead", leadAgentId: "native" });
    const st = await phone.call<{ state: string; members: { agentId: string }[] }[]>("teamChat.status", { conversationId: conv.id });
    expect(st[0]).toMatchObject({ state: "idle" });
    const r = await phone.call<{ conversation: { team?: { leadAgentId: string } } }>("teamChat.setLead", { conversationId: conv.id, agentId: "fake", clientRequestId: "phone-req-1" });
    expect(r.conversation.team?.leadAgentId).toBe("fake");
    // The status push reached the phone's socket after teamChat.status.
    await until(() => phone.inbox.find((m) => "type" in m && m.type === "team" && m.status.conversationId === conv.id && m.status.leadAgentId === "fake"));
    // The phone cannot detach, edit or remove teams; the UI can.
    for (const [m, p] of [["teamChat.detach", { conversationId: conv.id }], ["agentTeams.remove", { id: team.id }], ["agentTeams.templates", {}]] as const) {
      await expect(phone.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    // Read only: the status yes; attach and a new team chat no.
    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const second = JSON.parse((await http({ port: c.port, path: "/api/pair", method: "POST", body: { code, name: "Reader" } })).body) as { token: string; device: Device };
    await ui.call("devices.update", { id: second.device.id, scopes: ["read"] });
    const ticket = JSON.parse((await http({ port: c.port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${second.token}` } })).body) as { ticket: string };
    const reader = connect(c.port, `ticket=${ticket.ticket}`);
    await reader.open;
    expect(await reader.call<unknown[]>("teamChat.status", {})).toHaveLength(1);
    const plain = await ui.call<{ id: string }>("conversation.create", {});
    await expect(reader.call("teamChat.attach", { conversationId: plain.id, teamId: team.id }), "attach").rejects.toMatchObject({ code: "forbidden" });
    await expect(reader.call("teamChat.setLead", { conversationId: conv.id, agentId: "native" }), "setLead").rejects.toMatchObject({ code: "forbidden" });
    await expect(reader.call("conversation.create", { teamId: team.id }), "create").rejects.toMatchObject({ code: "forbidden" });
    await ui.call("teamChat.detach", { conversationId: conv.id });
  }, 30_000);
});
