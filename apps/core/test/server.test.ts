import type { BusEvent, ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { makePdf } from "./fixtures/makePdf.js";
import { AcpAgent } from "../src/agents/acp.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { fileURLToPath } from "node:url";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { RevitServer } from "../src/tools/revit.js";
import { fakeModel, fakeRevit, until } from "./fakeRevit.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(extra: { agents?: AgentRegistry; bridge?: HostBridge } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  if (extra.bridge) tools.add(new RevitServer(extra.bridge));
  core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, ...extra });
  return core;
}

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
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
        "error" in m ? reject(new Error(m.error.message)) : resolve((m as { result: unknown }).result);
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
  return { ws, inbox, call, until, open };
}

describe("Core API", () => {
  it("rejects a wrong token", async () => {
    const c = await boot();
    await expect(connect(c.port, "wrong").open).rejects.toThrow("HTTP 401");
  });

  it("runs a chat end to end and streams events", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    expect(((await client.call("agents.list")) as { id: string; status: string }[]).map((a) => [a.id, a.status])).toEqual([["native", "ready"]]);
    const providers = (await client.call("providers.list")) as { id: string }[];
    expect(providers.map((p) => p.id)).toEqual(["mock"]);
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "Find clashes on L3" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    const types = events().map((e) => e.type);
    expect(types[0]).toBe("message.created");
    expect(types).toContain("message.delta");
    expect(types.at(-1)).toBe("run.finished");
    const replay = (await client.call("conversation.events", { conversationId: conv.id })) as BusEvent[];
    expect(replay.map((e) => e.type)).toEqual(["message.created", "run.started", "model.request", "model.response", "message.created", "run.finished"]);
    client.ws.close();
  });

  it("asks the UI for permission and continues when it answers", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [project] = (await client.call("project.list")) as { id: string }[];
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    await client.call("project.update", { id: project!.id, rootFolder: mkdtempSync(join(tmpdir(), "t3-ws-")) });
    const conv = (await client.call("conversation.create", { projectId: project!.id })) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    // Change sets are on by default; with them off the write asks and goes to the folder.
    expect(await client.call("changeset.settings")).toEqual({ stageWrites: true });
    await client.call("changeset.setSettings", { settings: { stageWrites: false } });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "please write a note" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "permission.requested"));
    const req = events().find((e) => e.type === "permission.requested")!.payload as { requestId: string; name: string };
    expect(req.name).toBe("write");
    await client.call("permission.respond", { requestId: req.requestId, decision: "allow_once" });
    await client.until(() => events().some((e) => e.type === "run.finished"));
    const result = events().find((e) => e.type === "tool.result")!.payload as { text: string };
    expect(result.text).toMatch(/^Wrote \d+ characters to notes\/mock-note.txt$/);
    expect(((await client.call("tools.servers")) as { id: string; status: string }[])[0]).toMatchObject({ id: "files", status: "ready" });
    client.ws.close();
  });

  it("stages a write in a change set, shows it in events, and applies it only on the user's action", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [project] = (await client.call("project.list")) as { id: string }[];
    const { existsSync, mkdtempSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = mkdtempSync(join(tmpdir(), "t3-ws-"));
    await client.call("project.update", { id: project!.id, rootFolder: root });
    const conv = (await client.call("conversation.create", { projectId: project!.id })) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "please write a note" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(events().some((e) => e.type === "permission.requested")).toBe(false);
    expect(events().some((e) => e.type === "changeset.updated")).toBe(true);
    expect(existsSync(join(root, "notes/mock-note.txt"))).toBe(false);

    const [set] = (await client.call("changeset.list", { conversationId: conv.id })) as { id: string; items: { id: string; path: string }[] }[];
    expect(set!.items[0]!.path).toBe("notes/mock-note.txt");
    const content = (await client.call("changeset.content", { changeSetId: set!.id, itemId: set!.items[0]!.id })) as { before: null; after: string };
    expect(content.before).toBeNull();

    // The CLI token (external agents) can never apply, discard or undo.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    for (const m of ["changeset.apply", "changeset.discard", "changeset.undo", "changeset.exclude", "changeset.list", "changeset.setSettings"]) {
      await expect(cli.call(m, { changeSetId: set!.id, itemId: "x", excluded: true, conversationId: conv.id, settings: { stageWrites: false } })).rejects.toThrow(/CLI token cannot/);
    }

    await client.call("changeset.apply", { changeSetId: set!.id });
    expect(readFileSync(join(root, "notes/mock-note.txt"), "utf8")).toBe(content.after);
    await client.until(() => events().some((e) => e.type === "changeset.applied"));
    await expect(client.call("changeset.apply", { changeSetId: "cs_NOPE" })).rejects.toThrow(/not found/);
    client.ws.close();
    cli.ws.close();
  });

  it("stages a Revit change from the chat and applies it only through the UI token", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-srv-br-")), "b.sock"));
    await bridge.start();
    const model = fakeModel({ 1001: { category: "Walls", name: "Basic Wall", params: { Comments: { value: null } } }, 1002: { category: "Walls", name: "Basic Wall", params: { Comments: { value: "old" } } } });
    const revit = await fakeRevit(bridge.path, model.doc, model.answers);
    await until(() => bridge.sessions().length === 1);
    const c = await boot({ bridge });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    // The offline mock turns this into revit.set_parameters.
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set Comments of 1001, 1002 to Checked" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(events().some((e) => e.type === "permission.requested")).toBe(false);
    const [set] = (await client.call("changeset.list", { conversationId: conv.id })) as { id: string; target: string; items: { id: string; after: string }[] }[];
    expect(set).toMatchObject({ target: "revit", items: [{ after: "Checked" }, { after: "Checked" }] });
    expect(revit.seen.map((x) => x.method)).toEqual(["changes.preview"]);

    // The CLI token (external agents) can neither apply nor select.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    for (const m of ["changeset.apply", "changeset.select", "changeset.exclude", "changeset.discard"]) {
      await expect(cli.call(m, { changeSetId: set!.id, itemId: set!.items[0]!.id, excluded: true })).rejects.toThrow(/CLI token cannot/);
    }
    expect(revit.seen.map((x) => x.method)).toEqual(["changes.preview"]);

    expect(await client.call("changeset.select", { changeSetId: set!.id, itemIds: [set!.items[1]!.id] })).toEqual({ selected: 1, missing: [] });
    expect(revit.seen.at(-1)).toEqual({ method: "selection.set", params: { ids: [1002], zoom: true, document: "C:\\Projects\\Riverside-ARC.rvt" } });
    const applied = (await client.call("changeset.apply", { changeSetId: set!.id })) as { state: string; undoName: string };
    expect(applied).toMatchObject({ state: "applied", undoName: "T3Lab: 2 changes" });
    expect(model.elements[1001]!.params.Comments!.value).toBe("Checked");
    await client.until(() => events().some((e) => e.type === "changeset.applied"));
    client.ws.close();
    cli.ws.close();
  });

  it("lets an agent propose a batch through the CLI, but only the desktop app starts or applies one", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { fakeRevitApp } = await import("./fakeRevit.js");
    const dir = mkdtempSync(join(tmpdir(), "t3-srv-batch-"));
    const folder = join(dir, "models");
    mkdirSync(folder);
    for (const n of ["A.rvt", "B.rvt"]) writeFileSync(join(folder, n), "");
    const bridge = new HostBridge(join(dir, "b.sock"));
    await bridge.start();
    const elements = { 1: { category: "Doors", name: "D", params: { Comments: { value: null } } } };
    const revit = await fakeRevitApp(bridge.path, { docs: [], files: { [join(folder, "A.rvt")]: { format: "2025", elements }, [join(folder, "B.rvt")]: { format: "2025", elements } } });
    await until(() => bridge.sessions().length === 1);
    const c = await boot({ bridge });
    const cli = connect(c.port, "cli-token");
    const client = connect(c.port, "secret-token");
    await Promise.all([cli.open, client.open]);

    const tools = (await cli.call("tools.list")) as { id: string; risk: string }[];
    expect(tools.find((t) => t.id === "revit__propose_batch")).toMatchObject({ risk: "read" });
    const out = (await cli.call("tools.call", { toolId: "revit.propose_batch", args: { folder, task: { kind: "check", checks: ["counts"] } }, client: "codex" })) as { text: string; isError: boolean };
    expect(out).toMatchObject({ isError: false, text: expect.stringMatching(/^Proposed batch .*2 files, read-only check\)\. Nothing runs until the user presses Start/) });
    const [proposed] = (await client.call("batch.list")) as { id: string; state: string; proposedBy: string }[];
    expect(proposed).toMatchObject({ state: "proposed", proposedBy: "codex (CLI)" });

    // The CLI token can neither start, apply, cancel nor read batches.
    for (const m of ["batch.start", "batch.apply", "batch.cancel", "batch.list", "batch.scan", "batch.discard", "batch.subscribe"]) {
      await expect(cli.call(m, { id: proposed!.id, save: { mode: "inPlace" }, folder })).rejects.toThrow(/CLI token cannot/);
    }
    expect(revit.methods()).toEqual([]);

    // The user starts it from the app; progress is pushed.
    await client.call("batch.subscribe");
    await client.call("batch.start", { id: proposed!.id });
    const pushed = () => client.inbox.flatMap((m) => ("type" in m && m.type === "batch" ? [m.batch] : []));
    await client.until(() => pushed().some((b) => b.state === "done"));
    expect(pushed().at(-1)!.files.map((f) => f.status)).toEqual(["done", "done"]);
    expect(revit.methods().filter((m) => m === "batch.open")).toHaveLength(2);
    const { csv } = (await client.call("batch.csv", { id: proposed!.id })) as { csv: string };
    expect(csv).toContain("counts,elements,1");
    cli.ws.close();
    client.ws.close();
    await bridge.stop();
  });

  it("validates params and names unknown methods", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    await expect(client.call("chat.send", { text: "hi" })).rejects.toThrow(/conversationId/);
    const conv = (await client.call("conversation.create")) as { id: string };
    await expect(client.call("chat.send", { conversationId: conv.id, text: "hi" })).rejects.toThrow("Assistant needs a provider account and a model");
    await expect(client.call("chat.send", { conversationId: conv.id, agentId: "nope", text: "hi" })).rejects.toThrow("Unknown agent: nope");
    await expect(client.call("nope")).rejects.toThrow("Unknown method: nope");
    client.ws.close();
  });

  it("serves project PDFs to the viewer, with ranges, and lists their sheets", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = mkdtempSync(join(tmpdir(), "t3-pdf-"));
    mkdirSync(join(root, "Sets"));
    const pdf = makePdf([{ width: 2384, height: 1684, texts: [{ x: 2000, y: 80, size: 24, text: "A-101" }] }]);
    writeFileSync(join(root, "Sets", "A set.pdf"), pdf);
    writeFileSync(join(root, "secret.txt"), "no");

    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [project] = (await client.call("project.list")) as { id: string }[];
    await expect(client.call("drawings.list", { projectId: project!.id })).rejects.toThrow(/no folder/);
    await client.call("project.update", { id: project!.id, rootFolder: root });
    expect(await client.call("drawings.list", { projectId: project!.id })).toEqual([expect.objectContaining({ path: "Sets/A set.pdf", size: pdf.length })]);
    const set = (await client.call("drawings.open", { projectId: project!.id, path: "Sets/A set.pdf" })) as { sheets: { number?: string }[] };
    expect(set.sheets[0]!.number).toBe("A-101");
    await expect(client.call("drawings.open", { projectId: project!.id, path: "../x.pdf" })).rejects.toThrow(/outside/);

    const url = (path: string, project_ = project!.id) => `http://127.0.0.1:${c.port}/drawings/file?project=${project_}&path=${encodeURIComponent(path)}`;
    const auth = { authorization: "Bearer secret-token" };
    const full = await fetch(url("Sets/A set.pdf"), { headers: auth });
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await full.arrayBuffer()).equals(pdf)).toBe(true);

    const part = await fetch(url("Sets/A set.pdf"), { headers: { ...auth, range: "bytes=0-7" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 0-7/${pdf.length}`);
    expect(await part.text()).toBe("%PDF-1.7");
    expect((await fetch(url("Sets/A set.pdf"), { headers: { ...auth, range: `bytes=${pdf.length + 5}-` } })).status).toBe(416);

    expect((await fetch(url("Sets/A set.pdf"))).status).toBe(401);
    expect((await fetch(url("Sets/A set.pdf"), { headers: { authorization: "Bearer cli-token" } })).status).toBe(401);
    expect((await fetch(url("secret.txt"), { headers: auth })).status).toBe(400);
    expect((await fetch(url("../outside.pdf"), { headers: auth })).status).toBe(403);
    expect((await fetch(url("missing.pdf"), { headers: auth })).status).toBe(404);
    expect((await fetch(url("Sets/A set.pdf", "nope"), { headers: auth })).status).toBe(404);
    const pre = await fetch(url("Sets/A set.pdf"), { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-headers")).toContain("range");
    client.ws.close();
  });

  it("accepts image attachments and refuses bad ones", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    const png = Buffer.from("fake png").toString("base64");
    await expect(client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "x", images: [{ mediaType: "image/gif", data: png }] })).rejects.toThrow(/mediaType/);
    await expect(client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "x", images: [{ mediaType: "image/png", data: "not base64!" }] })).rejects.toThrow(/base64/);
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "What is in this region?", images: [{ mediaType: "image/png", data: png, label: "A-101, page 1, region" }] });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    const [user, reply] = events().filter((e) => e.type === "message.created").map((e) => e.payload as { text: string; images?: unknown[] });
    expect(user!.images).toEqual([{ mediaType: "image/png", data: png, label: "A-101, page 1, region" }]);
    expect(reply!.text).toContain("attached 1 image");
    client.ws.close();
  });

  it("lists external agents and runs a chat with one over ACP", async () => {
    const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
    const agents = new AgentRegistry().add(new AcpAgent({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: true }, { clientVersion: "test" }));
    const c = await boot({ agents });
    const client = connect(c.port, "secret-token");
    await client.open;
    const list = (await client.call("agents.list")) as { id: string; kind: string; status: string }[];
    expect(list.map((a) => [a.id, a.kind, a.status])).toEqual([["native", "native", "ready"], ["fake", "acp", "ready"]]);
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = mkdtempSync(join(tmpdir(), "t3-ws-acp-"));
    writeFileSync(join(root, "notes.txt"), "a\nb\n");
    const [project] = (await client.call("project.list")) as { id: string }[];
    await client.call("project.update", { id: project!.id, rootFolder: root });
    const conv = (await client.call("conversation.create", { projectId: project!.id })) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, agentId: "fake", text: "hello" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished" || e.type === "run.failed"));
    expect(events().at(-1)!.type).toBe("run.finished");
    expect(events().some((e) => e.type === "message.delta" && e.from.id === "fake")).toBe(true);
    client.ws.close();
  }, 20_000);

  it("switches an external agent on and off; turning on needs its notice read", async () => {
    const { AgentStateStore } = await import("../src/agents/state.js");
    const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
    const agents = new AgentRegistry().add(new AcpAgent({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: false }, { clientVersion: "t", state: new AgentStateStore(), meta: { source: "known", notice: "Your plan applies." } }));
    const c = await boot({ agents });
    const client = connect(c.port, "secret-token");
    await client.open;
    await expect(client.call("agents.setEnabled", { id: "fake", enabled: true })).rejects.toThrow(/accept .*notice/);
    expect(await client.call("agents.setEnabled", { id: "fake", enabled: true, acceptNotice: true })).toMatchObject({ status: "ready", enabled: true });
    expect(await client.call("agents.check", { id: "fake" })).toMatchObject({ version: process.version });
    expect(await client.call("agents.setEnabled", { id: "fake", enabled: false })).toMatchObject({ status: "unavailable", detail: "turned off" });
    await expect(client.call("agents.setEnabled", { id: "native", enabled: false })).rejects.toThrow(/cannot be turned off/);
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("agents.setEnabled", { id: "fake", enabled: true })).rejects.toThrow(/CLI token cannot/);
    client.ws.close();
    cli.ws.close();
  });

  it("reads and saves the run guard settings, for the UI token only", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const { settings, defaults } = (await client.call("guards.get")) as { settings: Record<string, unknown>; defaults: Record<string, unknown> };
    expect(settings).toEqual(defaults);
    expect(defaults).toMatchObject({ toolLoop: true, idleFirstMs: 300_000, idleNextMs: 120_000, budgetTokens: null });
    const saved = await client.call("guards.set", { settings: { ...settings, budgetTokens: 20_000, disabledAccounts: ["mock"] } });
    expect(saved).toMatchObject({ budgetTokens: 20_000, disabledAccounts: ["mock"] });
    expect(((await client.call("guards.get")) as { settings: unknown }).settings).toEqual(saved);
    await expect(client.call("guards.set", { settings: { ...settings, runTimeoutMs: -5 } })).rejects.toThrow(/runTimeoutMs/);
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("guards.get")).rejects.toThrow(/CLI token cannot/);
    await expect(cli.call("guards.set", { settings })).rejects.toThrow(/CLI token cannot/);
    client.ws.close();
    cli.ws.close();
  });
  it("adds, edits and deletes memories, inspects the context and compacts, for the UI token only", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [project] = (await client.call("project.list")) as { id: string }[];
    const conv = (await client.call("conversation.create", { projectId: project!.id })) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    const mem = (await client.call("memory.create", { projectId: project!.id, body: "Levels follow L01, L02.", source: { conversationId: conv.id, messageId: "msg_x" } })) as { id: string; status: string; kind: string };
    expect(mem).toMatchObject({ status: "active", kind: "fact" });
    await client.call("memory.create", { projectId: null, kind: "preference", body: "Answer briefly." });
    await expect(client.call("memory.create", { projectId: "nope", body: "x" })).rejects.toThrow(/Project not found/);
    await expect(client.call("memory.create", { projectId: null, body: "  " })).rejects.toThrow(/body/);
    expect(((await client.call("memory.list", { projectId: project!.id })) as unknown[]).length).toBe(2);
    expect(await client.call("memory.update", { id: mem.id, body: "Levels: L01, L02." })).toMatchObject({ body: "Levels: L01, L02." });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    expect(events().some((e) => e.type === "memory.write")).toBe(true);

    await client.call("provider.models", { accountId: "mock" });
    const snap = (await client.call("context.inspect", { conversationId: conv.id, accountId: "mock", model: "mock-echo" })) as { window: number; blocks: { kind: string; count?: number }[] };
    expect(snap.window).toBe(32_000);
    expect(snap.blocks.find((b) => b.kind === "memories")?.count).toBe(2);

    const { settings, defaults } = (await client.call("context.settings")) as { settings: Record<string, unknown>; defaults: Record<string, unknown> };
    expect(settings).toEqual(defaults);
    await expect(client.call("context.setSettings", { settings: { ...settings, compactAt: 2 } })).rejects.toThrow(/compactAt/);
    await client.call("context.setSettings", { settings: { compactAt: 0.5, keepTurns: 1, windowOverride: 300 } });
    for (const text of ["First", "Second", "Third"].map((w) => `${w} question about the walls on level L01. ${"Fire rating and finish. ".repeat(12)}`)) {
      const before = events().filter((e) => e.type === "run.finished").length;
      await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text });
      await client.until(() => events().filter((e) => e.type === "run.finished").length > before);
    }
    const compacted = events().find((e) => e.type === "context.compacted");
    expect(compacted?.payload).toMatchObject({ method: "extract", window: 300 });

    expect(await client.call("memory.delete", { id: mem.id })).toEqual({ ok: true });
    const cli = connect(c.port, "cli-token");
    await cli.open;
    for (const m of ["memory.list", "memory.create", "memory.update", "memory.delete", "context.inspect", "context.setSettings"]) {
      await expect(cli.call(m, {})).rejects.toThrow(/CLI token cannot/);
    }
    client.ws.close();
    cli.ws.close();
  });
});
