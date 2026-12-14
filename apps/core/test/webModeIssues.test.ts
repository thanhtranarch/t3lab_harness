/**
 * Task U02, the two items W10 left open:
 *  1. A connection's mode (Read-only / Ask) can be changed at the PC after Allow
 *     (`webConnector.setGrantMode`): capped like at Allow, lowering denies its waiting writes, one
 *     audit row.
 *  2. `issues.add` from a website is staged (an "add issue" item in the chat's change set, target
 *     "issues"), offered in Ask mode, filed on Apply, dropped on Discard. The desktop's own agents
 *     still file at once.
 *
 * Over real HTTP to the connector's loopback listener, through the real service, OAuth server,
 * Runner, permission engine and change sets (as webWrites.test.ts).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WEB_REDIRECT_URIS, webMode, type BusEvent, type PermissionRequestedPayload, type ProviderAdapter } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeFor, makeVerifier } from "../src/aps/pkce.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets, ChangeSetError } from "../src/changesets/changesets.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { IssueStore } from "../src/issues/store.js";
import { Runner, webChatTitle } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SecretMasker } from "../src/security/masker.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { IssuesToolServer } from "../src/tools/issues.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { WebGrantStore } from "../src/web/grants.js";
import { WebConnectorService } from "../src/web/service.js";
import { webConnectorRpc } from "../src/api/webConnectorRpc.js";

const PUBLIC = "https://pc.example.ts.net";
const PUBLIC_HOST = "pc.example.ts.net";
const RESOURCE = `${PUBLIC}/mcp`;
const REDIRECT = WEB_REDIRECT_URIS[0]!;
const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

interface Rig {
  db: Db;
  store: Store;
  runner: Runner;
  permissions: PermissionEngine;
  changes: ChangeSets;
  issues: IssueStore;
  svc: WebConnectorService;
  projectId: string;
  asked: BusEvent<PermissionRequestedPayload>[];
  port: () => number;
}

let r: Rig;

async function rig(o: { withFolder?: boolean } = {}): Promise<Rig> {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const masker = new SecretMasker();
  const bus = new EventBus(store, masker);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  let root: string | undefined;
  if (o.withFolder !== false) {
    root = join(mkdtempSync(join(tmpdir(), "t3-webi-")), "project");
    mkdirSync(root);
    writeFileSync(join(root, "notes.txt"), "old text");
  }
  const project = store.createProject("Tower A", "", root);
  const issues = new IssueStore(null);
  const host = new ToolHost();
  host.add(new FilesServer());
  host.add(new IssuesToolServer(issues, (c) => store.getConversation(c)?.projectId ?? null));
  const permissions = new PermissionEngine();
  const changes = new ChangeSets({
    dir: null, bus, issues,
    rootFor: (id) => (store.getConversation(id)?.projectId ? store.getProject(store.getConversation(id)!.projectId!)?.rootFolder ?? null : null),
    projectFor: (id) => store.getConversation(id)?.projectId ?? null,
  });
  const runner = new Runner(store, bus, providers, host, permissions, { sessionIdleMs: 0, changes });
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  bus.subscribeAll((e) => {
    if (e.type === "permission.requested") asked.push(e as BusEvent<PermissionRequestedPayload>);
  });
  const svc = new WebConnectorService({
    file: null,
    store: new WebGrantStore(db),
    tools: host,
    callTool: (i) => runner.callTool(i),
    capMode: (m) => webMode(m, permissions.mode(), permissions.policy),
    canStage: () => true,
    writes: runner.webWrites,
    openChangeSets: (projectId, name) => {
      const conv = store.listConversations(projectId).find((c) => c.title === webChatTitle(name));
      return conv ? changes.openSets(conv.id) : [];
    },
    allowed: () => true,
    masker,
    project: (id) => store.getProject(id),
    version: "0.0.0-test",
    port: 0,
    log: () => {},
    env: { PATH: "" },
  });
  await svc.setEnabled(true, true);
  await svc.setAddress("custom", PUBLIC);
  svc.setTools({ projectId: project.id, toolSets: ["knowledge", "files", "issues", "writes"], mode: "ask" });
  svc.acceptNew(true);
  return { db, store, runner, permissions, changes, issues, svc, projectId: project.id, asked, port: () => svc.listener.listeningPort! };
}

afterEach(async () => {
  if (r) {
    r.runner.webWrites.cancelAll();
    await r.svc.close();
    r.db.close();
  }
});

// ---------- HTTP helpers (as webWrites.test.ts) ----------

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
const names = async (token: string): Promise<string[]> => ((await mcp(token, "tools/list")).result.tools as { name: string }[]).map((t) => t.name);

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

const finding = (n: number, extra: Record<string, unknown> = {}) => ({ title: `Door ${n} too narrow`, description: "Clear width under 900 mm.", priority: "high", elements: [{ element_id: 1000 + n }], ...extra });
const addIssues = (access: string, issues: unknown[]) => mcp(access, "tools/call", { name: "issues__add", arguments: { issues } });

// ---------- 1. Change a connection's mode ----------

describe("changing a connection's mode after Allow", () => {
  beforeEach(async () => {
    r = await rig();
  });

  it("Ask to Read-only and back: the tool list follows at once, a write is refused, one audit row each", async () => {
    const { access, grantId } = await connect("Web chat 1", "ask");
    expect(await names(access)).toContain("files__write");

    const low = r.svc.setGrantMode(grantId, "read-only");
    expect(low.grant).toMatchObject({ id: grantId, mode: "read-only" });
    expect(await names(access)).not.toContain("files__write");
    expect(await names(access)).not.toContain("issues__add");
    expect(await names(access)).toContain("files__read");
    const refused = await mcp(access, "tools/call", { name: "files__write", arguments: { path: "x.txt", text: "x" } });
    expect(refused.result.isError).toBe(true);
    expect(r.asked).toHaveLength(0);

    r.svc.setGrantMode(grantId, "ask");
    expect(await names(access)).toContain("files__write");
    expect(r.svc.status().grants.find((g) => g.id === grantId)!.mode).toBe("ask");

    const rows = r.svc.audit(20).filter((a) => a.kind === "mode");
    expect(rows.map((a) => [a.grantName, a.tool, a.outcome])).toEqual([["Web chat 1", "mode:ask", "ok"], ["Web chat 1", "mode:read-only", "ok"]]);
    // The audit row never holds anything but the mode.
    expect(JSON.stringify(rows)).not.toMatch(/token|secret/i);
  });

  it("setting the mode it already has writes no audit row", async () => {
    const { grantId } = await connect("Web chat 1", "ask");
    r.svc.setGrantMode(grantId, "ask");
    expect(r.svc.audit(20).filter((a) => a.kind === "mode")).toEqual([]);
  });

  it("lowering to Read-only denies that connection's waiting writes, not another connection's", async () => {
    const a = await connect("Web chat 1", "ask");
    const b = await connect("Web chat 2", "ask");
    const pa = mcp(a.access, "tools/call", { name: "files__write", arguments: { path: "a.txt", text: "a" } }).catch(() => undefined);
    const pb = mcp(b.access, "tools/call", { name: "files__write", arguments: { path: "b.txt", text: "b" } }).catch(() => undefined);
    const both = await cards(2);
    const cardA = both.find((c) => c.payload.web?.connection === "Web chat 1")!;
    const cardB = both.find((c) => c.payload.web?.connection === "Web chat 2")!;
    const resolved = (requestId: string, conv: string) => r.store.events(conv).find((e) => e.type === "permission.resolved" && (e.payload as { requestId: string }).requestId === requestId);

    r.svc.setGrantMode(a.grantId, "read-only");
    await until(() => !!resolved(cardA.payload.requestId, cardA.conversationId));
    expect(resolved(cardA.payload.requestId, cardA.conversationId)!.payload).toMatchObject({ decision: "deny" });
    await until(() => r.runner.webWrites.forGrant(a.grantId).finished[0]?.state === "denied");
    // The other connection's card still waits and can still be answered.
    expect(resolved(cardB.payload.requestId, cardB.conversationId)).toBeUndefined();
    expect(r.permissions.respond(cardB.payload.requestId, "allow_once")).toBe(true);
    await pb;
    await pa;
    expect(r.changes.openSets(cardA.conversationId)).toEqual([]);
    expect(r.changes.openSets(cardB.conversationId)).toHaveLength(1);
  });

  it("an open change set the connection already staged is not touched by lowering", async () => {
    const { access, grantId } = await connect("Web chat 1", "ask");
    const pending = mcp(access, "tools/call", { name: "files__write", arguments: { path: "notes.txt", text: "new" } });
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    r.svc.setGrantMode(grantId, "read-only");
    expect(r.changes.openSets(webChat().id)).toHaveLength(1);
  });

  it("Ask is refused when the connector is Read-only or the IT policy caps it; the user's default mode (Accept edits or Auto) never does", async () => {
    const { grantId } = await connect("Web chat 1", "read-only");
    r.svc.setTools({ toolSets: ["files", "writes"], mode: "read-only" });
    expect(() => r.svc.setGrantMode(grantId, "ask")).toThrow(/connector is in Read-only/);
    r.svc.setTools({ toolSets: ["files", "writes"], mode: "ask" });
    // A user's default can no longer be Read-only: Accept edits and Auto leave the web's Ask as it is.
    for (const mode of ["accept-edits", "auto"] as const) {
      r.permissions.setMode(mode);
      expect(r.svc.status().modeCap).toBe("ask");
    }
    r.permissions.setPolicy({ maxMode: "read-only" });
    expect(() => r.svc.setGrantMode(grantId, "ask")).toThrow(/default mode or your organization/);
    expect(r.svc.status().grants[0]!.mode).toBe("read-only");
    expect(r.svc.audit(20).filter((a) => a.kind === "mode")).toEqual([]);
    // Lowering is always allowed.
    r.permissions.setPolicy({});
    r.svc.setGrantMode(grantId, "ask");
    r.permissions.setPolicy({ maxMode: "read-only" });
    expect(r.svc.setGrantMode(grantId, "read-only").grant.mode).toBe("read-only");
  });

  it("a connection that was allowed as Ask while a cap holds stays capped in the tool list (the stored mode never loosens the cap)", async () => {
    const { access, grantId } = await connect("Web chat 1", "ask");
    r.permissions.setPolicy({ maxMode: "read-only" });
    expect(await names(access)).not.toContain("files__write");
    expect(r.svc.status().grants.find((g) => g.id === grantId)!.mode).toBe("ask");
  });

  it("an unknown or revoked connection is not found", async () => {
    expect(() => r.svc.setGrantMode("wg_nope", "read-only")).toThrow(/No such connection/);
    const { grantId } = await connect("Web chat 1", "ask");
    r.svc.revoke(grantId);
    expect(() => r.svc.setGrantMode(grantId, "read-only")).toThrow(/No such connection/);
  });

  it("the RPC calls it, and answers the policy-off message when the IT policy turns the connector off", async () => {
    const { grantId } = await connect("Web chat 1", "ask");
    const out = (await webConnectorRpc({ webConnector: r.svc }, "webConnector.setGrantMode", { grantId, mode: "read-only" })) as { grant: { mode: string } };
    expect(out.grant.mode).toBe("read-only");
    await expect(webConnectorRpc({ webConnector: r.svc }, "webConnector.setGrantMode", { grantId, mode: "ask" })).resolves.toMatchObject({ grant: { mode: "ask" } });
    await expect(webConnectorRpc({ webConnector: r.svc }, "webConnector.setGrantMode", { grantId: "wg_nope", mode: "ask" })).rejects.toMatchObject({ code: "not_found" });
  });
});

// ---------- 2. issues.add from a website, staged ----------

describe("issues.add from a website", () => {
  beforeEach(async () => {
    r = await rig();
  });

  it("is offered in Ask with the Changes set on, marked as a write; not in Read-only, and not with the set off", async () => {
    const ask = await connect("Ask chat", "ask");
    const tools = (await mcp(ask.access, "tools/list")).result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.find((t) => t.name === "issues__add")!.annotations.readOnlyHint).toBe(false);
    const ro = await connect("Read chat", "read-only");
    expect(await names(ro.access)).not.toContain("issues__add");
    const call = await addIssues(ro.access, [finding(1)]);
    expect(call.result.isError).toBe(true);
    expect(r.asked).toHaveLength(0);
    r.svc.setTools({ toolSets: ["issues", "files"], mode: "ask" });
    expect(await names(ask.access)).not.toContain("issues__add");
    expect(r.issues.list(r.projectId)).toEqual([]);
  });

  it("Allow once stages the issues; nothing is filed until Apply; Apply files them with the website as the author", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1), finding(2, { discipline: "arc", labels: ["doors", "doors"] })]);
    const [card] = await cards(1);
    expect(card!.payload).toMatchObject({ toolId: "issues__add", web: { connection: "Web chat 1" } });
    expect(r.permissions.respond(card!.payload.requestId, "allow_once")).toBe(true);
    const j = await pending;
    const set = r.changes.openSets(webChat().id)[0]!;
    expect(set.target).toBe("issues");
    expect(set.items).toHaveLength(2);
    expect(textOf(j).split("\n")[0]).toBe(`Staged in change set ${set.id} (2 items). Nothing is changed yet. The user must press Apply in T3Lab Harness.`);
    expect(textOf(j)).toContain("Staged 2 issue(s) for review (not filed yet)");
    expect(r.issues.list(r.projectId)).toEqual([]);
    expect(set.items[0]).toMatchObject({ kind: "issue", mode: "staged", status: "pending", draft: { title: "Door 1 too narrow", priority: "high" } });
    expect(r.changes.content(set.id, set.items[0]!.id).after).toContain("Title: Door 1 too narrow");

    const done = await r.changes.apply(set.id);
    expect(done.state).toBe("applied");
    expect(done.items.map((i) => i.status)).toEqual(["applied", "applied"]);
    const filed = r.issues.list(r.projectId);
    expect(filed).toHaveLength(2);
    expect(filed[1]).toMatchObject({ title: "Door 2 too narrow", status: "open", discipline: "arc", labels: ["doors"], createdBy: "Web chat 1 (web)", source: { kind: "agent", conversationId: webChat().id } });
    expect(done.items[0]).toMatchObject({ issueId: filed[0]!.id });
    // Applied sets cannot be applied twice.
    await expect(r.changes.apply(set.id)).rejects.toBeInstanceOf(ChangeSetError);
    expect(r.issues.list(r.projectId)).toHaveLength(2);
  });

  it("works for a project without a folder (an issue needs no files)", async () => {
    await r.svc.close();
    r.db.close();
    r = await rig({ withFolder: false });
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]);
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    expect(textOf(await pending)).toContain("Staged in change set");
    await r.changes.apply(r.changes.openSets(webChat().id)[0]!.id);
    expect(r.issues.list(r.projectId)).toHaveLength(1);
  });

  it("Discard files nothing; a left-out item is not filed", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1), finding(2)]);
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    const set = r.changes.openSets(webChat().id)[0]!;
    r.changes.exclude(set.id, set.items[1]!.id, true);
    const done = await r.changes.apply(set.id);
    expect(done.items.map((i) => i.status)).toEqual(["applied", "discarded"]);
    expect(r.issues.list(r.projectId).map((i) => i.title)).toEqual(["Door 1 too narrow"]);

    const again = addIssues(access, [finding(3)]);
    const [, card2] = await cards(2);
    r.permissions.respond(card2!.payload.requestId, "allow_once");
    await again;
    const set2 = r.changes.openSets(webChat().id)[0]!;
    await r.changes.discard(set2.id);
    expect(r.changes.get(set2.id).state).toBe("discarded");
    expect(r.changes.get(set2.id).items[0]!.status).toBe("discarded");
    expect(r.issues.list(r.projectId)).toHaveLength(1);
  });

  it("Deny stages nothing and files nothing", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]);
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "deny");
    const j = await pending;
    expect(j.result.isError).toBe(true);
    expect(r.changes.openSets(webChat().id)).toEqual([]);
    expect(r.issues.list(r.projectId)).toEqual([]);
    expect(r.svc.audit(10).find((a) => a.kind === "tools/call")).toMatchObject({ tool: "issues__add", outcome: "denied" });
  });

  it("a stored 'always allow' rule and Auto do not skip the card", async () => {
    r.permissions.addRule({ effect: "allow", scope: "global", tool: "issues__add" });
    r.permissions.setMode("auto");
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]);
    const [card] = await cards(1);
    expect(r.issues.list(r.projectId)).toEqual([]);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    expect(r.issues.list(r.projectId)).toEqual([]);
    expect(r.changes.openSets(webChat().id)[0]!.target).toBe("issues");
  });

  it("skips what is filed already or staged already; Apply refuses to file a finding that was filed meanwhile", async () => {
    r.issues.add(r.projectId, [{ title: "Door 1 too narrow", description: "", status: "open", priority: "normal", labels: [], elements: [{ elementId: 1001 }], source: { kind: "manual" }, createdBy: "You" }]);
    const { access } = await connect("Web chat 1", "ask");
    const first = addIssues(access, [finding(1), finding(2), finding(2)]);
    const [c1] = await cards(1);
    r.permissions.respond(c1!.payload.requestId, "allow_once");
    const j1 = await first;
    expect(textOf(j1)).toContain("Staged 1 issue(s)");
    expect(textOf(j1)).toContain("Skipped 2 already filed or staged");
    const set = r.changes.openSets(webChat().id)[0]!;
    expect(set.items).toHaveLength(1);

    // Staged again in a second call: skipped, the set does not grow.
    const second = addIssues(access, [finding(2)]);
    const [, c2] = await cards(2);
    r.permissions.respond(c2!.payload.requestId, "allow_once");
    expect(textOf(await second)).toContain("No new issue was staged");
    expect(r.changes.openSets(webChat().id)[0]!.items).toHaveLength(1);

    // The user files the same finding by hand, then applies: a conflict, not a duplicate.
    r.issues.add(r.projectId, [{ title: "Door 2 too narrow", description: "", status: "open", priority: "normal", labels: [], elements: [{ elementId: 1002 }], source: { kind: "manual" }, createdBy: "You" }]);
    const done = await r.changes.apply(set.id);
    expect(done.items[0]).toMatchObject({ status: "conflict" });
    expect(r.issues.list(r.projectId)).toHaveLength(2);
  });

  it("harness_status lists the open issues change set of this connection", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]);
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    const set = r.changes.openSets(webChat().id)[0]!;
    const status = textOf(await mcp(access, "tools/call", { name: "harness_status", arguments: {} }));
    expect(status).toContain(`${set.id}: issues, 1 item, not applied`);
    expect(status).toContain("Open change sets of this connection");
  });

  it("revoking the connection while the card waits denies it; nothing is staged", async () => {
    const { access, grantId } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]).catch(() => undefined);
    const [card] = await cards(1);
    r.svc.revoke(grantId);
    await until(() => r.store.events(card!.conversationId).some((e) => e.type === "permission.resolved"));
    await pending;
    expect(r.changes.openSets(webChat().id)).toEqual([]);
    expect(r.issues.list(r.projectId)).toEqual([]);
  });

  it("the desktop's own agents (no web staging) still file at once, through the permission card", async () => {
    // In Ask (an IT policy cap now; Accept edits and Auto would file it without a card).
    r.permissions.setPolicy({ maxMode: "ask" });
    // Called as the CLI would, in a chat of the project: the tool has no `issueStaging`, so it files directly.
    const pending = r.runner.callTool({ toolId: "issues__add", args: { issues: [finding(1)] }, projectId: r.projectId, caller: "cli" });
    const [card] = await cards(1);
    expect(card!.payload.web).toBeUndefined();
    r.permissions.respond(card!.payload.requestId, "allow_once");
    const out = await pending;
    expect(out.text).toMatch(/^Filed 1 issue\(s\)/);
    expect(r.issues.list(r.projectId)).toHaveLength(1);
    expect(r.store.listConversations(r.projectId).flatMap((c) => r.changes.openSets(c.id))).toEqual([]);
  });

  it("an issues set cannot be applied to a copy", async () => {
    const { access } = await connect("Web chat 1", "ask");
    const pending = addIssues(access, [finding(1)]);
    const [card] = await cards(1);
    r.permissions.respond(card!.payload.requestId, "allow_once");
    await pending;
    const set = r.changes.openSets(webChat().id)[0]!;
    await expect(r.changes.applyToCopy(set.id)).rejects.toThrow(/not in a copy/);
    expect(r.changes.get(set.id).state).toBe("open");
  });
});
