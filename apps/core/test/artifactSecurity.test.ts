/**
 * Security tests for artifacts by a second agent (roadmap/e-artifacts.md, E.5 and task A12).
 * Written from the threat model (5.2–5.8) as attacks; each test says what must refuse it.
 *
 * - Config guards: the app window's CSP and the Tauri capabilities.
 * - Header guards: the shell's CSP allows no network source; the route answers only its two paths,
 *   never takes a foreign origin from the Host header and never returns data.
 * - Scopes: a phone cannot delete; the CLI token cannot list, read or delete, also not through tools.
 * - Secrets: text that holds a key is refused, in every place a key can come in.
 * - Delete: after Delete the text is not in the database file.
 *
 * The attacks inside the frame run in a real browser: artifactSecurity.chromium.test.ts.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARTIFACT_FRAME_ROUTE, DEVICE_NEVER_METHODS, DEVICE_SCOPES, deviceMayCall, type Actor, type ArtifactResults, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS } from "../src/api/server.js";
import { ArtifactError } from "../src/artifacts/service.js";
import { artifactContentCsp, artifactFrameCsp, originFromRequest } from "../src/artifacts/framePage.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const MODEL: Actor = { kind: "model", id: "p:test-model", label: "test-model" };
const MARKER = "T3-A12-UNIQUE-MARKER-7f3c9a";
const TAURI = fileURLToPath(new URL("../../desktop/src-tauri/", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/artifacts/", import.meta.url));

// ---- CSP parsing -----------------------------------------------------------------------------

/** Directive name → its source list (lower-cased names, sources as written). */
function parseCsp(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (!name) continue;
    expect(out.has(name.toLowerCase()), `directive ${name} given twice`).toBe(false);
    out.set(name.toLowerCase(), sources);
  }
  return out;
}

/** Keywords that are not a place to load from. */
const KEYWORDS = new Set(["'none'", "'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", "'strict-dynamic'", "'unsafe-hashes'", "'report-sample'"]);
/** Fetch directives: every one of them is a way for data to leave. */
const FETCH_DIRECTIVES = ["default-src", "script-src", "script-src-elem", "script-src-attr", "style-src", "style-src-elem", "style-src-attr", "img-src", "font-src", "media-src", "connect-src", "frame-src", "child-src", "worker-src", "object-src", "manifest-src", "prefetch-src", "fenced-frame-src", "base-uri", "form-action"];

/** Sources in a fetch directive that name a place on the network (host, scheme or wildcard). */
function networkSources(sources: string[]): string[] {
  return sources.filter((s) => !KEYWORDS.has(s.toLowerCase()) && s !== "data:" && s !== "blob:" && !/^'(?:nonce|sha256|sha384|sha512)-/.test(s));
}

// ---- Config guards (A12 build item 1) -------------------------------------------------------

describe("config guards: tauri.conf.json and the capabilities", () => {
  const conf = JSON.parse(readFileSync(join(TAURI, "tauri.conf.json"), "utf8"));
  const csp = parseCsp(conf.app.security.csp as string);

  it("the app's script-src has no 'unsafe-inline', no 'unsafe-eval' and no network host", () => {
    const script = csp.get("script-src") ?? csp.get("default-src")!;
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(script).not.toContain("'unsafe-hashes'");
    expect(networkSources(script)).toEqual([]);
    // The attribute variants would bring back inline handlers.
    expect(csp.has("script-src-attr")).toBe(false);
    expect(csp.has("script-src-elem")).toBe(false);
  });

  it("the app's frame-src has no blob:, data:, wildcard host or bare scheme; only loopback", () => {
    const frame = csp.get("frame-src")!;
    expect(frame).toBeDefined();
    for (const s of frame) {
      expect(s, s).not.toMatch(/^(?:blob:|data:|filesystem:|\*|https?:|ws:|wss:)$/i);
      expect(s, s).not.toMatch(/^\*|:\/\/\*/); // no *.host or scheme://*
      expect(s, s).toMatch(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::(?:\d+|\*))?\/?$/);
    }
    // child-src is the fall-back of frame-src; it must not widen it either.
    for (const s of csp.get("child-src") ?? []) expect(s).not.toMatch(/^(?:blob:|data:|\*)$/);
  });

  it("no capability file has a remote block or names a window other than main and the mini chat windows", () => {
    const dir = join(TAURI, "capabilities");
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    const hasRemote = (v: unknown): boolean =>
      !!v && typeof v === "object" && (Object.keys(v).some((k) => k.toLowerCase() === "remote") || Object.values(v).some(hasRemote));
    for (const f of files) {
      const cap = JSON.parse(readFileSync(join(dir, f), "utf8"));
      expect(hasRemote(cap), `${f} has a remote block`).toBe(false);
      expect(cap.webviews, f).toBeUndefined();
      if (f === "mini.json") {
        // The mini chat windows (mini.rs, labels mini-<chat id>) may only drag themselves:
        // no close, dialog or any other window permission.
        expect(cap.windows, f).toEqual(["mini-*"]);
        expect(cap.permissions, f).toEqual(["core:default", "core:window:allow-start-dragging"]);
      } else {
        expect(cap.windows ?? [], f).toEqual(["main"]);
      }
    }
  });

  it("the app defines one window, main", () => {
    expect((conf.app.windows as { label: string }[]).map((w) => w.label)).toEqual(["main"]);
  });
});

// ---- Header guards (A12 build item 2) -------------------------------------------------------

describe("header guards: the shell's CSP", () => {
  const ORIGIN = "http://127.0.0.1:41234";
  const csp = parseCsp(artifactFrameCsp(ORIGIN));

  it("allows no network source in any fetch directive, except the shell's own script path", () => {
    for (const d of FETCH_DIRECTIVES) {
      const sources = csp.get(d);
      if (!sources) continue;
      const net = networkSources(sources);
      if (d === "script-src") expect(net, d).toEqual([`${ORIGIN}${ARTIFACT_FRAME_ROUTE}/`]);
      else expect(net, d).toEqual([]);
    }
  });

  it("denies by default, and the risky directives are exactly 'none'", () => {
    expect(csp.get("default-src")).toEqual(["'none'"]);
    for (const d of ["connect-src", "frame-src", "child-src", "worker-src", "object-src", "base-uri", "form-action"]) expect(csp.get(d), d).toEqual(["'none'"]);
    expect(csp.get("script-src")).not.toContain("'unsafe-eval'");
    expect(csp.get("script-src")).not.toContain("'strict-dynamic'");
    expect(csp.get("script-src")).not.toContain("'self'"); // the origin is opaque; 'self' would mean nothing good
  });

  it("is a sandbox with allow-scripts only, so the shell has an opaque origin even if framed without the attribute", () => {
    expect(csp.get("sandbox")).toEqual(["allow-scripts"]);
  });

  it("can be framed only by the app's own origins", () => {
    const fa = csp.get("frame-ancestors")!;
    for (const s of fa) expect(s, s).toMatch(/^(?:'self'|tauri:\/\/localhost|https?:\/\/tauri\.localhost|http:\/\/(?:127\.0\.0\.1|localhost):\*)$/);
  });

  it("the content frame's meta CSP has no network source at all, with scripts on or off", () => {
    for (const scripts of [true, false]) {
      const c = parseCsp(artifactContentCsp(scripts));
      for (const [d, sources] of c) if (FETCH_DIRECTIVES.includes(d)) expect(networkSources(sources), `${d} scripts=${scripts}`).toEqual([]);
      expect(c.get("script-src")).toEqual(scripts ? ["'unsafe-inline'"] : ["'none'"]);
    }
  });

  it("refuses an origin that would put more than an origin into the CSP", () => {
    for (const bad of ["http://127.0.0.1:1 'unsafe-eval'", "http://127.0.0.1:1; script-src *", "javascript:alert(1)", "http://u:p@127.0.0.1:1", "http://127.0.0.1:1/x", "http://127.0.0.1:1?q", "*", "data:"]) {
      expect(() => artifactFrameCsp(bad), bad).toThrow();
    }
  });

  it("takes from the Host header only a plain host and port", () => {
    const req = (host: string) => ({ headers: { host }, socket: {} }) as never;
    for (const bad of ["127.0.0.1:1 'unsafe-eval'", "127.0.0.1:1;script-src *", "evil.example/x", "u@evil.example", "127.0.0.1:99999", "", "*", "127.0.0.1:1\tx"]) {
      expect(originFromRequest(req(bad)), JSON.stringify(bad)).toBeUndefined();
    }
    expect(originFromRequest(req("127.0.0.1:8080"))).toBe("http://127.0.0.1:8080");
  });
});

// ---- A running Core --------------------------------------------------------------------------

let core: Core | undefined;
let dirs: string[] = [];
afterEach(async () => {
  await core?.close();
  core = undefined;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

/** A Core with one chat and one html artifact. With `dataDir`, the database is a file there. */
async function boot(dataDir?: string) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore(
    { ...loadConfig({}), uiDir: undefined, port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: dataDir ?? ":memory:" },
    { ...(dataDir ? {} : { db: ":memory:" as const }), providers, tools: new ToolHost(), artifactTools: true },
  );
  const project = core.store.createProject("P");
  const conv = core.store.createConversation("C", project.id);
  const made = core.artifacts.create(conv.id, { title: "Door report", type: "html", text: `<p>${MARKER}</p>` }, { author: MODEL });
  return { c: core, project, conv, id: made.artifact.id };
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
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

function http(port: number, path: string, method = "GET", headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method, headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function pairDevice(c: Core, ui: ReturnType<typeof connect>, scopes: string[]) {
  const { code } = (await ui.call("devices.pairStart")) as { code: string };
  const paired = await http(c.port, "/api/pair", "POST", {}, { code, name: "Phone" });
  const { token, device } = JSON.parse(paired.body) as { token: string; device: { id: string } };
  await ui.call("devices.update", { id: device.id, scopes });
  const t = await http(c.port, "/api/ticket", "POST", { authorization: `Bearer ${token}` });
  const { ticket } = JSON.parse(t.body) as { ticket: string };
  const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
  await dev.open;
  return { dev, token };
}

describe("the frame route (5.3)", () => {
  it("answers only its two paths; look-alike and traversal paths get no page and no data", async () => {
    const { c } = await boot();
    const page = await http(c.port, ARTIFACT_FRAME_ROUTE);
    expect(page.status).toBe(200);
    for (const p of [
      `${ARTIFACT_FRAME_ROUTE}/../api/rpc`, `${ARTIFACT_FRAME_ROUTE}/%2e%2e/api/rpc`, `${ARTIFACT_FRAME_ROUTE}/..%2fapi%2frpc`,
      `${ARTIFACT_FRAME_ROUTE}/shell.js/`, `${ARTIFACT_FRAME_ROUTE}/shell.js/..`, `${ARTIFACT_FRAME_ROUTE}%2fshell.js`, `${ARTIFACT_FRAME_ROUTE}/x?token=ui-token`,
      `${ARTIFACT_FRAME_ROUTE}/canary`, `${ARTIFACT_FRAME_ROUTE}x`, `/ARTIFACT-FRAME`,
    ]) {
      const r = await http(c.port, p);
      expect(r.body, p).not.toContain(MARKER);
      expect(r.body, p).not.toContain("ui-token");
      if (r.status === 200) {
        // Only the page or the script, with the full CSP.
        expect([page.body, (await http(c.port, `${ARTIFACT_FRAME_ROUTE}/shell.js`)).body], p).toContain(r.body);
        expect(r.headers["content-security-policy"], p).toBe(page.headers["content-security-policy"]);
      }
    }
  });

  it("every answer under the route carries a CSP with sandbox, also errors", async () => {
    const { c } = await boot();
    for (const [p, m] of [[`${ARTIFACT_FRAME_ROUTE}/nope`, "GET"], [ARTIFACT_FRAME_ROUTE, "POST"], [ARTIFACT_FRAME_ROUTE, "PUT"], [ARTIFACT_FRAME_ROUTE, "HEAD"], [`${ARTIFACT_FRAME_ROUTE}/shell.js`, "OPTIONS"]] as const) {
      const r = await http(c.port, p, m);
      const csp = String(r.headers["content-security-policy"] ?? "");
      expect(csp, `${m} ${p}`).toMatch(/default-src 'none'/);
      expect(csp, `${m} ${p}`).toMatch(/(?:^|; )sandbox(?: allow-scripts)?(?:;|$)/);
      expect(r.headers["x-content-type-options"], `${m} ${p}`).toBe("nosniff");
      expect(r.headers["referrer-policy"], `${m} ${p}`).toBe("no-referrer");
    }
  });

  it("never names a foreign host in script-src, whatever the Host header says", async () => {
    const { c } = await boot();
    for (const host of [`evil.example:${c.port}`, `127.0.0.1:${c.port}@evil.example`, `127.0.0.1:${c.port} evil.example`, `127.0.0.1:${c.port}/x`, `evil.example`, `127.0.0.1.evil.example:${c.port}`, `localhost:${c.port}`, `[::1]:${c.port}`]) {
      const r = await http(c.port, ARTIFACT_FRAME_ROUTE, "GET", { host });
      if (r.status !== 200) continue;
      const script = parseCsp(String(r.headers["content-security-policy"])).get("script-src")!;
      for (const s of networkSources(script)) expect(s, host).toMatch(new RegExp(`^http://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${c.port}${ARTIFACT_FRAME_ROUTE}/$`));
    }
  });
});

// ---- Device scopes and the CLI token (5.8) ---------------------------------------------------

describe("device scopes: a phone cannot delete, the CLI cannot read", () => {
  it("a phone with every scope still cannot delete, and the text stays", async () => {
    const { c, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const { dev } = await pairDevice(c, ui, [...DEVICE_SCOPES]);
    await expect(dev.call("artifact.delete", { id })).rejects.toMatchObject({ code: "forbidden" });
    // Not through a tool either: tools.call is not a device method.
    await expect(dev.call("tools.call", { toolId: "artifacts.read", args: { id } })).rejects.toMatchObject({ code: "forbidden" });
    expect(c.artifacts.get(id).text).toContain(MARKER);
    expect(c.artifacts.get(id).artifact.deletedAt).toBeUndefined();
    dev.ws.close();
    ui.ws.close();
  });

  it("a phone token cannot reach the RPCs over plain HTTP with its bearer token", async () => {
    const { c, id } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const { dev, token } = await pairDevice(c, ui, [...DEVICE_SCOPES]);
    // The device token is for /api/ticket only; a WebSocket with it as a UI token is refused.
    const bad = new WebSocket(`ws://127.0.0.1:${c.port}/ws?token=${token}`);
    const refused = await new Promise<boolean>((resolve) => {
      bad.once("open", () => resolve(false));
      bad.once("error", () => resolve(true));
      bad.once("close", () => resolve(true));
    });
    expect(refused).toBe(true);
    bad.close();
    expect(c.artifacts.get(id).artifact.deletedAt).toBeUndefined();
    dev.ws.close();
    ui.ws.close();
  });

  it("the never-list wins over any scope set", () => {
    expect(DEVICE_NEVER_METHODS).toContain("artifact.delete");
    for (const scopes of [["read"], ["approve"], ["send"], [...DEVICE_SCOPES]] as const) expect(deviceMayCall(scopes, "artifact.delete")).toBe(false);
    expect([...CLI_METHODS].some((m) => m.startsWith("artifact."))).toBe(false);
  });

  it("the CLI token cannot list, read or delete, by RPC or through tools.call into another chat", async () => {
    const { c, conv, id } = await boot();
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const [m, p] of [["artifact.list", { conversationId: conv.id }], ["artifact.get", { id }], ["artifact.get", { id, version: 1 }], ["artifact.delete", { id }]] as const) {
      await expect(cli.call(m, p), m).rejects.toMatchObject({ code: "forbidden" });
    }
    // tools.call naming the chat: the CLI may only work in its own "Agent CLI" chat.
    for (const toolId of ["artifacts.read", "artifacts.list", "artifacts.update"]) {
      await expect(cli.call("tools.call", { toolId, conversationId: conv.id, args: { id, text: "x" } }), toolId).rejects.toMatchObject({ code: "forbidden" });
    }
    // tools.call in its own chat with the id of another chat's artifact: "not found", no text.
    const read = (await cli.call("tools.call", { toolId: "artifacts.read", args: { id } })) as { text: string; isError: boolean };
    expect(read.text).not.toContain(MARKER);
    const upd = (await cli.call("tools.call", { toolId: "artifacts.update", args: { id, text: "<p>owned</p>" } })) as { text: string; isError: boolean };
    expect(upd.text).not.toMatch(/Updated/);
    expect(c.artifacts.get(id)).toMatchObject({ version: 1 });
    expect(c.artifacts.get(id).text).toContain(MARKER);
    cli.ws.close();
  });

  it("an agent's tools reach only the artifacts of its own chat", async () => {
    const { c, project, id } = await boot();
    const other = c.store.createConversation("Other", project.id);
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    for (const [toolId, args] of [["artifacts.read", { id }], ["artifacts.update", { id, text: "<p>x</p>" }], ["artifacts.update", { id, replace: [{ old: MARKER, new: "gone" }] }]] as const) {
      const r = (await ui.call("tools.call", { toolId, conversationId: other.id, args })) as { text: string; isError: boolean };
      expect(r.isError, toolId).toBe(true);
      expect(r.text, toolId).not.toContain(MARKER);
    }
    const list = (await ui.call("tools.call", { toolId: "artifacts.list", conversationId: other.id, args: {} })) as { text: string };
    expect(list.text).not.toContain(id);
    expect(c.artifacts.get(id).text).toContain(MARKER);
    ui.ws.close();
  });
});

// ---- Secrets in artifact text (E.3.2) -----------------------------------------------------------

describe("secrets in artifact text are refused", () => {
  // Built from parts so this file holds no key-shaped literal.
  const KEYS: Record<string, string> = {
    anthropic: ["sk", "ant", "api03", "A".repeat(40)].join("-"),
    openai: `sk-${"proj"}-${"b".repeat(40)}`,
    aws: `AKIA${"Q".repeat(16)}`,
    google: `AIza${"c".repeat(35)}`,
    github: `ghp_${"d".repeat(36)}`,
    slack: `xoxb-${"1".repeat(12)}-${"e".repeat(24)}`,
    pem: `-----BEGIN ${"RSA PRIVATE"} KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----`,
    bearer: `Authorization: Bearer ${"f".repeat(32)}`,
    jwt: `eyJ${"g".repeat(20)}.${"h".repeat(20)}.${"i".repeat(20)}`,
    password: `password = ${"hunter2".repeat(2)}`,
  };

  it.each(Object.entries(KEYS))("create refuses %s in the text of every type, in markup, script, CSV and code", async (_name, key) => {
    const { c, conv } = await boot();
    const texts: [string, string][] = [
      ["markdown", `# Report\n\nUse ${key} to log in.`],
      ["html", `<script>const k = "${key}";</script>`],
      ["html", `<div data-k="${key}"></div>`],
      ["csv", `name,value\nkey,${key}`],
      ["svg", `<svg xmlns="http://www.w3.org/2000/svg"><text>${key}</text></svg>`],
      ["code", `KEY = "${key}"`],
    ];
    for (const [type, text] of texts) {
      expect(() => c.artifacts.create(conv.id, { title: "t", type, text, ...(type === "code" ? { language: "python" } : {}) }, { author: MODEL }), `${type}`).toThrow(ArtifactError);
    }
    // Nothing was stored for the refused ones: only the artifact boot() made.
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
  });

  it("refuses a key in the title, and the error text does not repeat the key", async () => {
    const { c, conv } = await boot();
    try {
      c.artifacts.create(conv.id, { title: `Keys ${KEYS.github}`, type: "markdown", text: "x" }, { author: MODEL });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ArtifactError);
      expect((e as ArtifactError).code).toBe("credential");
      expect((e as Error).message).not.toContain(KEYS.github);
    }
  });

  it("update refuses a key in full text, in a new title, and one put together by replace edits", async () => {
    const { c, conv, id } = await boot();
    const half = KEYS.github!.slice(0, 20);
    const rest = KEYS.github!.slice(20);
    // v2: one half of the key alone is not a key.
    c.artifacts.update(conv.id, { id, text: `<p>${MARKER}</p><p>${half}|</p>` }, { author: MODEL });
    expect(() => c.artifacts.update(conv.id, { id, text: `<p>${KEYS.aws}</p>` }, { author: MODEL })).toThrow(/key/);
    expect(() => c.artifacts.update(conv.id, { id, title: KEYS.slack, replace: [{ old: MARKER, new: `${MARKER}!` }] }, { author: MODEL })).toThrow(/key/);
    expect(() => c.artifacts.update(conv.id, { id, replace: [{ old: `${half}|`, new: `${half}${rest}` }] }, { author: MODEL })).toThrow(/key/);
    expect(c.artifacts.get(id).version).toBe(2);
    expect(c.artifacts.get(id).text).not.toContain(KEYS.github);
  });

  it("refuses a key split by invisible characters (zero-width space, soft hyphen, word joiner)", async () => {
    const { c, conv } = await boot();
    for (const ch of ["​", "­", "⁠", "﻿"]) {
      const hidden = `${KEYS.github!.slice(0, 10)}${ch}${KEYS.github!.slice(10)}`;
      expect(() => c.artifacts.create(conv.id, { title: "t", type: "html", text: `<p>${hidden}</p>` }, { author: MODEL }), JSON.stringify(ch)).toThrow(ArtifactError);
    }
  });

  it("the artifacts tool refuses too, and the model sees why", async () => {
    const { c, conv } = await boot();
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const r = (await ui.call("tools.call", { toolId: "artifacts.create", conversationId: conv.id, args: { title: "t", type: "markdown", text: `k ${KEYS.anthropic}` } })) as { text: string; isError: boolean };
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Refused/);
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
    ui.ws.close();
  });
});

// ---- Delete: the text is gone (5.1, 4.x) --------------------------------------------------------

/** Every file of the database (harness.db, -wal, -shm) as one buffer. */
function dbBytes(dir: string): Buffer {
  return Buffer.concat(readdirSync(dir).filter((f) => f.startsWith("harness.db")).map((f) => readFileSync(join(dir, f))));
}

describe("delete: after Delete the text is gone", () => {
  it("get, versions and the listing give no text after delete; the event carries none", async () => {
    const { c, conv, id } = await boot();
    c.artifacts.update(conv.id, { id, text: `<p>${MARKER} v2</p>` }, { author: MODEL });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    await ui.call("artifact.delete", { id });
    for (const v of [1, 2]) expect(((await ui.call("artifact.get", { id, version: v })) as ArtifactResults["artifact.get"]).text).toBe("");
    expect(JSON.stringify(await ui.call("artifact.list", { conversationId: conv.id }))).not.toContain(MARKER);
    // The agent's read tool says it is gone and shows nothing; an update is refused.
    const read = (await ui.call("tools.call", { toolId: "artifacts.read", conversationId: conv.id, args: { id } })) as { text: string; isError: boolean };
    expect(read.isError).toBe(true);
    expect(read.text).not.toContain(MARKER);
    const upd = (await ui.call("tools.call", { toolId: "artifacts.update", conversationId: conv.id, args: { id, text: "<p>back</p>" } })) as { isError: boolean };
    expect(upd.isError).toBe(true);
    for (const e of c.store.events(conv.id, 0, ["artifact.created", "artifact.updated", "artifact.deleted"])) expect(JSON.stringify(e.payload)).not.toContain(MARKER);
    ui.ws.close();
  });

  it("the database files hold no copy of an artifact's text after delete (made by the service)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-a12-"));
    dirs.push(dir);
    const { c, conv, id } = await boot(dir);
    c.artifacts.update(conv.id, { id, text: `<p>${MARKER} v2</p>` }, { author: MODEL });
    expect(dbBytes(dir).includes(MARKER)).toBe(true); // control: the text is in the files before
    c.artifacts.remove(id, { author: { kind: "user", id: "user" } });
    await c.close();
    core = undefined;
    expect(dbBytes(dir).includes(MARKER)).toBe(false);
  });

  // A20: Delete scrubs the text from the args of the artifacts.create / update tool.call events, also
  // for a call made through tools.call (CLI, an external agent). The artifact boot() made keeps
  // MARKER, so this one has its own text.
  it("the database files hold no copy of the text after delete when an agent made it with the tool (A20)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-a12-"));
    dirs.push(dir);
    const { c, conv } = await boot(dir);
    const TOOL_MARKER = "T3-A20-TOOL-MARKER-41d2e8";
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const made = (await ui.call("tools.call", { toolId: "artifacts.create", conversationId: conv.id, args: { title: "Tool made", type: "markdown", text: `tool ${TOOL_MARKER}` } })) as { text: string };
    const id = /art_[0-9A-Z]{26}/.exec(made.text)![0];
    await ui.call("artifact.delete", { id });
    expect(JSON.stringify(c.store.events(conv.id, 0))).not.toContain(TOOL_MARKER);
    ui.ws.close();
    await c.close();
    core = undefined;
    expect(dbBytes(dir).includes(TOOL_MARKER)).toBe(false);
    // The other artifact was not deleted: its text is still there (control).
    expect(dbBytes(dir).includes(MARKER)).toBe(true);
  });
});

// ---- The attack fixtures (A12 build item 4) -------------------------------------------------------

describe("attack artifacts (fixtures for the Chromium test and the A13 probe)", () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".html"));

  it("there are at least 20, each with a header naming its row, type, switch and attack", () => {
    expect(files.length).toBeGreaterThanOrEqual(20);
    for (const f of files) {
      const text = readFileSync(join(FIXTURES, f), "utf8");
      const m = /^<!-- t3-attack (\{.*\}) -->\n/.exec(text);
      expect(m, f).not.toBeNull();
      const meta = JSON.parse(m![1]!) as Record<string, unknown>;
      expect(["markdown", "svg", "html"], f).toContain(meta.type);
      expect(typeof meta.scripts, f).toBe("boolean");
      expect(String(meta.row).length, f).toBeGreaterThan(3);
      expect(String(meta.attack).length, f).toBeGreaterThan(3);
      // Scripts only ever run for html.
      if (meta.type !== "html") expect(meta.scripts, f).toBe(false);
    }
  });

  it("cover every row of E.5.6 that a page can try", () => {
    const rows = files.map((f) => JSON.parse(/^<!-- t3-attack (\{.*\}) -->/.exec(readFileSync(join(FIXTURES, f), "utf8"))![1]!).row as string).join("\n");
    for (const r of [/Core token|calls the Core/, /image, font, CSS/, /window\.open/, /form/, /navigat|link, redirect/, /prompt\(\)/, /WebRTC/, /Messages/]) expect(rows).toMatch(r);
  });
});
