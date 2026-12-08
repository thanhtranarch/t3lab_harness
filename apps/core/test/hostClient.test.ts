import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HostAddinError, HostClient, isPyRevitPort } from "../src/hosts/client.js";
import { HostToolServer, MAX_RESULT_CHARS } from "../src/hosts/tools.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TOOLS = [
  { name: "query_elements", title: "Find elements", description: "Find", inputSchema: { type: "object", properties: { categories: { type: "array" } } }, annotations: { readOnlyHint: true } },
  { name: "set_parameter", title: "Set", description: "Set", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_elements", description: "Delete", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "send_code_to_revit", description: "Python", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "no_annotations", description: "?", inputSchema: { type: "object", properties: {} } },
];

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

const start = async (port: number, o: Parameters<typeof fakeAddin>[1] = {}) => {
  const a = await fakeAddin(port, { tools: TOOLS, ...o });
  open.push(a);
  return a;
};
const ctx = { conversationId: "c", rootFolder: null, actorLabel: "Claude Sonnet" };

describe("HostClient (the add-ins' TCP wire)", () => {
  it("finds the running instance in the port range and calls a tool", async () => {
    const ports = await freePorts(3);
    const a = await start(ports.min + 1, { activeDocument: "Tower.rvt" });
    const c = new HostClient("revit", { ports, tokenFile: null, client: { name: "T3Lab Harness", version: "t", session: "1" } });
    const found = await c.scan();
    expect(found).toEqual([expect.objectContaining({ port: a.port, version: "1.1.0", activeDocument: "Tower.rvt", supported: true, protocol: 0 })]);
    expect((await c.listTools(a.port)).map((t) => t.name)).toContain("query_elements");
    const r = await c.callTool("query_elements", { categories: ["Doors"] }, { agent: "Claude Sonnet" });
    expect(JSON.parse(r.content![0]!.text!)).toEqual({ echo: { categories: ["Doors"] }, tool: "query_elements" });
    const call = a.calls.find((x) => x.method === "tools/call")!;
    expect(call.params).toMatchObject({ name: "query_elements", lane: "person", client: { name: "Claude Sonnet" } });
    expect(call.auth).toBeUndefined();
  });

  it("says clearly when Revit is closed", async () => {
    const ports = await freePorts(2);
    const c = new HostClient("revit", { ports, tokenFile: null });
    expect(await c.scan()).toEqual([]);
    const err = await c.callTool("query_elements", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HostAddinError);
    expect((err as HostAddinError).code).toBe("not_running");
    expect((err as Error).message).toMatch(/Revit with the T3Lab Revit add-in is not running .*Open Revit/);
  });

  it("asks which window when several run, and pins one by port", async () => {
    const ports = await freePorts(3);
    const a = await start(ports.min, { activeDocument: "A.rvt" });
    const b = await start(ports.max, { activeDocument: "B.rvt" });
    const c = new HostClient("revit", { ports, tokenFile: null });
    const err = await c.callTool("query_elements", {}).catch((e: Error) => e);
    expect((err as HostAddinError).code).toBe("target");
    expect((err as Error).message).toContain(`port ${a.port} (A.rvt)`);
    const r = await c.callTool("query_elements", {}, { port: b.port });
    expect(r.instance.port).toBe(b.port);
    expect(b.calls.some((x) => x.method === "tools/call")).toBe(true);
    expect(a.calls.some((x) => x.method === "tools/call")).toBe(false);
  });

  it("ignores another program on the port and refuses an add-in older than the lock's minVersion", async () => {
    const ports = await freePorts(2);
    await start(ports.min, { app: "T3LabCAD" }); // AutoCAD's add-in on a Revit port: not ours
    const c = new HostClient("revit", { ports, tokenFile: null });
    expect(await c.scan()).toEqual([]);
    const old = await start(ports.max, { version: "0.9.0" });
    expect(await c.scan()).toEqual([expect.objectContaining({ port: old.port, supported: false })]);
    const err = await c.callTool("query_elements", {}).catch((e: Error) => e);
    expect((err as HostAddinError).code).toBe("unsupported");
    expect((err as Error).message).toMatch(/version 0\.9\.0.*Update the add-in.*Nothing was run/);
    expect(old.calls.some((x) => x.method === "tools/call")).toBe(false);
  });

  it("judges a newer major version by its wire protocol, not by a version range", async () => {
    const ports = await freePorts(1);
    await start(ports.min, { version: "2.0.0" });
    const c = new HostClient("revit", { ports, tokenFile: null });
    expect(await c.scan()).toEqual([expect.objectContaining({ version: "2.0.0", protocol: 0, supported: true })]);
  });

  it("times out on a busy add-in with a clear message", async () => {
    const ports = await freePorts(1);
    await start(ports.min, { hang: true });
    const c = new HostClient("revit", { ports, tokenFile: null });
    const err = await c.callTool("query_elements", {}, { timeoutMs: 300 }).catch((e: Error) => e);
    expect((err as HostAddinError).code).toBe("timeout");
    expect((err as Error).message).toMatch(/did not answer within/);
  });

  it("protocol 1: sends the token from the add-in's file on every request, health included; never creates the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-tok-"));
    const tokenFile = join(dir, "auth_token");
    const ports = await freePorts(1);
    const secured = await start(ports.min, { token: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    const c = new HostClient("revit", { ports, tokenFile });
    // No token file: health answers the short record (authorized false); a call is refused before anything is sent.
    expect(await c.scan()).toEqual([expect.objectContaining({ protocol: 1, version: "1.2.0", authRequired: true, authMissing: true, supported: true })]);
    expect((await c.scan())[0]).not.toHaveProperty("activeDocument");
    const err = await c.callTool("query_elements", {}).catch((e: Error) => e);
    expect((err as HostAddinError).code).toBe("unauthorized");
    expect((err as Error).message).toMatch(/requires its auth token.*auth_token.*Nothing was run/);
    expect(secured.calls.filter((x) => x.method === "tools/call")).toEqual([]);
    expect(existsSync(tokenFile)).toBe(false);
    // Not a token (too short, wrong characters): ignored, nothing sent.
    writeFileSync(tokenFile, "old token");
    await c.scan();
    expect(secured.calls.at(-1)!.auth).toBeUndefined();
    // A wrong token: refused (error_code unauthorized), read again, retried once, then reported.
    writeFileSync(tokenFile, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    const wrong = await c.callTool("query_elements", {}).catch((e: Error) => e);
    expect((wrong as HostAddinError).code).toBe("unauthorized");
    expect((wrong as Error).message).toMatch(/auth token is missing or wrong.*Nothing was run/);
    expect(secured.calls.filter((x) => x.method === "tools/call").map((x) => x.auth)).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]);
    // The right token (with a trailing newline): health has the full record and the call runs.
    writeFileSync(tokenFile, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n");
    expect((await c.scan())[0]).toMatchObject({ authRequired: true, activeDocument: "A.rvt" });
    expect((await c.scan())[0]).not.toHaveProperty("authMissing");
    await c.callTool("query_elements", {});
    expect(secured.calls.filter((x) => x.method === "health").at(-1)!.auth).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(secured.calls.filter((x) => x.method === "tools/call").at(-1)!.auth).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("protocol 1: re-reads the token file after an unauthorized answer (the add-in restarted with a new token) and retries once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-tok-"));
    const tokenFile = join(dir, "auth_token");
    writeFileSync(tokenFile, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const ports = await freePorts(1);
    const a = await start(ports.min, { token: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    const c = new HostClient("revit", { ports, tokenFile });
    expect((await c.scan())[0]).not.toHaveProperty("authMissing");
    // Revit restarts between our health and our call: new token, written to the file when it refuses us.
    a.setToken("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    const restarted = a as unknown as { calls: { method: string; auth?: string }[] };
    const r = await c.request<{ tools: unknown[] }>(a.port, "tools/list").catch(async (e: unknown) => {
      throw e;
    }).catch(() => undefined);
    expect(r).toBeUndefined(); // the file still has the old token: refused twice
    writeFileSync(tokenFile, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    const ok = await c.request<{ tools: unknown[] }>(a.port, "tools/list");
    expect(Array.isArray(ok.tools)).toBe(true);
    expect(restarted.calls.filter((x) => x.method === "tools/list").map((x) => x.auth)).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]);
  });

  it("protocol 1: the retry picks up a token the add-in writes when it refuses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-tok-"));
    const tokenFile = join(dir, "auth_token");
    writeFileSync(tokenFile, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const ports = await freePorts(1);
    const a = await start(ports.min, { token: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", onRefuse: () => writeFileSync(tokenFile, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") });
    const c = new HostClient("revit", { ports, tokenFile });
    const tools = await c.listTools(a.port);
    expect(tools.length).toBeGreaterThan(0);
    expect(a.calls.filter((x) => x.method === "tools/list").map((x) => x.auth)).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]);
  });

  it("protocol 0 (an add-in before auth): works without a token and asks for an update", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-tok-"));
    const tokenFile = join(dir, "auth_token");
    writeFileSync(tokenFile, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const ports = await freePorts(1);
    const old = await start(ports.min);
    const c = new HostClient("revit", { ports, tokenFile });
    const [i] = await c.scan();
    expect(i).toMatchObject({ protocol: 0, supported: true });
    expect(i).not.toHaveProperty("authRequired");
    await c.callTool("query_elements", {});
    expect(old.calls.find((x) => x.method === "tools/call")).toBeTruthy();
  });

  it("never probes the T3Lab pyRevit extension's ports (48884-48894)", async () => {
    expect([48883, 48884, 48890, 48894, 48895].map(isPyRevitPort)).toEqual([false, true, true, true, false]);
    const c = new HostClient("revit", { ports: { min: 48884, max: 48894 }, tokenFile: null });
    expect(await c.scan()).toEqual([]);
    await expect(c.pick(48890)).rejects.toThrow(/No T3Lab Revit add-in answers on port 48890/);
  });
});

describe("HostToolServer (the add-in's tools for native agents)", () => {
  it("lists the live tools with a risk per tool, and an instance argument", async () => {
    const ports = await freePorts(1);
    await start(ports.min);
    const s = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    expect(s.listTools().map((t) => t.name)).toEqual(["status"]);
    await s.refresh();
    const risk = Object.fromEntries(s.listTools().map((t) => [t.name, t.risk]));
    expect(risk).toEqual({ status: "read", query_elements: "read", set_parameter: "write", delete_elements: "destructive", send_code_to_revit: "execute", no_annotations: "write" });
    expect(JSON.stringify(s.listTools().find((t) => t.name === "query_elements")!.inputSchema)).toContain('"instance"');
    expect(s.info()).toMatchObject({ id: "revit", label: "Revit", status: "ready", hosts: [{ app: "Revit", version: "2026 (test)", addinVersion: "1.1.0" }] });
  });

  it("calls through, strips the instance argument, passes error results and caps long text", async () => {
    const ports = await freePorts(1);
    const a = await start(ports.min, {
      onCall: (name) => {
        if (name === "set_parameter") throw new Error("Revit is busy with another AI call");
        if (name === "no_annotations") return "x".repeat(MAX_RESULT_CHARS + 10);
        return { total: 2 };
      },
    });
    const s = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await s.refresh();
    const ok = await s.call("query_elements", { categories: ["Walls"], instance: a.port }, ctx);
    expect(ok).toEqual({ text: '{"total":2}', isError: false });
    expect(a.calls.find((x) => x.method === "tools/call")!.params!.arguments).toEqual({ categories: ["Walls"] });
    const bad = await s.call("set_parameter", {}, ctx);
    expect(bad).toEqual({ text: "Revit is busy with another AI call (revit_busy)", isError: true });
    const long = await s.call("no_annotations", {}, ctx);
    expect(long.text).toMatch(/\[truncated: 90000 of 90010 characters shown/);
  });

  it("keeps the last tool list for when Revit is closed, and status says it is not running", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-hc-"));
    const cacheFile = join(dir, "revit-tools.json");
    const ports = await freePorts(1);
    const a = await start(ports.min);
    const s = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }), { cacheFile });
    await s.refresh();
    await a.close();
    open = [];
    const again = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }), { cacheFile });
    await again.refresh();
    expect(again.listTools().map((t) => t.name)).toContain("set_parameter");
    expect((await again.call("status", {}, ctx)).text).toMatch(/No Revit window with the T3Lab Revit add-in is running/);
    const r = await again.call("query_elements", {}, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not running/);
  });
});
