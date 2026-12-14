/**
 * Builder tools (HTTP and script): templates and escaping, keys masked, limits, blocked
 * destinations, the clean environment of scripts, permissions, persistence and the API scopes.
 * HTTP tools talk to a local node http server; script tools use the Core's own Node, so no Python
 * is needed.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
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
import { canonicalIp, isThisPc, isThisPcAddress } from "../src/tools/userToolRun.js";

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
      if (path === "/hop") return (res.statusCode = Number(new URL(req.url ?? "", "http://x").searchParams.get("code") ?? 302)), res.setHeader("location", String(new URL(req.url ?? "", "http://x").searchParams.get("to"))), res.end();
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

  it("runs a Node script in a fresh temporary folder with JSON on stdin and only its own environment", async () => {
    process.env.T3_PARENT_ONLY = "parent-secret-value";
    try {
      const s = store();
      s.setSecret("calc", "TOKEN", "tok-abcdefgh-123");
      const code = `
        const input = JSON.parse((await import("node:fs")).readFileSync(0, "utf8"));
        console.log(JSON.stringify({ sum: input.a + input.b, cwd: process.cwd(), tmp: process.env.TMPDIR ?? process.env.TEMP, token: process.env.TOKEN, mode: process.env.MODE, leaked: process.env.T3_PARENT_ONLY ?? null }));
      `;
      const r = await s.test(script(code, { secrets: ["TOKEN"], env: { MODE: "fast" } }), { a: 2, b: 3 });
      expect(r.ok, `${r.output}\n${r.script?.stderr}`).toBe(true);
      const out = JSON.parse(r.output) as Record<string, unknown>;
      expect(out).toMatchObject({ sum: 5, mode: "fast", token: "tok-abcdefgh-123", leaked: null });
      // Its own folder, not the project folder; TEMP is inside it, and all of it is gone after the run.
      expect(String(out.cwd)).toMatch(/t3-tool-/);
      expect(String(out.cwd)).not.toBe(folder);
      expect(String(out.tmp)).toBe(join(String(out.cwd), "tmp"));
      expect(existsSync(String(out.cwd))).toBe(false);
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

  it("kills the script and the processes it started at the time limit", async () => {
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

  it("stops when the run is stopped, and runs without a project folder when an agent calls it", async () => {
    const s = store();
    s.save(script("setInterval(() => {}, 1000);"));
    const ac = new AbortController();
    const host = new ToolHost();
    s.attach(host);
    const p = host.call("user__calc", {}, { conversationId: "c", rootFolder: folder, signal: ac.signal });
    await sleep(300);
    ac.abort();
    expect(await p).toMatchObject({ isError: true, text: "Stopped" });
    s.save(script("console.log('fine')"));
    expect(await host.call("user__calc", {}, { conversationId: "c", rootFolder: null })).toMatchObject({ isError: false, text: "fine" });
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
    // Ask (an IT policy cap now; a user picks Accept edits or Auto).
    const perms = new PermissionEngine({ policy: { maxMode: "ask" } });
    const decide = (id: string) => {
      const t = list.find((x) => x.id === id)!;
      return perms.decide({ toolId: t.id, server: t.server, name: t.name, risk: t.risk, conversationId: "c1", inProject: true }).decision;
    };
    expect(decide("user__echo")).toBe("ask");
    expect(decide("user__calc")).toBe("ask");
    perms.addRule({ effect: "allow", scope: "global", tool: "user__calc" });
    expect(decide("user__calc")).toBe("allow");
    // Accept edits still asks before network and execute tools.
    perms.setPolicy({});
    perms.setMode("accept-edits");
    expect(decide("user__echo")).toBe("ask");
    // Auto has no exceptions: network and execute run too.
    perms.setMode("auto");
    expect(decide("user__echo")).toBe("allow");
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
    // Accept edits: a network tool asks (Auto, the default, would ask the CLI nothing).
    await ui.call("permissions.setMode", { mode: "accept-edits" });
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

describe("Builder HTTP tools: redirects, this PC and DNS", () => {
  /** A second server (another origin) that records what reached it. */
  const other = async () => {
    const got: IncomingMessage["headers"][] = [];
    const srv = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        got.push(req.headers);
        res.end("ok");
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    return { got, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close() };
  };
  const keyed = { headers: { Authorization: "Bearer {{secret.API_KEY}}", "X-Api-Key": "{{secret.API_KEY}}", Cookie: "session=abc", "X-Plain": "kept" }, secrets: ["API_KEY"] };

  it("a redirect to another origin drops Authorization, Cookie and every header with a key; same origin keeps them", async () => {
    const o = await other();
    try {
      const s = store();
      s.setSecret("echo", "API_KEY", KEY);
      const r = await s.test(http({ url: `${base}/hop?to=${encodeURIComponent(`${o.url}/landing`)}`, ...keyed }), {});
      expect(r.ok, r.output).toBe(true);
      const h = o.got.at(-1)!;
      expect(h.authorization).toBeUndefined();
      expect(h["x-api-key"]).toBeUndefined();
      expect(h.cookie).toBeUndefined();
      expect(h["x-plain"]).toBe("kept");
      expect(JSON.stringify(o.got)).not.toContain(KEY);
      // The request shown in the Builder is still the one the user wrote.
      expect(r.http?.request.headers.Cookie).toBe("session=abc");
      // Same origin: the headers stay.
      const same = await s.test(http({ url: `${base}/hop?to=${encodeURIComponent("/echo")}`, ...keyed }), {});
      expect(same.ok, same.output).toBe(true);
      expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
      expect(seen.at(-1)!.headers.cookie).toBe("session=abc");
    } finally {
      o.close();
    }
  });

  it("a body that holds a key is never sent on to another origin (307 keeps the body)", async () => {
    const o = await other();
    try {
      const s = store();
      s.setSecret("echo", "API_KEY", KEY);
      const r = await s.test(http({ method: "POST", url: `${base}/hop?code=307&to=${encodeURIComponent(`${o.url}/x`)}`, body: '{"key": "{{secret.API_KEY}}"}', secrets: ["API_KEY"] }), {});
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/another site .* body holds a key/) });
      expect(o.got).toHaveLength(0);
      // Without a key in the body, a 307 to another origin goes on with its body.
      const plain = await s.test(http({ method: "POST", url: `${base}/hop?code=307&to=${encodeURIComponent(`${o.url}/x`)}`, body: '{"q": 1}' }), {});
      expect(plain.ok, plain.output).toBe(true);
      expect(o.got).toHaveLength(1);
    } finally {
      o.close();
    }
  });

  it("knows this PC in every spelling: IPv4-mapped IPv6, long ::1, 127/8, 0.0.0.0, localhost names", () => {
    expect(canonicalIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(canonicalIp("[::ffff:7f00:1]")).toBe("127.0.0.1");
    expect(canonicalIp("0:0:0:0:0:0:0:1")).toBe("::1");
    expect(canonicalIp("example.com")).toBeUndefined();
    for (const a of ["::ffff:7f00:1", "[::ffff:127.0.0.1]", "0:0:0:0:0:0:0:1", "[0::1]", "127.1.2.3", "0.0.0.0", "::", "::ffff:0.0.0.0"]) expect(isThisPcAddress(a), a).toBe(true);
    for (const a of ["8.8.8.8", "::ffff:8.8.8.8", "2001:db8::1"]) expect(isThisPcAddress(a), a).toBe(false);
    for (const h of ["localhost", "LOCALHOST.", "api.localhost", "[::ffff:7f00:1]"]) expect(isThisPc(h), h).toBe(true);
  });

  it("refuses an IPv4-mapped address and a DNS name that resolves to this PC, also after a redirect", async () => {
    const port = Number(new URL(base).port);
    const lookup = async (host: string) => (host === "localtest.me" ? ["::ffff:127.0.0.1"] : host === "mixed.example" ? ["93.184.215.14", "127.0.0.1"] : ["93.184.215.14"]);
    const s = store({ blockedPorts: () => [port], lookup });
    const before = seen.length;
    for (const url of [`http://[::ffff:127.0.0.1]:${port}/echo`, `http://[0:0:0:0:0:0:0:1]:${port}/echo`, `http://localtest.me:${port}/echo`, `http://mixed.example:${port}/echo`]) {
      expect(await s.test(http({ url }), {}), url).toMatchObject({ ok: false, error: expect.stringMatching(/T3Lab Harness itself/) });
    }
    const o = createServer((_req, res) => ((res.statusCode = 302), res.setHeader("location", `http://localtest.me:${port}/echo`), res.end()));
    await new Promise<void>((r) => o.listen(0, "127.0.0.1", r));
    try {
      const hop = await s.test(http({ url: `http://127.0.0.1:${(o.address() as AddressInfo).port}/start` }), {});
      expect(hop).toMatchObject({ ok: false, error: expect.stringMatching(/T3Lab Harness itself/) });
    } finally {
      o.close();
    }
    expect(seen.length).toBe(before);
  });

  it("connects only to the address it checked (pinned), whatever the system resolver says", async () => {
    let asked = 0;
    const s = store({ lookup: async () => (asked++, ["127.0.0.1"]) });
    const port = new URL(base).port;
    const r = await s.test(http({ url: `http://api.example.invalid:${port}/echo` }), {});
    expect(r.ok, r.output).toBe(true);
    expect(asked).toBe(1);
    expect(seen.at(-1)!.headers.host).toBe(`api.example.invalid:${port}`);
    const none = await store({ lookup: async () => [] }).test(http({ url: `http://nowhere.invalid:${port}/echo` }), {});
    expect(none).toMatchObject({ ok: false, error: expect.stringMatching(/Cannot find the address of nowhere.invalid/) });
  });
});

describe("Builder tool keys and the store (review fixes)", () => {
  it("Forget key also forgets the key the Shell passed at start, until a new key is set; so does Delete", async () => {
    const s = store({ secrets: envSecrets({ T3_TOOL_KEY_ECHO__API_KEY: KEY }) });
    const tool = http({ headers: { Authorization: "Bearer {{secret.API_KEY}}" }, secrets: ["API_KEY"] });
    s.save(tool);
    expect((await s.test(tool, {})).ok).toBe(true);
    expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
    s.setSecret("echo", "API_KEY", null);
    expect(s.list().tools[0]!.secretsSet).toEqual({ API_KEY: false });
    expect(await s.test(tool, {})).toMatchObject({ ok: false, error: expect.stringMatching(/key API_KEY is not set/) });
    s.setSecret("echo", "API_KEY", "sk-new-key-0987654321");
    expect((await s.test(tool, {})).ok).toBe(true);
    expect(seen.at(-1)!.headers.authorization).toBe("Bearer sk-new-key-0987654321");

    const t = store({ secrets: envSecrets({ T3_TOOL_KEY_ECHO__API_KEY: KEY }) });
    t.save(tool);
    t.remove("echo");
    t.save(tool);
    expect(t.list().tools[0]!.secretsSet).toEqual({ API_KEY: false });
  });

  it("a new tool never replaces a saved one with the same id; an edit does", () => {
    const s = store({ secrets: envSecrets({ T3_TOOL_KEY_ECHO__API_KEY: KEY }) });
    s.save(http({ secrets: ["API_KEY"] }), { create: true });
    expect(() => s.save(http({ title: "Echo again", description: "Another tool" }), { create: true })).toThrow(/A tool with the id echo already exists/);
    expect(s.list().tools.map((t) => [t.def.title, t.def.secrets])).toEqual([["Echo", ["API_KEY"]]]);
    s.save(http({ description: "Edited" }));
    expect(s.list().tools.map((t) => t.def.description)).toEqual(["Edited"]);
  });

  it("the masker also learns a key as percent-encoded, form-encoded and JSON-escaped text", async () => {
    const odd = 'sk live/42+x y&z="q"\\end';
    const masker = new SecretMasker();
    const s = store({ onSecret: (v) => masker.add(v), mask: (v) => masker.maskDeep(v) });
    s.setSecret("echo", "K", odd);
    const r = await s.test(http({ method: "POST", url: `${base}/echo?k={{secret.K}}`, bodyType: "form", body: "k={{secret.K}}", secrets: ["K"] }), {});
    expect(r.ok, r.output).toBe(true);
    const text = JSON.stringify(r);
    for (const form of [odd, encodeURIComponent(odd), new URLSearchParams({ k: odd }).toString().slice(2), JSON.stringify(odd).slice(1, -1)]) {
      expect(text, form).not.toContain(form);
      expect(masker.mask(`a ${form} b`), form).toBe(`a ${MASK} b`);
    }
  });

  it("Delete and on / off change nothing when the file cannot be written", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-utool-ro-"));
    const file = join(dir, "user-tools.json");
    const s = store({ file });
    s.save(http());
    s.save(script("console.log(1)"));
    // A folder where the temporary file goes makes every write fail.
    mkdirSync(`${file}.tmp`);
    expect(() => s.remove("echo")).toThrow();
    expect(() => s.setEnabled("calc", false)).toThrow();
    expect(s.list().tools.map((t) => [t.def.id, t.def.enabled])).toEqual([["echo", true], ["calc", true]]);
    rmSync(`${file}.tmp`, { recursive: true });
    s.setEnabled("calc", false);
    const again = store({ file });
    again.load();
    expect(again.list().tools.map((t) => [t.def.id, t.def.enabled])).toEqual([["echo", true], ["calc", false]]);
  });

  it("a script's own variables and keys cannot replace PATH, HOME, TEMP and the other base variables", () => {
    const s = store();
    expect(() => s.save(script("1", { env: { PATH: "/evil" } }))).toThrow(/env\.PATH: The variable PATH is set by the app/);
    expect(() => s.save(script("1", { env: { Path: "x", SystemRoot: "y" } }))).toThrow(/Path is set by the app.*SystemRoot is set by the app/);
    expect(() => s.save(script("1", { secrets: ["HOME"] }))).toThrow(/secrets\.0: The key HOME is set by the app/);
    expect(() => s.save(script("1", { env: { UV_CACHE_DIR: "x" } }))).toThrow(/UV_CACHE_DIR/);
    expect(s.save(script("1", { env: { MY_PATH: "ok" }, secrets: ["API_TOKEN"] })).def.kind).toBe("script");
    // HTTP tools do not put keys in an environment, so the names are free there.
    expect(s.save(http({ secrets: ["HOME"] })).def.secrets).toEqual(["HOME"]);
  });

  it("a Node script has a heap cap, so a runaway allocation stops instead of filling the PC's memory", async () => {
    const r = await store().test(script("const keep = []; for (;;) keep.push(new Array(1e5).fill(Math.random()));", { timeoutMs: 30_000, sandbox: { memoryMb: 64 } }), {});
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ error: "memory", script: { sandbox: { hit: "memory" } } });
    expect(r.script?.command).toContain("--max-old-space-size=64");
    expect(r.script?.stderr).toMatch(/heap/i);
    // Stopped when Node reports it, not at the time limit (a crash reporter may hold the process).
    expect(r.durationMs).toBeLessThan(25_000);
  }, 40_000);
});
