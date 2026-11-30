/**
 * Builder tools (HTTP and script): templates and escaping, keys masked, limits, blocked
 * destinations, the clean environment of scripts, permissions, persistence and the API scopes.
 * HTTP tools talk to a local node http server; script tools use the Core's own Node, so no Python
 * is needed.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVICE_NEVER_METHODS, type BusEvent, type PermissionRequestedPayload, type ServerMessage, type UserToolInput } from "@t3lab/protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { envSecrets } from "../src/providers/registry.js";
import { MASK, SecretMasker } from "../src/security/masker.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { UserToolStore } from "../src/tools/userTools.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KEY = "sk-test-1234567890abcdef";

let server: Server;
let base = "";
const seen: { method: string; url: string; headers: IncomingMessage["headers"]; body: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += String(d)));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      const path = (req.url ?? "").split("?")[0];
      if (path === "/big") return res.end("x".repeat(300_000));
      if (path === "/slow") return void setTimeout(() => res.end("late"), 3000);
      if (path === "/json") return res.setHeader("content-type", "application/json"), res.end(JSON.stringify({ data: { items: [1, 2], "a/b": "slash" } }));
      if (path === "/missing") return (res.statusCode = 404), res.end("nothing here");
      if (path === "/hop") return (res.statusCode = 302), res.setHeader("location", String(new URL(req.url ?? "", "http://x").searchParams.get("to"))), res.end();
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization ?? null, body }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const http = (patch: Partial<Extract<UserToolInput, { kind: "http" }>> = {}): UserToolInput => ({
  kind: "http", id: "echo", title: "Echo", description: "Echo service", method: "GET", url: `${base}/echo`,
  inputSchema: { type: "object", properties: { q: { type: "string" } } }, ...patch,
});
const script = (code: string, patch: Partial<Extract<UserToolInput, { kind: "script" }>> = {}): UserToolInput => ({
  kind: "script", id: "calc", title: "Calc", description: "Runs a script", runtime: "node", script: code,
  inputSchema: { type: "object", properties: {} }, ...patch,
});
const store = (o: Partial<ConstructorParameters<typeof UserToolStore>[0]> = {}) => new UserToolStore({ file: null, secrets: envSecrets({}), blockedPorts: () => [], ...o });

describe("Builder HTTP tools", () => {
  it("fills URL, headers and a JSON body with escaped values and the key", async () => {
    const s = store();
    s.setSecret("echo", "API_KEY", KEY);
    const r = await s.test(http({
      method: "POST",
      url: `${base}/echo/{{input.path}}?q={{input.q}}`,
      headers: { Authorization: "Bearer {{secret.API_KEY}}" },
      secrets: ["API_KEY"],
      body: '{"q": "{{input.q}}", "n": {{input.n}}, "tags": {{input.tags}}, "missing": {{input.none}}, "note": "say \\"{{input.q}}\\""}',
    }), { q: 'a b&c"/?#\n', path: "x/../y", n: 3, tags: ["p", "q"] });
    expect(r.ok, r.output).toBe(true);
    const got = seen.at(-1)!;
    expect(got.url).toBe("/echo/x%2F..%2Fy?q=a%20b%26c%22%2F%3F%23%0A");
    expect(got.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(got.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(got.body)).toEqual({ q: 'a b&c"/?#\n', n: 3, tags: ["p", "q"], missing: null, note: 'say "a b&c"/?#\n"' });
    expect(r.http?.status).toBe(200);
  });

  it("form bodies encode values; a header value cannot add a line", async () => {
    const s = store();
    const r = await s.test(http({ method: "POST", bodyType: "form", body: "q={{input.q}}&x=1" }), { q: "a&b=c d" });
    expect(r.ok).toBe(true);
    expect(seen.at(-1)!.body).toBe("q=a%26b%3Dc%20d&x=1");
    const bad = await s.test(http({ headers: { "X-Note": "{{input.q}}" } }), { q: "a\r\nX-Evil: 1" });
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/line break/) });
  });

  it("masks the key in the test result and in events, and the masker learns it", async () => {
    const masker = new SecretMasker();
    const s = store({ onSecret: (v) => masker.add(v), mask: (v) => masker.maskDeep(v) });
    s.setSecret("echo", "API_KEY", KEY);
    const r = await s.test(http({ headers: { Authorization: "Bearer {{secret.API_KEY}}" }, secrets: ["API_KEY"] }), {});
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(r.http?.request.headers.Authorization).toBe(`Bearer ${MASK}`);
    expect(r.output).toContain(MASK);
    expect(masker.mask(`x ${KEY} y`)).toBe(`x ${MASK} y`);
  });

  it("refuses a key that is not set and a key that is used but not listed", async () => {
    const s = store();
    const r = await s.test(http({ headers: { Authorization: "{{secret.API_KEY}}" }, secrets: ["API_KEY"] }), {});
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/key API_KEY is not set/) });
    expect(() => s.save(http({ headers: { Authorization: "{{secret.OTHER}}" } }))).toThrow(/secrets: {{secret.OTHER}} is used but the key OTHER is not listed/);
  });

  it("only http and https with a fixed host; never the Core's own ports, also after a redirect", async () => {
    const s = store({ blockedPorts: () => [Number(new URL(base).port)] });
    for (const url of ["file:///etc/passwd", "ftp://example.com/x", "http://{{input.host}}/x", "javascript:alert(1)"]) expect(() => s.save(http({ url })), url).toThrow();
    const r = await s.test(http(), {});
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/T3Lab Harness itself/) });
    const before = seen.length;
    const localhost = await s.test(http({ url: base.replace("127.0.0.1", "localhost") + "/echo" }), {});
    expect(localhost.ok).toBe(false);
    expect(seen.length).toBe(before);
    // A redirect from an allowed server to the Core's port is refused too.
    const other = createServer((_req, res) => ((res.statusCode = 302), res.setHeader("location", `${base}/echo`), res.end()));
    await new Promise<void>((r2) => other.listen(0, "127.0.0.1", r2));
    try {
      const hop = await s.test(http({ url: `http://127.0.0.1:${(other.address() as AddressInfo).port}/start` }), {});
      expect(hop).toMatchObject({ ok: false, error: expect.stringMatching(/T3Lab Harness itself/) });
      expect(seen.length).toBe(before);
    } finally {
      other.close();
    }
  });

  it("stops at the size and time limits, reports HTTP errors and picks a JSON part", async () => {
    const s = store();
    expect(await s.test(http({ url: `${base}/big`, maxBytes: 1024 }), {})).toMatchObject({ ok: false, error: expect.stringMatching(/larger than 1024 bytes/) });
    expect(await s.test(http({ url: `${base}/slow`, timeoutMs: 1000 }), {})).toMatchObject({ ok: false, error: "No answer within 1 s" });
    expect(await s.test(http({ url: `${base}/missing` }), {})).toMatchObject({ ok: false, output: expect.stringMatching(/^HTTP 404/) });
    expect((await s.test(http({ url: `${base}/json`, pick: "/data/items" }), {})).output).toBe("[\n  1,\n  2\n]");
    expect((await s.test(http({ url: `${base}/json`, pick: "/data/a~1b" }), {})).output).toBe("slash");
    expect(await s.test(http({ url: `${base}/json`, pick: "/data/none" }), {})).toMatchObject({ ok: false, output: expect.stringMatching(/nothing at \/data\/none/) });
    expect(await s.test(http({ inputSchema: { type: "object", required: ["q"] } }), {})).toMatchObject({ ok: false, error: "Missing input: q" });
  }, 15_000);
});

describe("Builder script tools", () => {
  const folder = mkdtempSync(join(tmpdir(), "t3-utool-proj-"));
  const projects = { p1: folder };

  it("runs a Node script in the project folder with JSON on stdin and only its own environment", async () => {
    process.env.T3_PARENT_ONLY = "parent-secret-value";
    try {
      const s = store({ projectFolder: (id) => projects[id as "p1"] ?? null });
      s.setSecret("calc", "TOKEN", "tok-abcdefgh-123");
      const code = `
        const input = JSON.parse((await import("node:fs")).readFileSync(0, "utf8"));
        console.log(JSON.stringify({ sum: input.a + input.b, cwd: process.cwd(), token: process.env.TOKEN, mode: process.env.MODE, leaked: process.env.T3_PARENT_ONLY ?? null }));
      `;
      const r = await s.test(script(code, { secrets: ["TOKEN"], env: { MODE: "fast" } }), { a: 2, b: 3 }, "p1");
      expect(r.ok, `${r.output}\n${r.script?.stderr}`).toBe(true);
      const out = JSON.parse(r.output) as Record<string, unknown>;
      expect(out).toMatchObject({ sum: 5, mode: "fast", token: "tok-abcdefgh-123", leaked: null });
      expect(String(out.cwd)).toBe(folder);
      expect(r.script).toMatchObject({ exitCode: 0, timedOut: false });
    } finally {
      delete process.env.T3_PARENT_ONLY;
    }
  });

  it("reports a failing script with its error output, and output over the limit", async () => {
    const s = store();
    const bad = await s.test(script("console.error('boom: bad input'); process.exit(3);"), {});
    expect(bad).toMatchObject({ ok: false, output: expect.stringMatching(/ended with code 3:\nboom: bad input/) });
    const loud = await s.test(script("process.stdout.write('y'.repeat(50000));", { maxBytes: 1024 }), {});
    expect(loud).toMatchObject({ ok: false, error: "size" });
  });

  it.skipIf(process.platform === "win32")("kills the script and the processes it started at the time limit", async () => {
    const marker = join(mkdtempSync(join(tmpdir(), "t3-utool-kill-")), "child-ran");
    const code = `
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["-e", ${JSON.stringify(`setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x"), 2500)`)}], { stdio: "ignore" });
      setInterval(() => {}, 1000);
    `;
    const r = await store().test(script(code, { timeoutMs: 1000 }), {});
    expect(r).toMatchObject({ ok: false, error: "timeout", script: { timedOut: true } });
    await sleep(3000);
    expect(existsSync(marker)).toBe(false);
  }, 15_000);

  it("stops when the run is stopped, and needs a project folder when an agent calls it", async () => {
    const s = store();
    s.save(script("setInterval(() => {}, 1000);"));
    const ac = new AbortController();
    const host = new ToolHost();
    s.attach(host);
    const p = host.call("user__calc", {}, { conversationId: "c", rootFolder: folder, signal: ac.signal });
    await sleep(300);
    ac.abort();
    expect(await p).toMatchObject({ isError: true, text: "Stopped" });
    expect(await host.call("user__calc", {}, { conversationId: "c", rootFolder: null })).toMatchObject({ isError: true, text: expect.stringMatching(/No project folder/) });
  });

  it("Python scripts need uv and say so when it is missing", async () => {
    const r = await store({ uv: undefined }).test(script("print(1)", { runtime: "python" }), {});
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/need uv/) });
  });
});

describe("Builder tools store, tool server and permissions", () => {
  it("saves to user-tools.json without keys, private to the user, and loads it again", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-utool-"));
    const file = join(dir, "user-tools.json");
    const a = store({ file });
    a.save(http({ headers: { Authorization: "Bearer {{secret.API_KEY}}" }, secrets: ["API_KEY"] }));
    a.setSecret("echo", "API_KEY", KEY);
    a.save(script("console.log(1)"));
    a.setEnabled("calc", false);
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(KEY);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    // The keychain (through the Shell) hands the key back as an environment variable.
    const b = store({ file, secrets: envSecrets({ T3_TOOL_KEY_ECHO__API_KEY: KEY }) });
    b.load();
    expect(b.loadError).toBeUndefined();
    const listed = b.list().tools;
    expect(listed.map((t) => [t.def.id, t.def.kind, t.def.enabled])).toEqual([["echo", "http", true], ["calc", "script", false]]);
    expect(listed[0]!.secretsSet).toEqual({ API_KEY: true });
    expect(listed[0]!.keyRefs).toEqual({ API_KEY: "T3_TOOL_KEY_ECHO__API_KEY" });
    b.remove("echo");
    expect(store({ file }).list().tools).toEqual([]);
    const c = store({ file });
    c.load();
    expect(c.list().tools.map((t) => t.def.id)).toEqual(["calc"]);
    expect(() => c.remove("nope")).toThrow(/No tool nope/);
  });

  it("serves enabled tools as network (asks, CLI asks) and execute (asks every time); an explicit rule may allow", () => {
    const s = store();
    s.save(http());
    s.save(script("console.log(1)"));
    s.save(script("console.log(2)", { id: "off", enabled: false }));
    const host = new ToolHost();
    s.attach(host);
    const list = host.list();
    expect(list.map((t) => [t.id, t.risk, !!t.cliAsk])).toEqual([["user__echo", "network", true], ["user__calc", "execute", false]]);
    const perms = new PermissionEngine();
    const decide = (id: string) => {
      const t = list.find((x) => x.id === id)!;
      return perms.decide({ toolId: t.id, server: t.server, name: t.name, risk: t.risk, conversationId: "c1", inProject: true }).decision;
    };
    expect(decide("user__echo")).toBe("ask");
    expect(decide("user__calc")).toBe("ask");
    perms.setMode("auto-writes");
    expect(decide("user__calc")).toBe("ask");
    perms.addRule({ effect: "allow", scope: "global", tool: "user__calc" });
    expect(decide("user__calc")).toBe("allow");
  });

  it("the Builder RPCs are for the UI token only, never the CLI or a device", () => {
    const methods = ["userTools.list", "userTools.save", "userTools.remove", "userTools.setEnabled", "userTools.setSecret", "userTools.test"] as const;
    for (const m of methods) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
      expect(CLI_METHODS.has(m), m).toBe(false);
    }
  });
});

describe("Builder tools through the Core's API", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("the UI makes a tool; the CLI's call asks the user, and the key is masked in the chat's events", async () => {
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", tools: new ToolHost(), userTools: true, hubRelay: null });
    const connect = async (token: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${core!.port}/ws?token=${token}`);
      const inbox: ServerMessage[] = [];
      let next = 1;
      ws.on("message", (d) => inbox.push(JSON.parse(String(d)) as ServerMessage));
      await new Promise((r) => ws.once("open", r));
      const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
        const id = next++;
        ws.send(JSON.stringify({ id, method, params }));
        for (let i = 0; i < 2000; i++) {
          const m = inbox.find((x) => "id" in x && x.id === id);
          if (m) {
            if ("error" in m) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
            return (m as { result: T }).result;
          }
          await sleep(5);
        }
        throw new Error(`no answer to ${method}`);
      };
      return { ws, call };
    };
    const ui = await connect("ui-token");
    const cli = await connect("cli-token");
    await ui.call("userTools.save", { tool: http({ headers: { Authorization: "Bearer {{secret.API_KEY}}" }, secrets: ["API_KEY"] }) });
    await ui.call("userTools.setSecret", { id: "echo", name: "API_KEY", value: KEY });
    for (const m of ["userTools.list", "userTools.save", "userTools.test", "userTools.setSecret"]) await expect(cli.call(m, {}), m).rejects.toMatchObject({ code: "forbidden" });
    const listed = await cli.call<{ id: string; risk: string }[]>("tools.list");
    expect(listed.find((t) => t.id === "user__echo")).toMatchObject({ risk: "network" });

    await ui.call("approvals.subscribe");
    let decision: "deny" | "allow_once" = "deny";
    const asked: PermissionRequestedPayload[] = [];
    ui.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
        const p = m.event.payload as PermissionRequestedPayload;
        asked.push(p);
        void ui.call("permission.respond", { requestId: p.requestId, decision });
      }
    });
    const before = seen.length;
    const denied = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "user.echo", args: { q: "x" } });
    expect(denied).toMatchObject({ isError: true, text: expect.stringMatching(/did not allow/) });
    expect(seen.length).toBe(before);
    decision = "allow_once";
    const ran = await cli.call<{ isError: boolean; text: string; conversationId: string }>("tools.call", { toolId: "user.echo", args: { q: "x" } });
    expect(ran.isError, ran.text).toBe(false);
    expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(asked.map((a) => [a.toolId, a.risk])).toEqual([["user__echo", "network"], ["user__echo", "network"]]);
    const events = await ui.call<BusEvent[]>("conversation.events", { conversationId: ran.conversationId });
    const results = events.filter((e) => e.type === "tool.result");
    expect(results).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(KEY);
    expect(JSON.stringify(results[0]!.payload)).toContain(MASK);
    ui.ws.close();
    cli.ws.close();
  }, 20_000);
});
