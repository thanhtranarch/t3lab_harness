import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_DEVICE_SCOPES, DEVICE_CLOSED_CODE, DEVICE_IDLE_EXPIRY_MS, DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, PAIRING_TTL_MS, RequestSchemas, deviceMayCall,
  type BusEvent, type Device, type Method, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS } from "../src/api/server.js";
import { contentSecurityPolicy } from "../src/api/web.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { DeviceStore, PAIR_LIMITS, sha256 } from "../src/remote/devices.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

/** A fake web app build: index.html, one hashed asset, a source map and the service worker. */
function fakeUi(): string {
  const dir = mkdtempSync(join(tmpdir(), "t3-ui-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>T3Lab</title>");
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log(1)");
  writeFileSync(join(dir, "assets", "index-abc123.js.map"), "{}");
  writeFileSync(join(dir, "sw.js"), "self.addEventListener('fetch', () => {})");
  writeFileSync(join(dir, ".secret"), "no");
  return dir;
}

const LAN = "127.0.0.2";

async function boot(o: { exec?: (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>; tailscale?: string } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:", uiDir: fakeUi() },
    { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, remote: { env: { T3_LAN_HOST: LAN, PATH: "", ...(o.tailscale ? { T3_TAILSCALE: o.tailscale } : {}) }, ...(o.exec ? { exec: o.exec } : {}) } },
  );
  return core;
}

/** A raw HTTP request, so Host and Origin can be set freely. */
function http(o: { host?: string; port: number; path: string; method?: string; headers?: Record<string, string>; body?: unknown }) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = request({ host: o.host ?? "127.0.0.1", port: o.port, path: o.path, method: o.method ?? "GET", headers: { ...(data ? { "content-type": "application/json" } : {}), ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

function connect(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url, { headers });
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  let closed: number | undefined;
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  ws.on("close", (code) => {
    closed = code;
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
  const until = (pred: () => boolean) =>
    new Promise<void>((resolve) => {
      const check = () => (pred() ? resolve() : waiters.push(check));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  const events = () => inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
  return { ws, inbox, call, until, open, events, closedWith: () => closed };
}

async function pairDevice(c: Core, host = "127.0.0.1", port = c.port) {
  const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await ui.open;
  const { code } = (await ui.call("devices.pairStart")) as { code: string };
  const r = await http({ host, port, path: "/api/pair", method: "POST", body: { code, name: "Test phone" } });
  expect(r.status).toBe(200);
  const { token, device } = JSON.parse(r.body) as { token: string; device: Device };
  return { ui, token, device };
}

async function deviceSocket(token: string, host = "127.0.0.1", port: number) {
  const t = await http({ host, port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${token}` } });
  expect(t.status).toBe(200);
  const { ticket } = JSON.parse(t.body) as { ticket: string };
  const s = connect(`ws://${host}:${port}/ws?ticket=${ticket}`);
  await s.open;
  return s;
}

describe("pairing (9.7)", () => {
  it("a code works once, within ten minutes; the table keeps only the token's SHA-256", () => {
    let now = Date.parse("2026-11-27T10:00:00Z");
    const db = openDatabase(":memory:");
    const store = new DeviceStore(db, { now: () => now });
    const { code } = store.startPairing();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const { token, device } = store.pair(code.toLowerCase(), "  Anna's phone ", "10.0.0.5", "lan");
    expect(device).toMatchObject({ name: "Anna's phone", scopes: [...DEFAULT_DEVICE_SCOPES], lastRoute: "lan" });
    expect(() => store.pair(code, "again", "10.0.0.5")).toThrow(/wrong or has expired/);

    // Only the hash is stored: no column of any row holds the token.
    const rows = db.prepare("SELECT * FROM device").all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_sha256).toBe(sha256(token));
    for (const v of Object.values(rows[0]!)) expect(String(v)).not.toContain(token.slice(4));
    for (const t of ["device_audit"]) for (const r of db.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]) expect(JSON.stringify(r)).not.toContain(token.slice(4));

    // Expiry: a new code stops working after ten minutes.
    const late = store.startPairing();
    now += PAIRING_TTL_MS + 1;
    expect(() => store.pair(late.code, "late", "10.0.0.6")).toThrow(/expired/);
    expect(store.authenticate(token)?.id).toBe(device.id);
  });

  it("a new code replaces the old one", () => {
    const store = new DeviceStore(openDatabase(":memory:"));
    const a = store.startPairing();
    const b = store.startPairing();
    expect(() => store.pair(a.code, "x", "1")).toThrow();
    expect(store.pair(b.code, "x", "1").device.name).toBe("x");
  });

  it("rate-limits wrong codes per address and in total; the total limit also ends the code", () => {
    const store = new DeviceStore(openDatabase(":memory:"));
    const { code } = store.startPairing();
    for (let i = 0; i < PAIR_LIMITS.perAddress; i++) expect(() => store.pair("AAAA-AAAA", "x", "10.0.0.9")).toThrow(/wrong/);
    // Even the right code is refused from that address now.
    expect(() => store.pair(code, "x", "10.0.0.9")).toThrow(/Too many/);
    // Another address still can.
    expect(store.pair(code, "x", "10.0.0.10").device).toBeTruthy();

    const s2 = new DeviceStore(openDatabase(":memory:"));
    const c2 = s2.startPairing();
    for (let i = 0; i < PAIR_LIMITS.total; i++) expect(() => s2.pair("BBBB-BBBB", "x", `10.1.0.${i}`)).toThrow();
    expect(() => s2.pair(c2.code, "x", "10.2.0.1")).toThrow(/Too many/);
  });

  it("tokens unused for 30 days expire and are written to the audit trail", () => {
    let now = Date.parse("2026-11-27T10:00:00Z");
    const store = new DeviceStore(openDatabase(":memory:"), { now: () => now });
    const cut: string[] = [];
    store.onCut = (id) => cut.push(id);
    const { token, device } = store.pair(store.startPairing().code, "p", "1");
    now += DEVICE_IDLE_EXPIRY_MS - 1000;
    expect(store.authenticate(token)).toBeTruthy(); // use resets the clock
    now += DEVICE_IDLE_EXPIRY_MS + 1000;
    expect(store.authenticate(token)).toBeUndefined();
    expect(store.list()).toEqual([]);
    expect(cut).toEqual([device.id]);
    expect(store.auditTrail().map((a) => a.action)).toEqual(["device.expired", "device.paired"]);
  });

  it("tickets are single use and short-lived", () => {
    let now = 0;
    const store = new DeviceStore(openDatabase(":memory:"), { now: () => now });
    const { device } = store.pair(store.startPairing().code, "p", "1");
    const t = store.issueTicket(device.id);
    expect(store.redeemTicket(t)?.id).toBe(device.id);
    expect(store.redeemTicket(t)).toBeUndefined();
    const t2 = store.issueTicket(device.id);
    now += 60_000;
    expect(store.redeemTicket(t2)).toBeUndefined();
  });
});

describe("device scopes (allow-list per method)", () => {
  const all = Object.keys(RequestSchemas) as Method[];
  /** What "a paired phone may run everything" (2026-11-27) added, per scope. */
  const NEW_SEND: Method[] = [
    "agents.list", "providers.list", "provider.models", "pipeline.list", "pipeline.run", "parallel.run", "group.run", "group.say", "chat.handoff",
    "batch.list", "batch.get", "batch.subscribe", "batch.start", "batch.cancel", "composer.suggest", "composer.resolve", "knowledge.search", "knowledge.chunks", "drawings.open",
  ];
  const NEW_APPROVE: Method[] = ["changeset.select", "memory.update", "memory.delete", "batch.list", "batch.get", "batch.subscribe", "batch.exclude", "batch.apply", "batch.discard"];

  it("the never-list is refused to every scope: settings, keys, accounts, tool servers, the catalogue, guards, Improve, pairing, updater, add-in, memory and pipeline editing, knowledge management", () => {
    for (const m of DEVICE_NEVER_METHODS) expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
    for (const m of ["memory.create", "pipeline.save", "pipeline.delete", "knowledge.addSources", "knowledge.setEmbedding", "knowledge.setSettings", "improve.apply", "guards.set", "provider.addServer", "devices.pairStart", "hostAddins.install", "mcpCatalog.connect", "mcpCatalog.install", "skills.save", "skills.delete"] as Method[]) {
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    // No method is both allowed and on the never-list.
    for (const s of ["read", "approve", "send"] as const) for (const m of DEVICE_SCOPE_METHODS[s]) expect(DEVICE_NEVER_METHODS, `${s} ${m}`).not.toContain(m);
  });

  it("send runs pipelines, parallel runs, handoffs and batches and picks models; approve accepts memory proposals and applies Revit and batch writes", () => {
    for (const m of NEW_SEND) expect(deviceMayCall(["send"], m), m).toBe(true);
    for (const m of NEW_APPROVE) expect(deviceMayCall(["approve"], m), m).toBe(true);
    for (const m of ["pipeline.run", "batch.start", "chat.handoff", "providers.list"] as Method[]) expect(deviceMayCall(["approve", "read"], m), m).toBe(false);
    for (const m of ["memory.update", "batch.apply", "changeset.apply"] as Method[]) expect(deviceMayCall(["send", "read"], m), m).toBe(false);
    // New devices still get read + approve + send.
    expect([...DEFAULT_DEVICE_SCOPES]).toEqual(["read", "approve", "send"]);
  });

  it("the owner's decisions of 2026-11-27 (b): approve answers the consent card; read browses Autodesk Docs; the CLI gains nothing", () => {
    for (const m of ["consent.respond", "consent.pending"] as Method[]) {
      expect(deviceMayCall(["approve"], m), m).toBe(true);
      expect(deviceMayCall(["read", "send"], m), m).toBe(false);
      expect(CLI_METHODS.has(m), m).toBe(false);
    }
    // The fallback lists and stored project consents stay at the PC.
    for (const m of ["fallback.get", "fallback.set", "fallback.forget"] as Method[]) expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
    // Autodesk Docs: browse and search only; sign-in, downloads and the viewer token stay at the PC.
    for (const m of ["aps.status", "aps.browse", "aps.search"] as Method[]) expect(deviceMayCall(["read"], m), m).toBe(true);
    for (const m of ["aps.signIn", "aps.download", "aps.downloadInfo", "aps.viewerToken", "aps.setClient"] as Method[]) expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
    // agents.* (2026-12-01): other apps (Claude Desktop, Codex, Antigravity) give the Harness agents tasks through `t3lab mcp`.
    expect([...CLI_METHODS].sort()).toEqual(["agents.ask", "agents.list", "agents.result", "core.info", "project.list", "tools.call", "tools.list", "tools.servers"]);
  });

  it("each scope allows only its list", () => {
    for (const m of all) {
      for (const s of ["read", "approve", "send"] as const) expect(deviceMayCall([s], m), `${s} ${m}`).toBe(DEVICE_SCOPE_METHODS[s].includes(m));
    }
    expect(deviceMayCall(["read"], "chat.send")).toBe(false);
    expect(deviceMayCall(["read"], "permission.respond")).toBe(false);
    expect(deviceMayCall(["send"], "permission.respond")).toBe(false);
    expect(deviceMayCall([], "conversation.list")).toBe(false);
  });

  it("the CLI token gains no new method", () => {
    // agents.* (2026-12-01): other apps (Claude Desktop, Codex, Antigravity) give the Harness agents tasks through `t3lab mcp`.
    expect([...CLI_METHODS].sort()).toEqual(["agents.ask", "agents.list", "agents.result", "core.info", "project.list", "tools.call", "tools.list", "tools.servers"]);
    // agents.list is the CLI's too (without how a program is started); everything else stays off it.
    for (const m of [...NEW_SEND, ...NEW_APPROVE].filter((x) => x !== "agents.list")) expect(CLI_METHODS.has(m), m).toBe(false);
  });

  it("each newly allowed method works with a device token; the never-list and the CLI token are refused by the server", async () => {
    const c = await boot();
    const { ui, token } = await pairDevice(c);
    const root = mkdtempSync(join(tmpdir(), "t3-dev-"));
    writeFileSync(join(root, "notes.txt"), "Corridor 2.6 m\n");
    const project = (await ui.call("project.create", { name: "P", rootFolder: root })) as { id: string };
    const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const phone = await deviceSocket(token, "127.0.0.1", c.port);
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    const params: Partial<Record<Method, unknown>> = {
      "provider.models": { accountId: "mock" }, "pipeline.run": { conversationId: conv.id, steps: [{ agentId: "native", instruction: "x" }], task: "t", accountId: "mock", model: "mock-echo" },
      "parallel.run": { conversationId: conv.id, agentIds: ["native", "other"], judgeId: "native", task: "t" }, "group.run": { conversationId: conv.id, agentIds: ["native", "other"], moderator: "round-robin", task: "t" }, "group.say": { conversationId: conv.id, text: "hi" }, "chat.handoff": { conversationId: conv.id, agentId: "nobody" },
      "batch.get": { id: "none" }, "batch.start": { id: "none" }, "batch.cancel": { id: "none" }, "batch.exclude": { id: "none", path: "x", excluded: true }, "batch.apply": { id: "none", save: { mode: "inPlace" } }, "batch.discard": { id: "none" },
      "composer.suggest": { projectId: project.id, query: "no" }, "composer.resolve": { projectId: project.id, attachments: [{ kind: "file", path: "notes.txt" }] },
      "knowledge.search": { projectId: project.id, query: "corridor" }, "knowledge.chunks": { kbId: "none", documentId: "none" }, "drawings.open": { projectId: project.id, path: "none.pdf" },
      "changeset.select": { changeSetId: "none" }, "memory.update": { id: "none", status: "active" }, "memory.delete": { id: "none" },
    };
    for (const m of [...new Set([...NEW_SEND, ...NEW_APPROVE])]) {
      // It may fail for its own reason (nothing with that id), but never because of the device scope.
      const r = await phone.call(m, params[m] ?? {}).then(() => "ok", (e: { code?: string; message: string }) => `${e.code}: ${e.message}`);
      expect(r, m).not.toMatch(/^forbidden/);
      if (m !== "agents.list") await expect(cli.call(m, params[m] ?? {}), `cli ${m}`).rejects.toMatchObject({ code: "forbidden" });
    }
    // Real results: the lists, a live model, an `@` mention in the project folder.
    expect(((await phone.call("provider.models", { accountId: "mock" })) as { id: string }[]).map((x) => x.id)).toContain("mock-echo");
    expect(((await phone.call("composer.suggest", { projectId: project.id, query: "notes" })) as { name: string }[]).map((x) => x.name)).toContain("notes.txt");
    const resolved = (await phone.call("composer.resolve", { projectId: project.id, attachments: [{ kind: "file", path: "notes.txt" }, { kind: "file", path: "../outside.txt" }] })) as { attachments: { attachment?: unknown; error?: string }[] };
    expect(resolved.attachments[0]!.attachment).toBeTruthy();
    expect(resolved.attachments[1]!.error).toBeTruthy();
    await expect(phone.call("composer.resolve", { projectId: project.id, pdf: { name: "a.pdf", data: "JVBERi0=" } })).rejects.toMatchObject({ code: "forbidden" });
    // The never-list is refused before the parameters are read.
    for (const m of DEVICE_NEVER_METHODS) await expect(phone.call(m, {}), m).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/may not call/) });
  });

  it("the server checks the scope on every call", async () => {
    const c = await boot();
    const { ui, token, device } = await pairDevice(c);
    const phone = await deviceSocket(token, "127.0.0.1", c.port);
    expect(await phone.call("device.self")).toEqual({ id: device.id, name: "Test phone", scopes: ["read", "approve", "send"] });
    expect(Array.isArray(await phone.call("conversation.list"))).toBe(true);
    for (const m of ["core.info", "guards.set", "devices.list", "remote.setLan", "tools.call", "provider.addServer", "memory.create", "pipeline.save", "knowledge.addSources", "hostAddins.install", "hostAddins.uninstall"]) {
      await expect(phone.call(m, {}), m).rejects.toMatchObject({ code: "forbidden" });
    }
    // Taking away "send" closes the socket; the next connection may not send.
    await ui.call("devices.update", { id: device.id, scopes: ["read"] });
    await phone.until(() => phone.closedWith() !== undefined);
    expect(phone.closedWith()).toBe(DEVICE_CLOSED_CODE);
    const again = await deviceSocket(token, "127.0.0.1", c.port);
    const conv = (await ui.call("conversation.create")) as { id: string };
    await expect(again.call("chat.send", { conversationId: conv.id, text: "hi" })).rejects.toMatchObject({ code: "forbidden" });
    expect(((await ui.call("devices.audit")) as { action: string }[]).map((a) => a.action)).toEqual(["device.scopes", "device.paired"]);
  });
});

describe("device sessions", () => {
  it("sends with the chat's last model, approves a write, and revoke closes the socket", async () => {
    const c = await boot();
    const { ui, token, device } = await pairDevice(c);
    const [project] = (await ui.call("project.list")) as { id: string }[];
    await ui.call("project.update", { id: project!.id, rootFolder: mkdtempSync(join(tmpdir(), "t3-dev-")) });
    await ui.call("changeset.setSettings", { settings: { stageWrites: false } });
    const conv = (await ui.call("conversation.create", { projectId: project!.id })) as { id: string };
    await ui.call("events.subscribe", { conversationId: conv.id });
    await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "hello" });
    await ui.until(() => ui.events().some((e) => e.type === "run.finished"));

    const phone = await deviceSocket(token, "127.0.0.1", c.port);
    await phone.call("events.subscribe", { conversationId: conv.id });
    await phone.call("approvals.subscribe");
    // No model given: the Core uses the chat's last one.
    await phone.call("chat.send", { conversationId: conv.id, text: "please write a note" });
    await phone.until(() => phone.inbox.some((m) => "type" in m && m.type === "approval" && m.event.type === "permission.requested"));
    const req = phone.events().find((e) => e.type === "permission.requested")!.payload as { requestId: string };
    expect(await phone.call("permission.respond", { requestId: req.requestId, decision: "allow_once" })).toEqual({ ok: true });
    await phone.until(() => phone.events().filter((e) => e.type === "run.finished").length >= 2);
    const started = phone.events().filter((e) => e.type === "run.started").at(-1)!.payload as { accountId: string; model: string };
    expect(started).toMatchObject({ accountId: "mock", model: "mock-echo" });

    expect(await ui.call("devices.revoke", { id: device.id })).toEqual({ ok: true });
    await phone.until(() => phone.closedWith() !== undefined);
    expect(phone.closedWith()).toBe(DEVICE_CLOSED_CODE);
    expect((await http({ port: c.port, path: "/api/ticket", method: "POST", headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    const audit = ((await ui.call("devices.audit")) as { action: string; detail?: { method?: string } }[]).map((a) => a.detail?.method ?? a.action);
    expect(audit).toEqual(["device.revoked", "permission.respond", "chat.send", "device.paired"]);
  });
});

describe("device chat in a new conversation", () => {
  it("picks a model the way the desktop chat would, from the provider's own list", async () => {
    const c = await boot();
    const { token } = await pairDevice(c);
    const phone = await deviceSocket(token, "127.0.0.1", c.port);
    const conv = (await phone.call("conversation.create")) as { id: string };
    await phone.call("events.subscribe", { conversationId: conv.id });
    await phone.call("chat.send", { conversationId: conv.id, text: "hello" });
    await phone.until(() => phone.events().some((e) => e.type === "run.finished"));
    expect(phone.events().find((e) => e.type === "run.started")!.payload).toMatchObject({ accountId: "mock", model: "mock-echo" });
    // `@` mentions: resolved in the chat's project folder (this chat has none, so it is refused).
    await expect(phone.call("chat.send", { conversationId: conv.id, text: "see", attachments: [{ kind: "file", path: "a.txt" }] })).rejects.toThrow(/no project/);
  });
});

describe("LAN listener", () => {
  it("is off by default, serves the app and devices, and never accepts the UI token", async () => {
    const c = await boot();
    expect(c.server.lan()).toBeUndefined();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const st = (await ui.call("remote.setLan", { enabled: true, host: LAN })) as { lan: { enabled: boolean; url: string; port: number } };
    expect(st.lan.enabled).toBe(true);
    const port = c.server.lan()!.port;
    expect(st.lan.url).toBe(`http://${LAN}:${port}/`);

    // The UI token and the CLI token are refused on the LAN listener.
    await expect(connect(`ws://${LAN}:${port}/ws?token=ui-token`).open).rejects.toThrow("HTTP 401");
    await expect(connect(`ws://${LAN}:${port}/ws?token=cli-token`).open).rejects.toThrow("HTTP 401");
    expect((await http({ host: LAN, port, path: "/drawings/file?project=x&path=y", headers: { authorization: "Bearer ui-token" } })).status).toBe(401);

    // The web app and pairing work there.
    const page = await http({ host: LAN, port, path: "/" });
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
    const { token } = await pairDevice(c, LAN, port);
    const phone = await deviceSocket(token, LAN, port);
    expect(((await phone.call("device.self")) as { name: string }).name).toBe("Test phone");
    expect(((await ui.call("devices.list")) as Device[])[0]!.lastRoute).toBe("lan");

    // Turning it off closes the listener and its sockets.
    await ui.call("remote.setLan", { enabled: false });
    await phone.until(() => phone.closedWith() !== undefined);
    await expect(http({ host: LAN, port, path: "/" })).rejects.toThrow();
  });

  it("refuses an address that is not one of this PC's", async () => {
    const c = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const st = (await ui.call("remote.setLan", { enabled: true, host: "8.8.8.8" })) as { lan: { enabled: boolean; error?: string } };
    expect(st.lan).toMatchObject({ enabled: false, error: expect.stringContaining("not an address") });
  });
});

describe("Host and Origin checks", () => {
  it("refuses other Host headers (DNS rebinding) and cross-site origins", async () => {
    const c = await boot();
    expect((await http({ port: c.port, path: "/", headers: { host: "evil.example:80" } })).status).toBe(421);
    expect((await http({ port: c.port, path: "/health", headers: { host: `attacker.test:${c.port}` } })).status).toBe(421);
    await expect(connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`, { host: "evil.example" }).open).rejects.toThrow("HTTP 421");
    await expect(connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`, { origin: "https://evil.example" }).open).rejects.toThrow("HTTP 403");
    // The desktop app's own origins still work.
    for (const origin of ["tauri://localhost", "http://tauri.localhost", "http://127.0.0.1:5173", `http://127.0.0.1:${c.port}`]) {
      const s = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`, { origin });
      await s.open;
      s.ws.close();
    }
    // Pairing from another site is refused.
    const r = await http({ port: c.port, path: "/api/pair", method: "POST", headers: { origin: "https://evil.example" }, body: { code: "x", name: "y" } });
    expect(r.status).toBe(403);
  });

  it("a request through tailscale serve counts as remote: device tickets only", async () => {
    const calls: string[][] = [];
    const exec = async (_file: string, args: string[]) => {
      calls.push(args);
      return args[0] === "status" ? { stdout: JSON.stringify({ BackendState: "Running", Self: { DNSName: "office-pc.tail1234.ts.net." } }), stderr: "" } : { stdout: "Available within your tailnet", stderr: "" };
    };
    const fakeBin = join(mkdtempSync(join(tmpdir(), "t3-ts-")), "tailscale");
    writeFileSync(fakeBin, "");
    const c = await boot({ exec, tailscale: fakeBin });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const before = (await ui.call("remote.status")) as { tailscale: { found: boolean; command: string } };
    expect(calls).toEqual([]); // finding the program runs nothing
    expect(before.tailscale).toMatchObject({ found: true, command: `tailscale serve --bg http://127.0.0.1:${c.port}` });
    const st = (await ui.call("remote.tailscaleServe")) as { tailscale: { url: string } };
    expect(calls).toEqual([["status", "--json"], ["serve", "--bg", `http://127.0.0.1:${c.port}`]]);
    expect(st.tailscale.url).toBe("https://office-pc.tail1234.ts.net/");

    const host = "office-pc.tail1234.ts.net";
    expect((await http({ port: c.port, path: "/", headers: { host } })).status).toBe(200);
    await expect(connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`, { host }).open).rejects.toThrow("HTTP 401");
    await expect(connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`, { "x-forwarded-for": "100.64.0.7", "tailscale-user-login": "a@b" }).open).rejects.toThrow("HTTP 401");
    const { token } = await pairDevice(c);
    const t = await http({ port: c.port, path: "/api/ticket", method: "POST", headers: { host, origin: `https://${host}`, authorization: `Bearer ${token}` } });
    expect(t.status).toBe(200);
    const phone = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${(JSON.parse(t.body) as { ticket: string }).ticket}`, { host, origin: `https://${host}` });
    await phone.open;
    expect(((await ui.call("devices.list")) as Device[])[0]!.lastRoute).toBe("tailscale");
  });
});

describe("static web app", () => {
  it("serves the build with a strict CSP; hashed assets are immutable; no source maps, dot-files or paths outside", async () => {
    const c = await boot();
    const page = await http({ port: c.port, path: "/" });
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>T3Lab</title>");
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-cache");
    const csp = String(page.headers["content-security-policy"]);
    for (const d of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", `connect-src 'self' ws://127.0.0.1:${c.port}`]) expect(csp).toContain(d);
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["x-frame-options"]).toBe("DENY");

    const asset = await http({ port: c.port, path: "/assets/index-abc123.js" });
    expect(asset.status).toBe(200);
    expect(asset.headers["content-type"]).toContain("text/javascript");
    expect(asset.headers["cache-control"]).toContain("immutable");
    expect((await http({ port: c.port, path: "/sw.js" })).headers["cache-control"]).toBe("no-cache");
    expect((await http({ port: c.port, path: "/chats" })).body).toContain("<title>T3Lab</title>"); // app route
    for (const bad of ["/assets/index-abc123.js.map", "/.secret", "/..%2f..%2fetc%2fpasswd", "/assets/..%2f..%2f..%2fpackage.json", "/missing.js", "/api/unknown"]) {
      expect((await http({ port: c.port, path: bad })).status, bad).toBe(404);
    }
    // The URL parser folds %2e%2e away; what is left is an app route, so the app page, never the file.
    expect((await http({ port: c.port, path: "/%2e%2e/%2e%2e/etc/passwd" })).body).toContain("<title>T3Lab</title>");
    expect((await http({ port: c.port, path: "/", method: "POST" })).status).toBe(404);
  });

  it("the CSP lets sockets go only back to the same host", () => {
    expect(contentSecurityPolicy("10.0.0.5:47382")).toContain("connect-src 'self' ws://10.0.0.5:47382 wss://10.0.0.5:47382;");
  });

  it("the phone page may frame its own origin only (the artifact frame shell, A18), and nobody may frame it", () => {
    const dirs = new Map(contentSecurityPolicy("10.0.0.5:47382").split("; ").map((d) => [d.split(" ")[0]!, d.slice(d.indexOf(" ") + 1)]));
    expect(dirs.get("frame-src")).toBe("'self'");
    expect(dirs.get("frame-ancestors")).toBe("'none'");
    expect(dirs.get("script-src")).toBe("'self'");
    expect(dirs.has("child-src")).toBe(false);
  });

  it("the web app page may frame the artifact shell of its own origin, and the shell lets that origin frame it", async () => {
    const c = await boot();
    const page = await http({ port: c.port, path: "/" });
    expect(String(page.headers["content-security-policy"])).toContain("frame-src 'self'");
    const shell = await http({ port: c.port, path: "/artifact-frame" });
    expect(shell.status).toBe(200);
    // The shell lets the page's own origin frame it, and its scripts come from that same origin.
    const shellCsp = String(shell.headers["content-security-policy"]);
    expect(shellCsp).toMatch(/frame-ancestors 'self'/);
    expect(shellCsp).toContain(`script-src 'unsafe-inline' http://127.0.0.1:${c.port}/artifact-frame/`);
  });
});
