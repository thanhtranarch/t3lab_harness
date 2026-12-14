/**
 * Writes from websites (roadmap/f-web-chats.md F.4.3; task W10): mode Ask, the approval card with
 * Allow once / Deny only, staging (a file change set, a Revit preview with the fake add-in), the
 * 100-second wait and the "waiting" answer, `harness_status`, phones with `approve`, and the
 * switches that end a waiting write (revoke, the connector off, the IT policy off).
 *
 * Calls go over real HTTP to the connector's loopback listener, through the real service, OAuth
 * server, Runner, permission engine and change sets. The 100-second wait runs on fake timers
 * against the Runner directly (the HTTP server keeps its own timers).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WEB_LIMITS, WEB_REDIRECT_URIS, buildAuditLog, webMode, type BusEvent, type PermissionRequestedPayload, type ProviderAdapter, type RevitChangeItem } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Runner, webChatTitle } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SecretMasker } from "../src/security/masker.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { WebGrantStore } from "../src/web/grants.js";
import { WebConnectorService } from "../src/web/service.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin, type FakeModel } from "./fakeHostAddin.js";

const PUBLIC = "https://pc.example.ts.net";
const PUBLIC_HOST = "pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const REDIRECT = WEB_REDIRECT_URIS[0]!;
const ADDIN_TOKEN = "a".repeat(64);
const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

interface Rig {
  db: Db;
  store: Store;
  bus: EventBus;
  runner: Runner;
  permissions: PermissionEngine;
  changes: ChangeSets;
  svc: WebConnectorService;
  policy: { allowed: boolean };
  root: string;
  projectId: string;
  addin?: FakeAddin;
  model?: FakeModel;
  /** permission.requested events, in order. */
  asked: BusEvent<PermissionRequestedPayload>[];
  port: () => number;
}

let r: Rig;
const open: FakeAddin[] = [];

async function rig(o: { revit?: { capabilities?: string[] }; waitMs?: number } = {}): Promise<Rig> {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const masker = new SecretMasker();
  const bus = new EventBus(store, masker);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  const base = mkdtempSync(join(tmpdir(), "t3-webw-"));
  const root = join(base, "project");
  mkdirSync(root);
  writeFileSync(join(root, "notes.txt"), "old text");
  const project = store.createProject("Tower A", "", root);

  const host = new ToolHost();
  host.add(new FilesServer());
  let addin: FakeAddin | undefined;
  let model: FakeModel | undefined;
  let revitClient: HostClient | undefined;
  if (o.revit) {
    const ports = await freePorts(1);
    model = fakeModel();
    addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.0.0", token: ADDIN_TOKEN, ...(o.revit.capabilities ? { capabilities: o.revit.capabilities } : {}) });
    open.push(addin);
    const dir = mkdtempSync(join(tmpdir(), "t3-webw-addin-"));
    writeFileSync(join(dir, "auth_token"), ADDIN_TOKEN);
    revitClient = new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
    const server = new HostToolServer(new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") }));
    await server.refresh();
    host.add(server);
  }
  const permissions = new PermissionEngine();
  const changes = new ChangeSets({
    dir: null, bus, rootFor: (id) => (store.getConversation(id)?.projectId ? store.getProject(store.getConversation(id)!.projectId!)?.rootFolder ?? null : null),
    ...(revitClient ? { revit: revitClient } : {}),
  });
  const runner = new Runner(store, bus, providers, host, permissions, { sessionIdleMs: 0, changes, ...(o.waitMs !== undefined ? { webApprovalWaitMs: o.waitMs } : {}) });
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  bus.subscribeAll((e) => {
    if (e.type === "permission.requested") asked.push(e as BusEvent<PermissionRequestedPayload>);
  });
  const policy = { allowed: true };
  const svc = new WebConnectorService({
    file: null,
    store: new WebGrantStore(db),
    tools: host,
    callTool: (i) => runner.callTool(i),
    // As in app.ts.
    capMode: (m) => webMode(m, permissions.mode(), permissions.policy),
    canStage: () => true,
    writes: runner.webWrites,
    openChangeSets: (projectId, name) => {
      const conv = store.listConversations(projectId).find((c) => c.title === webChatTitle(name));
      return conv ? changes.openSets(conv.id) : [];
    },
    allowed: () => policy.allowed,
    masker,
    project: (id) => store.getProject(id),
    version: "0.0.0-test",
    port: 0,
    log: () => {},
    env: { PATH: "" },
  });
  await svc.setEnabled(true, true);
  await svc.setAddress("custom", PUBLIC);
  svc.setTools({ projectId: project.id, toolSets: ["knowledge", "files", "revit", "writes"], mode: "ask" });
  svc.acceptNew(true);
  return { db, store, bus, runner, permissions, changes, svc, policy, root, projectId: project.id, ...(addin ? { addin } : {}), ...(model ? { model } : {}), asked, port: () => svc.listener.listeningPort! };
}

afterEach(async () => {
  vi.useRealTimers();
  if (r) {
    r.runner.webWrites.cancelAll();
    await r.svc.close();
    r.db.close();
  }
  await Promise.all(open.splice(0).map((a) => a.close()));
});

// ---------- HTTP helpers ----------

function send(method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = { host: PUBLIC_HOST, ...headers };
    if (body !== undefined) h["content-length"] = String(Buffer.byteLength(body));
    const req = httpRequest({ host: "127.0.0.1", port: r.port(), method, path, headers: h }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

let rpcId = 1;
async function mcp(token: string, method: string, params: unknown = {}): Promise<any> {
  const res = await send("POST", "/mcp", { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }));
  expect(res.status).toBe(200);
  return JSON.parse(res.text);
}
const textOf = (j: any): string => (j.result.content as { text: string }[]).map((c) => c.text).join("\n");

/** The website's whole sign-in, with Allow pressed at the PC in `mode`. */
async function connect(name: string, mode: "read-only" | "ask"): Promise<{ access: string; grantId: string }> {
  const reg = await send("POST", "/oauth/register", { "content-type": "application/json" }, JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Website" }));
  const clientId = JSON.parse(reg.text).client_id as string;
  const verifier = makeVerifier();
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(verifier), code_challenge_method: "S256", state: "s", resource: RESOURCE, scope: "offline_access" });
  const start = await send("GET", `/oauth/authorize?${q}`);
  const waitPath = start.headers.location as string;
  const requestId = new URLSearchParams(waitPath.split("?")[1]).get("request")!;
  const { grant } = r.svc.allow(requestId, name, mode);
  const code = new URL((await send("GET", waitPath)).headers.location as string).searchParams.get("code")!;
  const tok = await send("POST", "/oauth/token", { "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT, resource: RESOURCE }).toString());
  return { access: JSON.parse(tok.text).access_token as string, grantId: grant.id };
}

/** Waits (real time) until `n` approval cards were asked. */
async function cards(n: number): Promise<BusEvent<PermissionRequestedPayload>[]> {
  for (let i = 0; i < 500 && r.asked.length < n; i++) await new Promise((res) => setTimeout(res, 5));
  expect(r.asked.length).toBeGreaterThanOrEqual(n);
  return r.asked;
}

async function until(fn: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !fn(); i++) await new Promise((res) => setTimeout(res, 5));
  expect(fn()).toBe(true);
}

const webChat = () => r.store.listConversations(r.projectId).find((c) => c.title.startsWith("Web · "))!;

// ---------- Mode and tools ----------

describe("mode Ask and the tool list", () => {
  beforeEach(async () => {
    r = await rig();
  });

  it("an Ask connection sees the write tools that stage, marked as writes; a Read-only one sees none", async () => {
    const ask = await connect("Ask chat", "ask");
    const listed = (await mcp(ask.access, "tools/list")).result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    const write = listed.find((t) => t.name === "files__write")!;
    expect(write.annotations.readOnlyHint).toBe(false);
    expect(listed.find((t) => t.name === "files__read")!.annotations.readOnlyHint).toBe(true);

    const ro = await connect("Read chat", "read-only");
    const roNames = ((await mcp(ro.access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    expect(roNames).toContain("files__read");
    expect(roNames).not.toContain("files__write");
    const call = await mcp(ro.access, "tools/call", { name: "files__write", arguments: { path: "x.txt", text: "x" } });
    expect(call.result.isError).toBe(true);
    expect(r.asked).toHaveLength(0);
  });

  it("the connector's mode caps the connection's; the IT policy's maxMode caps both; the user's default mode (Accept edits or Auto) does not", async () => {
    const ask = await connect("Ask chat", "ask");
    expect(r.svc.status().modeCap).toBe("ask");
    r.svc.setTools({ toolSets: ["files", "writes"], mode: "read-only" });
    expect(((await mcp(ask.access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name)).not.toContain("files__write");
    r.svc.setTools({ toolSets: ["files", "writes"], mode: "ask" });
    // A user's default can no longer be Read-only: Accept edits and Auto leave the web's Ask as it is.
    for (const mode of ["accept-edits", "auto"] as const) {
      r.permissions.setMode(mode);
      expect(r.svc.status().modeCap).toBe("ask");
      expect(((await mcp(ask.access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name)).toContain("files__write");
    }
    r.permissions.setPolicy({ maxMode: "read-only" });
    expect(r.svc.status().modeCap).toBe("read-only");
    expect(((await mcp(ask.access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name)).not.toContain("files__write");
    // Allow with Ask while the policy caps it: the connection is stored Read-only.
    const later = await connect("Later chat", "ask");
    expect(r.svc.status().grants.find((g) => g.id === later.grantId)!.mode).toBe("read-only");
  });
});

// ---------- Approval and staging (files) ----------

describe("a file write from a website", () => {
  beforeEach(async () => {
    r = await rig();
  });

  it("Allow once stages it in the chat's change set and changes no file; the website is told nothing is applied", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "notes.txt", text: "new text" } });
    const [card] = await cards(1);
    expect(card!.payload).toMatchObject({ toolId: "files__write", web: { connection: "Web chat 1" }, args: { path: "notes.txt", text: "new text" } });
    expect(card!.conversationId).toBe(webChat().id);
    expect(webChat().title).toBe("Web · Web chat 1");
    // The card is in the Approvals dock too (open approvals).
    expect(r.runner.pendingApprovals().map((e) => e.payload.requestId)).toEqual([card!.payload.requestId]);
    expect(r.permissions.respond(card!.payload.requestId, "allow_once")).toBe(true);
    const j = await pending;
    expect(j.result.isError).toBeFalsy();
    const set = r.changes.openSets(webChat().id)[0]!;
    expect(textOf(j).split("\n")[0]).toBe(`Staged in change set ${set.id} (1 item). Nothing is changed yet. The user must press Apply in T3Lab Harness.`);
    expect(set.items).toHaveLength(1);
    expect(readFileSync(join(r.root, "notes.txt"), "utf8")).toBe("old text");
    // The audit row says ok; the website got no tool to apply or discard.
    expect(r.svc.audit(10).find((a) => a.kind === "tools/call")).toMatchObject({ tool: "files__write", outcome: "ok", risk: "write" });
    const names = ((await mcp(access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    expect(names.some((n) => /changeset|apply|discard/i.test(n))).toBe(false);
  });

  it("Deny gives a denied result and stages nothing", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "new.txt", text: "x" } });
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "deny");
    const j = await pending;
    expect(j.result.isError).toBe(true);
    expect(textOf(j)).toMatch(/did not allow/);
    expect(r.changes.openSets(webChat().id)).toEqual([]);
    expect(existsSync(join(r.root, "new.txt"))).toBe(false);
    expect(r.svc.audit(10).find((a) => a.kind === "tools/call")).toMatchObject({ outcome: "denied" });
  });

  it("a stored 'always allow' rule and a chat in Auto do not skip the card", async () => {
    const { access } = await connect("Web chat 1", "ask");
    r.permissions.addRule({ effect: "allow", scope: "global", tool: "files__write" });
    r.permissions.setMode("auto");
    // Auto as the default mode would cap nothing here (Ask is the web's ceiling).
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "a.txt", text: "x" } });
    const [card] = await cards(1);
    expect(card!.payload.web).toEqual({ connection: "Web chat 1" });
    r.permissions.respond(card!.payload.requestId, "allow_once");
    expect((await pending).result.isError).toBeFalsy();
    expect(existsSync(join(r.root, "a.txt"))).toBe(false);
  });

  it("'Allow for this chat' or 'in this project' from a website's card counts as Allow once: no rule is stored", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const rules = r.permissions.settings().rules.length;
    const first = mcp(access, "tools/call", { name: "files__write", arguments: { path: "a.txt", text: "1" } });
    const [c1] = await cards(1);
    r.permissions.respond(c1!.payload.requestId, "allow_conversation");
    await first;
    const second = mcp(access, "tools/call", { name: "files__write", arguments: { path: "b.txt", text: "2" } });
    const [, c2] = await cards(2);
    r.permissions.respond(c2!.payload.requestId, "allow_project");
    await second;
    expect(r.permissions.settings().rules.length).toBe(rules);
    // A third call asks again.
    const third = mcp(access, "tools/call", { name: "files__write", arguments: { path: "c.txt", text: "3" } });
    await cards(3);
    r.permissions.respond(r.asked[2]!.payload.requestId, "deny");
    await third;
  });

  it("a paired phone with approve can answer the card (Allow once)", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "p.txt", text: "x" } });
    const [card] = await cards(1);
    expect(r.permissions.respond(card!.payload.requestId, "allow_project", "device")).toBe(true);
    expect((await pending).result.isError).toBeFalsy();
    expect(r.changes.openSets(webChat().id)[0]!.items).toHaveLength(1);
  });

  it("buildAuditLog on the chat's events gives the call and the approval rows, by '<name> (web)'", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "notes.txt", text: "new" } });
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    const rows = buildAuditLog(r.store.events(webChat().id));
    const call = rows.find((x) => x.action === "tool_call" && x.tool === "write");
    expect(call).toMatchObject({ who: { kind: "agent", label: "Web chat 1 (web)" } });
    expect(rows.some((x) => x.action === "approval_allowed")).toBe(true);
  });

  it("harness_status lists the waiting request, then the staged change and the open change set of this connection only", async () => {
    const one = await connect("Web chat 1", "ask");
    const two = await connect("Web chat 2", "ask");
    const pending = mcp(one.access, "tools/call", { name: "files__write", arguments: { path: "notes.txt", text: "new" } });
    const [card] = await cards(1);
    await until(() => r.runner.webWrites.forGrant(one.grantId).open.some((e) => e.state === "waiting"));
    const waiting = textOf(await mcp(one.access, "tools/call", { name: "harness_status", arguments: {} }));
    expect(waiting).toContain("Mode: Ask.");
    expect(waiting).toContain(`Waiting for approval: request ${card!.payload.requestId} (files__write`);
    // Another connection sees none of it.
    const other = textOf(await mcp(two.access, "tools/call", { name: "harness_status", arguments: {} }));
    expect(other).toContain("Waiting for approval: none");
    expect(other).not.toContain(card!.payload.requestId);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    const set = r.changes.openSets(webChat().id)[0]!;
    const after = textOf(await mcp(one.access, "tools/call", { name: "harness_status", arguments: {} }));
    expect(after).toContain("Waiting for approval: none");
    expect(after).toContain(`files__write, staged in change set ${set.id}`);
    expect(after).toContain(`- ${set.id}: files, 1 item, not applied`);
    expect(textOf(await mcp(two.access, "tools/call", { name: "harness_status", arguments: {} }))).toContain("Open change sets of this connection: none");
  });
});

// ---------- The 100-second wait ----------

describe("the 100-second wait", () => {
  beforeEach(async () => {
    r = await rig();
  });

  const call = (args: unknown) =>
    r.runner.callTool({ toolId: "files__write", args, projectId: r.projectId, caller: "web", web: { grantId: "g1", name: "Web chat 1", mode: "ask" } });

  it("no answer in 100 s gives the waiting text (not an error); the card stays open and a later Allow still stages", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const p = call({ path: "notes.txt", text: "late" });
    // setImmediate is not faked: the clock stands still while the card comes up.
    for (let i = 0; i < 1000 && r.asked.length < 1; i++) await new Promise((res) => setImmediate(res));
    expect(r.asked).toHaveLength(1);
    const requestId = r.asked[0]!.payload.requestId;
    await vi.advanceTimersByTimeAsync(WEB_LIMITS.approvalWaitMs - 1);
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const out = await p;
    vi.useRealTimers();
    expect(out).toMatchObject({ isError: false, waiting: true, text: `Waiting for approval in T3Lab Harness (request ${requestId}). Ask the user to approve on the PC, then call harness_status.` });
    // The card is still open.
    expect(r.runner.pendingApprovals().map((e) => e.payload.requestId)).toEqual([requestId]);
    expect(r.runner.webWrites.forGrant("g1").open).toMatchObject([{ state: "waiting", requestId }]);
    r.permissions.respond(requestId, "allow_once");
    await until(() => r.runner.webWrites.forGrant("g1").finished[0]?.state === "staged");
    const set = r.changes.openSets(webChat().id)[0]!;
    expect(r.runner.webWrites.forGrant("g1").finished[0]).toMatchObject({ state: "staged", changeSetId: set.id, requestId });
    expect(readFileSync(join(r.root, "notes.txt"), "utf8")).toBe("old text");
  });

  it("over HTTP the website gets the waiting text, audited as 'waiting'", async () => {
    await r.svc.close();
    r.db.close();
    r = await rig({ waitMs: 50 });
    const { access } = await connect("Web chat 1", "ask");
    const j = await mcp(access, "tools/call", { name: "files__write", arguments: { path: "w.txt", text: "x" } });
    expect(j.result.isError).toBeFalsy();
    expect(textOf(j)).toBe(`Waiting for approval in T3Lab Harness (request ${r.asked[0]!.payload.requestId}). Ask the user to approve on the PC, then call harness_status.`);
    expect(r.svc.audit(10).find((a) => a.kind === "tools/call")).toMatchObject({ tool: "files__write", outcome: "waiting" });
    r.permissions.respond(r.asked[0]!.payload.requestId, "deny");
  });
});

// ---------- What ends a waiting write ----------

describe("what ends a waiting write", () => {
  beforeEach(async () => {
    r = await rig();
  });

  async function waitingWrite(): Promise<{ grantId: string; requestId: string; reply: Promise<any> }> {
    const { access, grantId } = await connect("Web chat 1", "ask");
    const reply = mcp(access, "tools/call", { name: "files__write", arguments: { path: "w.txt", text: "x" } }).catch(() => undefined);
    const [card] = await cards(1);
    return { grantId, requestId: card!.payload.requestId, reply };
  }

  const resolved = (requestId: string) => r.store.events(webChat().id).find((e) => e.type === "permission.resolved" && (e.payload as { requestId: string }).requestId === requestId);

  it("Revoke on the PC denies it at once", async () => {
    const w = await waitingWrite();
    r.svc.revoke(w.grantId);
    await until(() => !!resolved(w.requestId));
    expect(resolved(w.requestId)!.payload).toMatchObject({ decision: "deny" });
    expect(r.runner.pendingApprovals()).toEqual([]);
    await until(() => r.runner.webWrites.forGrant(w.grantId).finished[0]?.state === "denied");
    expect(r.changes.openSets(webChat().id)).toEqual([]);
  });

  it("turning the connector off denies it", async () => {
    const w = await waitingWrite();
    await r.svc.setEnabled(false, false);
    await until(() => !!resolved(w.requestId));
    expect(resolved(w.requestId)!.payload).toMatchObject({ decision: "deny" });
    expect(existsSync(join(r.root, "w.txt"))).toBe(false);
  });

  it("the IT policy turning the connector off denies it", async () => {
    const w = await waitingWrite();
    r.policy.allowed = false;
    await r.svc.sync();
    await until(() => !!resolved(w.requestId));
    expect(resolved(w.requestId)!.payload).toMatchObject({ decision: "deny" });
    expect(r.changes.openSets(webChat().id)).toEqual([]);
  });
});

// ---------- Revit: review before apply ----------

describe("a Revit write from a website (review before apply, fake add-in)", () => {
  it("is listed only with dry_run; Allow previews it and stages a Revit change set; the model is unchanged", async () => {
    r = await rig({ revit: {} });
    const { access } = await connect("Web chat 1", "ask");
    const names = ((await mcp(access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain("revit__set_parameter");
    expect(names).toContain("revit__query_elements");
    expect(names).not.toContain("revit__send_code_to_revit");
    const pending = mcp(access, "tools/call", { name: "revit__set_parameter", arguments: { element_ids: [1001], values: { Comments: "Checked" } } });
    const [card] = await cards(1);
    expect(card!.payload).toMatchObject({ toolId: "revit__set_parameter", web: { connection: "Web chat 1" } });
    // Nothing reached the add-in before Allow.
    expect(r.addin!.calls.filter((c) => c.method === "tools/call" && c.params?.name === "set_parameter")).toEqual([]);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    const j = await pending;
    expect(j.result.isError).toBeFalsy();
    const set = r.changes.openSets(webChat().id).find((s) => s.target === "revit")!;
    expect(textOf(j).split("\n")[0]).toBe(`Staged in change set ${set.id} (1 item). Nothing is changed yet. The user must press Apply in T3Lab Harness.`);
    expect((set.items as RevitChangeItem[]).map((i) => [i.elementId, i.parameter, i.after])).toEqual([[1001, "Comments", "Checked"]]);
    const sent = r.addin!.calls.filter((c) => c.method === "tools/call" && c.params?.name === "set_parameter");
    expect(sent.map((c) => (c.params!.arguments as { dry_run?: boolean }).dry_run)).toEqual([true]);
    expect(r.model!.changes).toBe(0);
    expect(r.model!.elements.get(1001)!.params.Comments).toBeNull();
  });

  it("without review before apply (no dry_run) the Revit write tools are not listed and cannot be called by id", async () => {
    r = await rig({ revit: { capabilities: [] } });
    const { access } = await connect("Web chat 1", "ask");
    const names = ((await mcp(access, "tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    expect(names).not.toContain("revit__set_parameter");
    const j = await mcp(access, "tools/call", { name: "revit__set_parameter", arguments: { element_ids: [1001], values: { Comments: "X" } } });
    expect(j.result.isError).toBe(true);
    expect(r.asked).toHaveLength(0);
    expect(r.model!.changes).toBe(0);
  });
});
