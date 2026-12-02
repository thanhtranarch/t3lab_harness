import dns from "node:dns";
import { mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BusEvent, ServerMessage } from "@t3lab/protocol";
import { afterAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";

/**
 * The privacy promise of docs/architecture.md 9.6, as a test: started with its real
 * defaults and no keys, and used with the offline mock, the Core opens no connection
 * and looks up no name outside this PC.
 */
const outbound: string[] = [];
const isLocal = (host: unknown) => host === undefined || host === "127.0.0.1" || host === "::1" || host === "localhost";

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = args[0];
  const host = typeof first === "object" && first !== null ? (first as { host?: string; path?: string }).path ? "pipe" : (first as { host?: string }).host : typeof args[1] === "string" ? args[1] : undefined;
  if (host !== "pipe" && !isLocal(host)) outbound.push(`connect ${String(host)}`);
  return (origConnect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;
const origLookup = dns.lookup;
dns.lookup = ((hostname: string, ...rest: unknown[]) => {
  if (!isLocal(hostname)) outbound.push(`dns ${hostname}`);
  return (origLookup as (...a: unknown[]) => void)(hostname, ...rest);
}) as typeof dns.lookup;

let core: Core;
afterAll(async () => {
  await core?.close();
  net.Socket.prototype.connect = origConnect;
  dns.lookup = origLookup;
});

describe("network privacy", () => {
  it("makes no outbound connection without a user action", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "t3-net-"));
    // A remote A2A agent on the internet, saved and turned on: listing it fetches nothing (its card is saved).
    const card = { name: "Remote", description: "", version: "1", streaming: true, pushNotifications: false, skills: [], inputModes: ["text/plain"], outputModes: ["text/plain"], authSchemes: [], authRequired: false, requiredExtensions: [], signed: false };
    writeFileSync(join(dataDir, "a2a-agents.json"), JSON.stringify({ version: 1, agents: [{ id: "a2a-remote-0001", name: "Remote", type: "a2a", cardUrl: "https://agent.t3lab-network-probe.invalid/.well-known/agent-card.json", endpoint: { url: "https://agent.t3lab-network-probe.invalid/rpc", protocolVersion: "1.0" }, auth: { kind: "none" }, card, enabled: true }], contexts: {} }));
    writeFileSync(join(dataDir, "agents-state.json"), JSON.stringify({ enabled: { "a2a-remote-0001": true }, noticeAccepted: { "a2a-remote-0001": "2026-11-30T00:00:00.000Z" }, delegatable: {} }));
    // Real defaults: Files tools, mcp.json from the data folder (none), providers from env (no keys).
    // An empty policy file in the data folder (the real %ProgramData% one must not matter) and no `reg query` of the real Internet settings.
    core = await startCore(loadConfig({ T3_DATA_DIR: dataDir, T3_CORE_PORT: "0", T3_POLICY_FILE: join(dataDir, "no-policy.json") }), { network: { readWindowsProxy: async () => undefined } });
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=${core.token}`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d)) as ServerMessage));
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = async (method: string, params: unknown = {}) => {
      const my = ++id;
      ws.send(JSON.stringify({ id: my, method, params }));
      for (let i = 0; i < 200; i++) {
        const m = inbox.find((x) => "id" in x && x.id === my);
        if (m) return "result" in m ? m.result : Promise.reject(new Error(JSON.stringify(m)));
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no answer to ${method}`);
    };

    for (const m of ["core.info", "agents.list", "providers.list", "project.list", "tools.list", "tools.servers", "conversation.list", "knowledge.localModel", "knowledge.network", "ocr.status", "aps.status"]) await call(m);
    // The v1 format tools are listed (read-only; tables.verify sends nothing until the user turns a table reader on) and installing their packages stays a click away.
    const tools = (await call("tools.list")) as { id: string; risk: string }[];
    expect(tools.filter((t) => /^(dxf|ifc|tables)__/.test(t.id)).map((t) => [t.id, t.risk])).toEqual([["dxf__inspect", "read"], ["ifc__inspect", "read"], ["ifc__query", "read"], ["tables__extract", "read"], ["tables__verify", "network"]]);
    // APS (v1): with no sign-in, browsing and the viewer token answer at once and call nothing.
    await call("aps.setClient", { clientId: "NetworkTestClientId" });
    for (const m of ["aps.browse", "aps.viewerToken"]) await call(m, { kind: "hubs" }).catch(() => {});
    await call("clash.sets", { projectId: ((await call("project.list")) as { id: string }[])[0]!.id });
    // The page reader (vision OCR) is listed as a network tool and sends nothing until the user turns it on.
    expect(tools.find((t) => t.id === "drawings__read_page")?.risk).toBe("network");
    expect(await call("drawings.vision.settings", { projectId: ((await call("project.list")) as { id: string }[])[0]!.id })).toMatchObject({ settings: { reader: null, enabled: false } });
    const conv = (await call("conversation.create")) as { id: string };
    await call("events.subscribe", { conversationId: conv.id });
    expect(((await call("agents.list")) as { id: string; status: string }[]).find((a) => a.id === "a2a-remote-0001")?.status).toBe("ready");
    await call("provider.models", { accountId: "mock" });
    await call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "hello" });
    const events = () => inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    for (let i = 0; i < 300 && !events().some((e) => e.type === "run.finished"); i++) await new Promise((r) => setTimeout(r, 10));
    ws.close();

    expect(events().some((e) => e.type === "run.finished")).toBe(true);
    expect(outbound).toEqual([]);
  });

  it("would notice an outbound attempt (control case, so the test above is not empty)", async () => {
    const before = outbound.length;
    await fetch("http://t3lab-network-probe.invalid/").catch(() => {});
    expect(outbound.slice(before).join(" ")).toMatch(/t3lab-network-probe\.invalid/);
    outbound.length = before;
  });
});
