/**
 * audit.list and audit.export (BIM-focus plan T10): rows of every chat and of paired devices for a
 * time range, a CSV file in the exports folder, UI token only.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { buildAuditLog, DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, type AuditListRow, type BusEvent, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS } from "../src/api/server.js";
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

const exportsDir = () => mkdtempSync(join(tmpdir(), "t3-audit-exp-"));

async function boot(dir = exportsDir()) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, exportsDir: dir, policy: { maxMode: "ask" } }); // Ask (an IT policy cap): the mock run's write asks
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
  const until = (cond: () => boolean) =>
    new Promise<void>((resolve) => {
      const check = () => (cond() ? resolve() : void waiters.push(check));
      check();
    });
  const events = () => inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, until, events, open };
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

/** A project with its own folder and a chat where the mock writes a note and the user allows it. */
async function runWithApprovedWrite(ui: ReturnType<typeof connect>, name: string) {
  const project = (await ui.call("project.create", { name, rootFolder: mkdtempSync(join(tmpdir(), "t3-audit-")) })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id, title: `${name} chat` })) as { id: string };
  await ui.call("events.subscribe", { conversationId: conv.id });
  const before = ui.events().filter((e) => e.type === "run.finished").length;
  await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "test-model", text: "please write a note" });
  await ui.until(() => ui.events().some((e) => e.type === "permission.requested" && e.conversationId === conv.id));
  const req = ui.events().find((e) => e.type === "permission.requested" && e.conversationId === conv.id)!.payload as { requestId: string };
  await ui.call("permission.respond", { requestId: req.requestId, decision: "allow_once" });
  await ui.until(() => ui.events().filter((e) => e.type === "run.finished").length > before);
  return { project: project.id, conv: conv.id };
}

const SINCE = "2020-01-01T00:00:00.000Z";
const list = (ui: ReturnType<typeof connect>, p: Record<string, unknown> = {}) => ui.call("audit.list", { since: SINCE, ...p }) as Promise<{ rows: AuditListRow[]; truncated: boolean }>;

describe("audit.list and audit.export", () => {
  it("lists the tool call and the approval of a mock run, with chat title and project name", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const { conv } = await runWithApprovedWrite(ui, "Tower A");
    const { rows, truncated } = await list(ui);
    expect(truncated).toBe(false);
    const call = rows.find((r) => r.action === "tool_call" && r.conversationId === conv);
    expect(call).toMatchObject({ tool: "write", risk: "write", result: "ok", chatTitle: "Tower A chat", projectName: "Tower A", who: { kind: "agent" } });
    expect(rows.find((r) => r.action === "approval_allowed" && r.conversationId === conv)).toMatchObject({ tool: "write", who: { kind: "user" }, result: "ok" });
    ui.ws.close();
  });

  it("filters by project, by range and by limit", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const a = await runWithApprovedWrite(ui, "Alpha");
    const b = await runWithApprovedWrite(ui, "Beta");
    const all = (await list(ui)).rows;
    expect(new Set(all.map((r) => r.conversationId))).toEqual(new Set([a.conv, b.conv]));
    const onlyA = (await list(ui, { projectId: a.project })).rows;
    expect(onlyA.length).toBeGreaterThan(0);
    expect(onlyA.every((r) => r.conversationId === a.conv && r.projectName === "Alpha")).toBe(true);
    expect((await list(ui, { projectId: "nope" })).rows).toEqual([]);
    expect((await list(ui, { since: "2999-01-01T00:00:00Z", until: "2999-02-01T00:00:00Z" })).rows).toEqual([]);
    expect((await list(ui, { until: "2020-06-01T00:00:00Z" })).rows).toEqual([]);
    const one = await list(ui, { limit: 1 });
    expect(one.rows).toHaveLength(1);
    expect(one.truncated).toBe(true);
    await expect(ui.call("audit.list", { since: SINCE, limit: 5001 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("audit.list", { since: "not a date" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(ui.call("audit.list", { since: "2026-12-02T00:00:00Z", until: "2026-12-01T00:00:00Z" })).rejects.toMatchObject({ code: "bad_request" });
    ui.ws.close();
  });

  it("export writes audit-<from>-<to>.csv with a UTF-8 BOM in the exports folder", async () => {
    const dir = exportsDir();
    const c = await boot(dir);
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    await runWithApprovedWrite(ui, "Tower A");
    const r = (await ui.call("audit.export", { since: "2026-01-02T08:00:00Z", until: "2999-03-04T00:00:00Z" })) as { file: string; rows: number };
    expect(dirname(r.file)).toBe(dir);
    expect(basename(r.file)).toBe("audit-2026-01-02-2999-03-04.csv");
    expect(r.rows).toBeGreaterThanOrEqual(2);
    const bytes = readFileSync(r.file);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString("utf8");
    expect(text.split("\r\n")[0]).toBe("﻿Time,Chat,Run,Who kind,Who,Action,Tool,Risk,Target,Result,Detail,Role");
    expect(text).toContain("tool_call");
    expect(text).toContain("approval_allowed");
    ui.ws.close();
  });

  it("an answer at the PC names the Windows user; an event stored before `via` keeps its plain label (T25)", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const { conv } = await runWithApprovedWrite(ui, "Tower B");
    const resolved = c.store.events(conv).find((e) => e.type === "permission.resolved")!;
    expect(resolved.meta?.via).not.toHaveProperty("device");
    const { rows } = await list(ui);
    const row = rows.find((r) => r.action === "approval_allowed" && r.conversationId === conv)!;
    expect(row.who.label).toBe(resolved.meta?.via?.osUser ?? "You");
    // buildAuditLog on the same event without `via`: the plain label.
    const old = buildAuditLog([{ ...resolved, meta: undefined }]);
    expect(old[0]!.who).toMatchObject({ kind: "user", label: "You" });
    ui.ws.close();
  });

  it("adds the trail of paired devices as device rows", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const { code } = (await ui.call("devices.pairStart")) as { code: string };
    const paired = await post(c.port, "/api/pair", { code, name: "Site phone" });
    expect(paired.status).toBe(200);
    const { rows } = await list(ui);
    expect(rows.find((r) => r.who.kind === "device")).toMatchObject({ action: "device_action", who: { kind: "device", label: "Site phone" }, detail: "device.paired", result: "ok" });
    // A project filter leaves the device rows out.
    const p = (await ui.call("project.create", { name: "P" })) as { id: string };
    expect((await list(ui, { projectId: p.id })).rows).toEqual([]);
    ui.ws.close();
  });

  it("is for the UI token only: a device and the CLI are refused", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const { code } = (await ui.call("devices.pairStart")) as { code: string };
    const paired = await post(c.port, "/api/pair", { code, name: "Phone" });
    const { token } = JSON.parse(paired.body) as { token: string };
    const t = await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` });
    const { ticket } = JSON.parse(t.body) as { ticket: string };
    const phone = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await phone.open;
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const m of ["audit.list", "audit.export"] as const) {
      await expect(phone.call(m, { since: SINCE }), `device ${m}`).rejects.toMatchObject({ code: "forbidden" });
      await expect(cli.call(m, { since: SINCE }), `cli ${m}`).rejects.toMatchObject({ code: "forbidden" });
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(CLI_METHODS.has(m)).toBe(false);
      for (const scope of Object.values(DEVICE_SCOPE_METHODS)) expect(scope).not.toContain(m);
    }
    ui.ws.close();
    phone.ws.close();
    cli.ws.close();
  });
});
