/**
 * "A paired phone may run everything" (docs/architecture.md 9.7, the owner's decision of
 * 2026-11-27): with a device token, apply a Revit change set (fake add-in), accept and reject
 * memory proposals, run a pipeline, a parallel run and a handoff, and start, follow and apply
 * batches. The per-call checks on top of the scopes are tested here too.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { batchCopyFolder, type BatchRun, type BusEvent, type ChangeSet, type Device, type Memory, type MemoryProposedPayload, type PermissionRequestedPayload, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { RevitServer } from "../src/tools/revit.js";
import { fakeRevitApp, until as untilTrue, type FakeElement } from "./fakeRevit.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

let core: Core | undefined;
let bridge: HostBridge | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
  bridge?.stop();
  bridge = undefined;
});

const walls = (): Record<number, FakeElement> => ({
  1001: { category: "Walls", name: "Basic Wall: Ext 300", params: { Comments: { value: null }, Mark: { value: "W1" } } },
  1002: { category: "Walls", name: "Basic Wall: Ext 300", params: { Comments: { value: "old" }, Mark: { value: "W2" } } },
});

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
  bridge = new HostBridge(join(dir, "b.sock"), { timeoutMs: 3000 });
  await bridge.start();
  const app = await fakeRevitApp(bridge.path, {
    docs: [{ title: "Riverside-ARC", path: "D:\\Projects\\Riverside-ARC.rvt", active: true, elements: walls() }],
    files: { [join(models, "A.rvt")]: { format: "2025", elements: walls() }, [join(models, "B.rvt")]: { format: "2025", elements: walls() } },
  });
  await untilTrue(() => bridge!.sessions().length === 1);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  providers.add({ id: "lan", kind: "openai-compatible", label: "Office GPU", credential: "none", where: "lan", baseUrl: "http://10.0.0.9:8000/v1?key=secret", custom: true, keyRef: "OFFICE_KEY" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new RevitServer(bridge));
  const agents = new AgentRegistry().add(new AcpAgent({ id: "fake", name: "Fake Agent", command: process.execPath, args: [fake], env: { FAKE_NAME: "fake" }, enabled: true }, { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, agents, bridge, hubTools: true, hubRelay: null });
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
  it("applies a Revit change set staged in a chat, after leaving one row out; selects in Revit", async () => {
    const { core: c, ui, phone, app, project, conv } = await boot();
    // An agent stages two changes through the CLI token; the user allows the write at the PC.
    await ui.call("approvals.subscribe");
    ui.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") void ui.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision: "allow_once" });
    });
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    const staged = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "revit.set_parameters", args: { ids: [1001, 1002], parameter: "Comments", value: "Checked" }, projectId: project.id, conversationId: conv.id, client: "claude-code" });
    expect(staged.isError, staged.text).toBe(false);

    const [cs] = await phone.call<ChangeSet[]>("changeset.list", { conversationId: conv.id });
    expect(cs).toMatchObject({ target: "revit", state: "open" });
    const second = cs!.items[1]!;
    await phone.call("changeset.exclude", { changeSetId: cs!.id, itemId: second.id, excluded: true });
    expect((await phone.call<{ selected: number }>("changeset.select", { changeSetId: cs!.id })).selected).toBeGreaterThan(0);
    const applied = await phone.call<ChangeSet>("changeset.apply", { changeSetId: cs!.id });
    expect(applied.state).toBe("applied");
    expect(applied.items.map((i) => i.status)).toEqual(["applied", "discarded"]);
    expect(app.seen.some((s) => s.method === "changes.apply")).toBe(true);
    expect(await auditMethods(ui)).toEqual(expect.arrayContaining(["changeset.exclude", "changeset.select", "changeset.apply"]));
    // The CLI token still applies nothing.
    await expect(cli.call("changeset.apply", { changeSetId: cs!.id })).rejects.toMatchObject({ code: "forbidden" });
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

  it("starts a batch from a recent one, follows it, and applies a write batch to the default copy folder", async () => {
    const { core: c, ui, phone, models } = await boot();
    const files = [join(models, "A.rvt"), join(models, "B.rvt")];
    // A batch the user made at the PC is the "recent configuration".
    const first = await ui.call<BatchRun>("batch.start", { folder: models, files, task: { kind: "check", checks: ["counts"] } });
    const done = await waitBatch(ui, first.id, (b) => b.state === "done");
    expect(done.files.every((f) => f.status === "done")).toBe(true);

    // The phone sees the list and runs it again over the same files.
    await phone.call("batch.subscribe");
    expect((await phone.call<BatchRun[]>("batch.list")).map((b) => b.id)).toContain(first.id);
    const again = await phone.call<BatchRun>("batch.start", { title: done.title, folder: models, files, task: done.task, options: done.options });
    expect(again.state).toBe("running");
    const pushed = await until(() => phone.inbox.find((m) => "type" in m && m.type === "batch" && m.batch.id === again.id && m.batch.state === "done"));
    expect(pushed).toBeTruthy();
    expect((await phone.call<BatchRun>("batch.get", { id: again.id })).files.map((f) => f.status)).toEqual(["done", "done"]);

    // A new file or folder is picked at the PC only.
    writeFileSync(join(models, "C.rvt"), "");
    await expect(phone.call("batch.start", { files: [join(models, "C.rvt")], task: { kind: "check", checks: ["counts"] } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("batch.start", { folder: tmpdir(), files, task: { kind: "check", checks: ["counts"] } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(phone.call("batch.scan", { folder: models })).rejects.toMatchObject({ code: "forbidden" });

    // A write batch in review: leave one file out, then apply to the default copy folder.
    const w = await ui.call<BatchRun>("batch.start", { folder: models, files, task: { kind: "write", rules: [{ kind: "setParameter", category: "Walls", parameter: "Comments", value: "Batch" }] } });
    const review = await waitBatch(ui, w.id, (b) => b.state === "review");
    expect(review.files.every((f) => (f.rows?.length ?? 0) > 0)).toBe(true);
    await phone.call("batch.exclude", { id: w.id, path: files[1], excluded: true });
    await expect(phone.call("batch.apply", { id: w.id, save: { mode: "copy", folder: tmpdir() } })).rejects.toMatchObject({ code: "forbidden" });
    await phone.call("batch.apply", { id: w.id, save: { mode: "copy", folder: batchCopyFolder(review) } });
    const appliedRun = await waitBatch(ui, w.id, (b) => b.state === "applied");
    expect(appliedRun.files.map((f) => f.status)).toEqual(["applied", "skipped"]);
    expect(await auditMethods(ui)).toEqual(expect.arrayContaining(["batch.start", "batch.exclude", "batch.apply"]));

    // The CLI token still starts and applies nothing.
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    for (const m of ["batch.start", "batch.apply", "batch.list"]) await expect(cli.call(m, { id: w.id, save: { mode: "inPlace" } }), m).rejects.toMatchObject({ code: "forbidden" });
  }, 60_000);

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
});

async function waitBatch(ui: ReturnType<typeof connect>, id: string, ok: (b: BatchRun) => boolean): Promise<BatchRun> {
  for (let i = 0; i < 1000; i++) {
    const b = await ui.call<BatchRun>("batch.get", { id });
    if (ok(b)) return b;
    await sleep(20);
  }
  throw new Error(`batch ${id} did not reach the state`);
}
