import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADAPTIVE_CARD_CONTENT_TYPE, DEVICE_NEVER_METHODS, teamsWebhookKeyRef, type ServerMessage, type TeamsMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { buildTeamsMessage } from "../src/api/notifyRpc.js";
import { openDatabase } from "../src/db/database.js";
import { Store } from "../src/bus/store.js";
import { IssueStore } from "../src/issues/store.js";
import { loadConfig } from "../src/config.js";
import { TeamsNotifier } from "../src/notify/teams.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ReportService } from "../src/reports/reports.js";
import { MASK } from "../src/security/masker.js";
import { ToolHost } from "../src/tools/host.js";

const URL_PP = "https://default1234abcd.56.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/0a1b2c3d4e5f/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=S3cr3tSignatureValue_abcdefghijklmnop";
const URL_LOGIC = "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?api-version=2016-06-01&sig=AnotherSecretSig_0123456789";

/** A local HTTP server standing in for Teams; the fake fetch sends every request there. */
interface Fake {
  server: Server;
  port: number;
  got: { path: string; body: string; headers: IncomingMessage["headers"] }[];
  status: number;
  hang?: boolean;
  fetch: typeof fetch;
}

const fakes: Fake[] = [];
let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
  for (const f of fakes.splice(0)) f.server.closeAllConnections(), f.server.close();
});

async function fakeTeams(): Promise<Fake> {
  const f = { got: [], status: 202 } as unknown as Fake;
  f.server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += String(c)));
    req.on("end", () => {
      f.got.push({ path: req.url ?? "", body, headers: req.headers });
      if (f.hang) return;
      if (f.status === 302) res.writeHead(302, { location: "https://evil.example.com/" });
      else res.writeHead(f.status, f.status === 429 ? { "retry-after": "30" } : {});
      res.end();
    });
  });
  await new Promise<void>((r) => f.server.listen(0, "127.0.0.1", () => r()));
  f.port = (f.server.address() as { port: number }).port;
  f.fetch = (input, init) => {
    const u = new URL(String(input));
    return fetch(`http://127.0.0.1:${f.port}${u.pathname}${u.search}`, init);
  };
  fakes.push(f);
  return f;
}

async function boot(o: { fake: Fake; now?: () => number; log?: string[]; dir?: string; secrets?: Record<string, string> }) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, {
    db: ":memory:", providers, tools: new ToolHost(),
    teams: {
      fetch: o.fake.fetch,
      ...(o.now ? { now: o.now } : {}),
      ...(o.log ? { log: (l: string) => void o.log!.push(l) } : {}),
      ...(o.dir ? { file: join(o.dir, "teams.json") } : {}),
      ...(o.secrets ? { secrets: { get: (n: string) => o.secrets![n] } } : {}),
    },
  });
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
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

describe("notify.teams (T23)", () => {
  it("a post sends the Adaptive Card message to the webhook, and the URL is never read back", async () => {
    const fake = await fakeTeams();
    const c = await boot({ fake });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const p = c.store.createProject("Tower A");
    const set = (await ui.call("notify.teams.set", { projectId: p.id, url: URL_PP })) as { ok: boolean; keyRef: string; entry: { host: string } };
    expect(set).toMatchObject({ ok: true, keyRef: teamsWebhookKeyRef(p.id), entry: { host: "default1234abcd.56.environment.api.powerplatform.com" } });
    const status = await ui.call("notify.teams.status");
    expect(status).toMatchObject({ allowed: true, persistence: "memory", webhooks: [{ projectId: p.id, host: "default1234abcd.56.environment.api.powerplatform.com" }] });
    expect(JSON.stringify(status)).not.toContain("sig=");

    const preview = (await ui.call("notify.teams.preview", { projectId: p.id, source: { kind: "issues", id: p.id } })) as { text: string; bytes: number };
    expect(preview.text).toContain("Project issues");
    expect(fake.got).toHaveLength(0);

    // No confirm: refused before anything is sent.
    await expect(ui.call("notify.teams.post", { projectId: p.id, source: { kind: "issues", id: p.id } })).rejects.toMatchObject({ code: "bad_request" });
    expect(fake.got).toHaveLength(0);

    const r = await ui.call("notify.teams.post", { projectId: p.id, source: { kind: "issues", id: p.id }, confirm: true });
    expect(r).toMatchObject({ ok: true, status: 202, host: "default1234abcd.56.environment.api.powerplatform.com" });
    expect(fake.got).toHaveLength(1);
    expect(fake.got[0]!.path).toContain("/powerautomate/automations/direct/workflows/");
    expect(fake.got[0]!.headers["content-type"]).toMatch(/application\/json/);
    const body = JSON.parse(fake.got[0]!.body) as TeamsMessage;
    expect(body).toMatchObject({ type: "message", attachments: [{ contentType: ADAPTIVE_CARD_CONTENT_TYPE, contentUrl: null, content: { type: "AdaptiveCard" } }] });
    ui.ws.close();
  });

  it("refuses a URL on another host, plain http and a retired Office 365 connector URL", async () => {
    const fake = await fakeTeams();
    const c = await boot({ fake });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const p = c.store.createProject("P");
    for (const [url, reason] of [
      ["https://evil.example.com/hook", "host_not_allowed"],
      ["https://logic.azure.com.evil.example.com/x", "host_not_allowed"],
      ["https://user:pw@prod-1.westus.logic.azure.com/x", "host_not_allowed"],
      ["https://prod-1.westus.logic.azure.com:8443/x", "host_not_allowed"],
      ["http://prod-1.westus.logic.azure.com/x", "not_https"],
      ["https://contoso.webhook.office.com/webhookb2/abc", "retired_connector"],
      ["not a url", "bad_url"],
    ] as const) expect(await ui.call("notify.teams.set", { projectId: p.id, url }), url).toEqual({ ok: false, reason });
    expect(await ui.call("notify.teams.set", { projectId: p.id, url: URL_LOGIC })).toMatchObject({ ok: true });
    // A post without a URL for its project.
    const q = c.store.createProject("Q");
    expect(await ui.call("notify.teams.test", { projectId: q.id, confirm: true })).toEqual({ ok: false, reason: "no_url" });
    await expect(ui.call("notify.teams.set", { projectId: "proj_NOPE", url: URL_LOGIC })).rejects.toMatchObject({ code: "not_found" });
    expect(fake.got).toHaveLength(0);
    ui.ws.close();
  });

  it("the policy switch off refuses posts and new URLs", async () => {
    const fake = await fakeTeams();
    const c = await boot({ fake });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const p = c.store.createProject("P");
    await ui.call("notify.teams.set", { projectId: p.id, url: URL_PP });
    await c.policy.update({ teamsPosts: "off" });
    expect(await ui.call("notify.teams.test", { projectId: p.id, confirm: true })).toEqual({ ok: false, reason: "policy" });
    expect(await ui.call("notify.teams.set", { projectId: p.id, url: URL_LOGIC })).toEqual({ ok: false, reason: "policy" });
    expect(((await ui.call("notify.teams.status")) as { allowed: boolean }).allowed).toBe(false);
    // Clearing is still allowed.
    expect(await ui.call("notify.teams.set", { projectId: p.id, url: null })).toMatchObject({ ok: true, entry: null });
    expect(fake.got).toHaveLength(0);
    ui.ws.close();
  });

  it("the URL never appears in events, logs or teams.json: the masker knows it", async () => {
    const fake = await fakeTeams();
    fake.status = 500;
    const log: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), "t3-teams-"));
    const c = await boot({ fake, log, dir });
    const ui = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await ui.open;
    const p = c.store.createProject("P");
    await ui.call("notify.teams.set", { projectId: p.id, url: URL_PP });
    expect(c.masker.mask(`echo ${URL_PP}`)).toBe(`echo ${MASK}`);
    expect(c.masker.maskDeep({ text: URL_PP })).toEqual({ text: MASK });
    expect(await ui.call("notify.teams.test", { projectId: p.id, confirm: true })).toEqual({ ok: false, reason: "http_error", status: 500 });
    expect(log.join("\n")).toContain("HTTP 500");
    expect(log.join("\n")).not.toContain("sig=");
    const saved = readFileSync(join(dir, "teams.json"), "utf8");
    expect(saved).toContain(p.id);
    expect(saved).not.toContain("sig=");
    expect(saved).not.toContain("/workflows/");
    // Nothing about the post was written as an event, and no message the UI got holds the URL.
    expect(JSON.stringify(ui.inbox)).not.toContain("sig=");
    ui.ws.close();
  });

  it("a phone and the CLI may not call it", async () => {
    for (const m of ["notify.teams.status", "notify.teams.set", "notify.teams.preview", "notify.teams.test", "notify.teams.post"] as const) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    const fake = await fakeTeams();
    const c = await boot({ fake });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    await expect(cli.call("notify.teams.status")).rejects.toMatchObject({ code: "forbidden" });
    cli.ws.close();
  });

  it("URLs saved earlier come back from the secret store; one the keychain lost is not set", async () => {
    const fake = await fakeTeams();
    const dir = mkdtempSync(join(tmpdir(), "t3-teams-"));
    writeFileSync(join(dir, "teams.json"), JSON.stringify({ version: 1, webhooks: [{ projectId: "proj_01AAA", host: "x", setAt: "2026-12-01T00:00:00Z" }, { projectId: "proj_01BBB", host: "y", setAt: "2026-12-01T00:00:00Z" }] }));
    const c = await boot({ fake, dir, secrets: { [teamsWebhookKeyRef("proj_01AAA")]: URL_LOGIC } });
    expect(c.teams.status().webhooks).toEqual([{ projectId: "proj_01AAA", host: "prod-12.westeurope.logic.azure.com", setAt: "2026-12-01T00:00:00Z" }]);
    expect(c.masker.mask(URL_LOGIC)).toBe(MASK);
  });
});

describe("TeamsNotifier", () => {
  const notifier = (fake: Fake, o: { now?: () => number; timeoutMs?: number } = {}) => {
    const n = new TeamsNotifier({ file: null, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => true, persistence: "memory", fetch: fake.fetch, log: () => {}, ...o });
    n.set("p1", URL_PP);
    return n;
  };
  const msg: TeamsMessage = { type: "message", attachments: [{ contentType: ADAPTIVE_CARD_CONTENT_TYPE, contentUrl: null, content: { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: "1.4", body: [{ type: "TextBlock", text: "Hi" }] } }] };

  it("sends at most one post a second and 20 in five minutes", async () => {
    const fake = await fakeTeams();
    let t = 1_000_000;
    const n = notifier(fake, { now: () => t });
    expect(await n.post("p1", msg)).toMatchObject({ ok: true });
    expect(await n.post("p1", msg)).toMatchObject({ ok: false, reason: "rate_limited", retryAfterMs: 1000 });
    for (let i = 0; i < 19; i++) {
      t += 1000;
      expect(await n.post("p1", msg)).toMatchObject({ ok: true });
    }
    t += 1000;
    expect(await n.post("p1", msg)).toMatchObject({ ok: false, reason: "rate_limited" });
    t += 300_000;
    expect(await n.post("p1", msg)).toMatchObject({ ok: true });
    expect(fake.got).toHaveLength(21);
  });

  it("Teams' 429 is rate_limited with its Retry-After; a redirect is not followed", async () => {
    const fake = await fakeTeams();
    let t = 0;
    const n = notifier(fake, { now: () => (t += 5000) });
    fake.status = 429;
    expect(await n.post("p1", msg)).toEqual({ ok: false, reason: "rate_limited", status: 429, retryAfterMs: 30_000 });
    fake.status = 302;
    expect(await n.post("p1", msg)).toEqual({ ok: false, reason: "http_error", status: 302 });
    expect(fake.got).toHaveLength(2);
  });

  it("gives up after the timeout", async () => {
    const fake = await fakeTeams();
    fake.hang = true;
    expect(await notifier(fake, { timeoutMs: 200 }).post("p1", msg)).toEqual({ ok: false, reason: "timeout" });
  });

  it("refuses a message over 24 KB", async () => {
    const fake = await fakeTeams();
    const big: TeamsMessage = { ...msg, attachments: [{ ...msg.attachments[0]!, content: { ...msg.attachments[0]!.content, body: [{ type: "TextBlock", text: "x".repeat(30_000) }] } }] };
    expect(await notifier(fake).post("p1", big)).toEqual({ ok: false, reason: "too_large" });
    expect(fake.got).toHaveLength(0);
  });
});

describe("buildTeamsMessage", () => {
  it("builds the card of a project's issues and of a run", () => {
    const store = new Store(openDatabase(":memory:"));
    const issues = new IssueStore(null);
    const p = store.createProject("Tower A");
    issues.add(p.id, [{ title: "Ống gió va chạm dầm", description: "", status: "open", priority: "high", labels: [], elements: [{ elementId: 123 }], source: { kind: "manual" }, createdBy: "You", assignee: "Lan", dueDate: "2026-12-20" }]);
    const s = { teams: undefined as never, store, reports: new ReportService({ dir: null, issues }), lang: () => "vi" as const };
    const m = buildTeamsMessage(s, p.id, { kind: "issues", id: p.id }, { lang: "vi" });
    const text = JSON.stringify(m);
    expect(text).toContain("Ống gió va chạm dầm");
    expect(text).toContain("Tower A");
    expect(text).toContain("Lan");

    const chat = store.createConversation("Check level 3", p.id);
    const from = { kind: "user", id: "local", label: "You" } as const;
    store.append({ conversationId: chat.id, runId: "r1", type: "run.started", payload: { accountId: "mock", model: "m" }, from, to: { kind: "model", id: "mock:m", label: "Assistant" } });
    store.append({ conversationId: chat.id, runId: "r1", type: "run.finished", payload: { finishReason: "stop" }, from: { kind: "model", id: "mock:m", label: "Assistant" } });
    const run = JSON.stringify(buildTeamsMessage(s, p.id, { kind: "run", runId: "r1" }, { lang: "en" }));
    expect(run).toContain("Run summary: Check level 3");
    const other = store.createProject("Other");
    expect(() => buildTeamsMessage(s, other.id, { kind: "run", runId: "r1" }, { lang: "en" })).toThrow(/another project/);
    expect(() => buildTeamsMessage(s, p.id, { kind: "run", runId: "nope" }, { lang: "en" })).toThrow(/Run not found/);
  });
});
