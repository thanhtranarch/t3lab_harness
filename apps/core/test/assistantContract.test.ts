/**
 * The project assistant's RPCs over the socket (roadmap/ab-bim-assistant.md BA07): the desktop only;
 * a paired device and the CLI token are refused. A change to the cards is pushed to the desktop.
 */
import { request } from "node:http";
import { AssistantRequestSchemas, DEVICE_NEVER_METHODS, deviceMayCall, type AssistantCard, type AssistantSignal, type Method, type ServerMessage } from "@t3lab/protocol";
import type { Card, Signal } from "@t3lab/assistant-core";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

/** The phone's own methods (BA17, BA20) are device-scoped; every other assistant method is the PC's only. */
const PHONE = (m: string) => m.startsWith("assistant.phone.") || m.startsWith("assistant.push.");
const METHODS = (Object.keys(AssistantRequestSchemas) as Method[]).filter((m) => !PHONE(m));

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

describe("assistant: the contract (BA07)", () => {
  it("the wire types and assistant-core's types are the same shapes (checked by the typecheck)", () => {
    // Cards and signals only leave the Core; the wire's source is any string, so a newer Core's sources still parse.
    const cardToWire = (c: Card): AssistantCard => c;
    const signalToWire = (s: Signal): AssistantSignal => s;
    expect([cardToWire, signalToWire].every((f) => typeof f === "function")).toBe(true);
  });

  it("every assistant method is the desktop's only: never the CLI token, never a paired device", () => {
    expect(METHODS.length).toBeGreaterThanOrEqual(13);
    for (const m of METHODS) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(CLI_METHODS.has(m), m).toBe(false);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
    }
  });

  it("the desktop lists, scans and changes cards and gets the change pushed; a device and the CLI are refused", async () => {
    const c = await boot();
    expect(c.assistant).toBeDefined();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const project = await ui.call<{ id: string }>("project.create", { name: "Hotel" });
    const empty = await ui.call<{ cards: unknown[]; unsorted: number }>("assistant.cards", { projectId: project.id });
    expect(empty).toEqual({ cards: [], unsorted: 0 });
    expect(await ui.call("assistant.scan", {})).toMatchObject({ signals: 0, cards: 0 });
    await expect(ui.call("assistant.card", { id: "nope" })).resolves.toBeNull();
    await expect(ui.call("assistant.setState", { id: "nope", action: "accept" })).rejects.toMatchObject({ code: "not_found" });
    await expect(ui.call("assistant.correct", { id: "nope" })).rejects.toMatchObject({ code: "bad_request" });

    // A signal from the Core's own sources is pushed to the socket that listed cards.
    c.assistant.ingest([{ input: { projectId: project.id, source: "issue", externalId: "i1", time: new Date().toISOString(), title: "New issue: Lobby ceiling", excerpt: "", link: "", kind: "request", refs: { issueId: "i1" } }, hints: { event: "new", itemTitle: "Lobby ceiling" } }]);
    const pushed = await waitFor(ui, (m): m is Extract<ServerMessage, { type: "assistant" }> => "type" in m && m.type === "assistant");
    expect(pushed.change).toMatchObject({ projectId: project.id, reason: "signals" });
    const listed = await ui.call<{ cards: AssistantCard[] }>("assistant.cards", { projectId: project.id });
    expect(listed.cards.map((x) => x.title)).toEqual(["Resolve issue: Lobby ceiling"]);
    const dev = await pairedDevice(c, ui);
    for (const m of METHODS) await expect(dev.call(m, { projectId: project.id }), m).rejects.toMatchObject({ code: "forbidden" });
    dev.ws.close();
    ui.ws.close();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const m of METHODS) await expect(cli.call(m, { projectId: project.id }), m).rejects.toMatchObject({ code: "forbidden" });
    cli.ws.close();
  });
});

function waitFor<T extends ServerMessage>(conn: ReturnType<typeof connect>, pick: (m: ServerMessage) => m is T): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no push")), 3000);
    conn.ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      if (pick(m)) {
        clearTimeout(t);
        resolve(m);
      }
    });
  });
}
