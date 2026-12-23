import type { BusEvent, ChangeSet, ServerMessage } from "@t3lab/protocol";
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
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { CAD_DRY_RUN_TOOLS, DRY_RUN_TOOLS, fakeAddin, fakeDrawing, fakeModel, freePorts, type FakeAddin } from "./fakeHostAddin.js";

let core: Core | undefined;
let addin: FakeAddin | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
  await addin?.close();
  addin = undefined;
});

async function boot(extra: { agents?: AgentRegistry; revit?: HostToolServer; revitPorts?: { min: number; max: number }; autocad?: HostToolServer; autocadPorts?: { min: number; max: number } } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  if (extra.revit) tools.add(extra.revit);
  if (extra.autocad) tools.add(extra.autocad);
  // Chats in Ask, as these cases expect (an IT policy cap now; a user picks Accept edits or Auto).
  core = await startCore({ ...loadConfig({}), port: 0, token: "secret-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, policy: { maxMode: "ask" }, ...(extra.agents ? { agents: extra.agents } : {}), ...(extra.revitPorts || extra.autocadPorts ? { hosts: { ports: { ...(extra.revitPorts ? { revit: extra.revitPorts } : {}), ...(extra.autocadPorts ? { autocad: extra.autocadPorts } : {}) }, tokenFile: null } } : {}) });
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

  it("deletes a project with its knowledge bases and memories, keeps its chats, and never the last one", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [first] = (await client.call("project.list")) as { id: string }[];
    await expect(client.call("project.delete", { id: first!.id })).rejects.toThrow(/last project/);
    const other = (await client.call("project.create", { name: "Other" })) as { id: string };
    const conv = (await client.call("conversation.create", { projectId: other.id })) as { id: string };
    await client.call("knowledge.create", { projectId: other.id, name: "Specs" });
    await client.call("memory.create", { projectId: other.id, kind: "fact", body: "Levels are named L01, L02" });
    expect(await client.call("project.delete", { id: other.id })).toEqual({ ok: true });
    expect(((await client.call("project.list")) as { id: string }[]).map((p) => p.id)).toEqual([first!.id]);
    expect(((await client.call("conversation.list")) as { id: string; projectId: string | null }[]).find((x) => x.id === conv.id)?.projectId).toBeNull();
    expect(((await client.call("memory.list", {})) as { body: string }[]).some((m) => m.body.startsWith("Levels"))).toBe(false);
    await expect(client.call("project.delete", { id: other.id })).rejects.toThrow(/not found/);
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

    // changeset.exclude takes itemId or itemIds, not both and not neither.
    const id = set!.items[0]!.id;
    const excluded = async (params: object) => ((await client.call("changeset.exclude", { changeSetId: set!.id, ...params })) as { items: { excluded: boolean }[] }).items[0]!.excluded;
    expect(await excluded({ itemIds: [id], excluded: true })).toBe(true);
    expect(await excluded({ itemId: id, excluded: false })).toBe(false);
    await expect(excluded({ excluded: true })).rejects.toThrow(/itemId or itemIds/);
    await expect(excluded({ itemId: id, itemIds: [id], excluded: true })).rejects.toThrow(/itemId or itemIds/);

    await client.call("changeset.apply", { changeSetId: set!.id });
    expect(readFileSync(join(root, "notes/mock-note.txt"), "utf8")).toBe(content.after);
    await client.until(() => events().some((e) => e.type === "changeset.applied"));
    await expect(client.call("changeset.apply", { changeSetId: "cs_NOPE" })).rejects.toThrow(/not found/);
    client.ws.close();
    cli.ws.close();
  });

  it("a Revit write from the chat asks first, then runs in the external add-in; the CLI token cannot answer the ask", async () => {
    const ports = await freePorts(1);
    addin = await fakeAddin(ports.min, {
      tools: [{ name: "set_parameter", description: "Set parameter values", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } }],
      onCall: (_name, args) => ({ changed: (args.element_ids as number[]).length, values: args.values }),
    });
    const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await revit.refresh();
    const c = await boot({ revit });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    // The offline mock turns this into revit__set_parameter.
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set Comments of 1001, 1002 to Checked" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "permission.requested"));
    const ask = events().find((e) => e.type === "permission.requested")!.payload as { requestId: string; toolId: string };
    expect(ask.toolId).toBe("revit__set_parameter");
    expect(addin.calls.filter((x) => x.method === "tools/call")).toEqual([]);
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("permission.respond", { requestId: ask.requestId, decision: "allow_once" })).rejects.toThrow(/CLI token cannot/);
    await client.call("permission.respond", { requestId: ask.requestId, decision: "allow_once" });
    await client.until(() => events().some((e) => e.type === "run.finished"));
    const call = addin.calls.find((x) => x.method === "tools/call")!;
    expect(call.params).toMatchObject({ name: "set_parameter", arguments: { element_ids: [1001, 1002], values: { Comments: "Checked" } } });
    const result = events().find((e) => e.type === "tool.result")!.payload as { text?: string; isError?: boolean };
    expect(JSON.stringify(result)).toContain('\\"changed\\":2');
    // No change set: the add-in made the change (one Undo step in Revit).
    expect(await client.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    client.ws.close();
    cli.ws.close();
  });

  it("with an add-in that has dry_run, a Revit write from the chat is previewed without asking, staged, and applied from the change set", async () => {
    const ports = await freePorts(1);
    const model = fakeModel();
    addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.2.0" });
    const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await revit.refresh();
    const c = await boot({ revit, revitPorts: ports });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set Comments of 1001, 1002 to Checked" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    // A preview only proposes: no permission card, and the model is not changed.
    expect(events().some((e) => e.type === "permission.requested")).toBe(false);
    expect(events().find((e) => e.type === "tool.call")!.payload).toMatchObject({ toolId: "revit__set_parameter", staged: true });
    expect(JSON.stringify(events().find((e) => e.type === "tool.result")!.payload)).toMatch(/Staged a preview of set_parameter/);
    expect(model.elements.get(1001)!.params.Comments).toBeNull();
    const [set] = (await client.call("changeset.list", { conversationId: conv.id })) as ChangeSet[];
    expect(set).toMatchObject({ target: "revit", state: "open", preview: { tool: "set_parameter", canApply: true } });
    const applied = (await client.call("changeset.apply", { changeSetId: set!.id })) as ChangeSet;
    expect(applied.state).toBe("applied");
    expect(model.elements.get(1001)!.params.Comments).toBe("Checked");
    expect(addin.calls.filter((x) => x.method === "tools/call" && (x.params!.arguments as Record<string, unknown>).preview_token === set!.preview!.token)).toHaveLength(1);
    // The default project checks ran after Apply (Revit warnings did not grow).
    expect(applied.checks).toEqual([expect.objectContaining({ kind: "revit_warnings", status: "passed", before: 3, after: 3 })]);
    client.ws.close();
  });

  it("with an AutoCAD add-in that has dry_run, an AutoCAD write from the chat is previewed, staged and applied through the AutoCAD client", async () => {
    const ports = await freePorts(1);
    const drawing = fakeDrawing();
    addin = await fakeAddin(ports.min, { app: "T3LabCAD", tools: CAD_DRY_RUN_TOOLS, drawing, version: "1.1.0", activeDocument: "C:\\Proj\\Plan.dwg" });
    const autocad = new HostToolServer(new HostClient("autocad", { ports, tokenFile: null }));
    await autocad.refresh();
    const c = await boot({ autocad, autocadPorts: ports });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set layer of handles 2F1, 2F4 to A-WALL" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(events().some((e) => e.type === "permission.requested")).toBe(false);
    expect(events().find((e) => e.type === "tool.call")!.payload).toMatchObject({ toolId: "autocad__update_entities", staged: true });
    expect(drawing.entities.get("2F1")!.layer).toBe("0");
    const [set] = (await client.call("changeset.list", { conversationId: conv.id })) as ChangeSet[];
    expect(set).toMatchObject({ target: "autocad", state: "open", document: { title: "Plan.dwg" }, preview: { tool: "update_entities", canApply: true, fidelity: "executed" } });
    const applied = (await client.call("changeset.apply", { changeSetId: set!.id })) as ChangeSet;
    expect(applied).toMatchObject({ state: "applied", undoName: "T3Lab: Modify entities", preview: { verify: { outcome: "verified" } } });
    expect(drawing.entities.get("2F1")!.layer).toBe("A-WALL");
    expect(addin.calls.filter((x) => x.method === "tools/call").map((x) => x.params!.arguments)).toEqual([
      { handles: ["2F1", "2F4"], set: { layer: "A-WALL" }, dry_run: true },
      { handles: ["2F1", "2F4"], set: { layer: "A-WALL" }, preview_token: set!.preview!.token },
    ]);
    client.ws.close();
  });

  it("with an AutoCAD add-in without dry_run, the AutoCAD write asks first and then runs directly", async () => {
    const ports = await freePorts(1);
    const drawing = fakeDrawing();
    addin = await fakeAddin(ports.min, { app: "T3LabCAD", tools: CAD_DRY_RUN_TOOLS, drawing, version: "1.0.0", capabilities: [] });
    const autocad = new HostToolServer(new HostClient("autocad", { ports, tokenFile: null }));
    await autocad.refresh();
    const c = await boot({ autocad, autocadPorts: ports });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set layer of handles 2F1 to A-WALL" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "permission.requested"));
    expect(addin.calls.filter((x) => x.method === "tools/call")).toEqual([]);
    const ask = events().find((e) => e.type === "permission.requested")!.payload as { requestId: string };
    await client.call("permission.respond", { requestId: ask.requestId, decision: "allow_once" });
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(addin.calls.filter((x) => x.method === "tools/call").map((x) => x.params!.arguments)).toEqual([{ handles: ["2F1"], set: { layer: "A-WALL" } }]);
    expect(drawing.entities.get("2F1")!.layer).toBe("A-WALL");
    expect(await client.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    client.ws.close();
  });

  it("when the add-in answers dry_run_unsupported, the Revit write asks first and then runs directly", async () => {
    const ports = await freePorts(1);
    const model = fakeModel();
    model.unsupported = ["set_parameter"];
    addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.2.0" });
    const revit = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await revit.refresh();
    const c = await boot({ revit, revitPorts: ports });
    const client = connect(c.port, "secret-token");
    await client.open;
    const conv = (await client.call("conversation.create")) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "set Comments of 1001, 1002 to Checked" });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    await client.until(() => events().some((e) => e.type === "permission.requested"));
    expect(model.elements.get(1001)!.params.Comments).toBeNull();
    const ask = events().find((e) => e.type === "permission.requested")!.payload as { requestId: string };
    await client.call("permission.respond", { requestId: ask.requestId, decision: "allow_once" });
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(addin.calls.filter((x) => x.method === "tools/call").map((x) => x.params!.arguments)).toEqual([
      { element_ids: [1001, 1002], values: { Comments: "Checked" }, dry_run: true },
      { element_ids: [1001, 1002], values: { Comments: "Checked" } },
    ]);
    expect(model.elements.get(1001)!.params.Comments).toBe("Checked");
    expect(await client.call("changeset.list", { conversationId: conv.id })).toEqual([]);
    client.ws.close();
  });

  it("refuses to start a batch over closed files with a clear message; the CLI token cannot touch batches", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "t3-srv-batch-"));
    const folder = join(dir, "models");
    mkdirSync(folder);
    for (const n of ["A.rvt", "B.rvt"]) writeFileSync(join(folder, n), "");
    const c = await boot();
    const cli = connect(c.port, "cli-token");
    const client = connect(c.port, "secret-token");
    await Promise.all([cli.open, client.open]);
    const tools = (await cli.call("tools.list")) as { id: string }[];
    expect(tools.find((t) => t.id === "revit__propose_batch")).toBeUndefined();
    for (const m of ["batch.start", "batch.apply", "batch.cancel", "batch.list", "batch.scan", "batch.discard", "batch.subscribe"]) {
      await expect(cli.call(m, { id: "x", save: { mode: "inPlace" }, folder })).rejects.toThrow(/CLI token cannot/);
    }
    expect(((await client.call("batch.scan", { folder })) as { files: unknown[] }).files).toHaveLength(2);
    await expect(client.call("batch.start", { folder, task: { kind: "check", checks: ["counts"] } })).rejects.toThrow(/not available with the T3Lab Revit MCP add-in/);
    cli.ws.close();
    client.ws.close();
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
  it("compacts a chat on request: older turns become a summary, the recent ones stay whole", async () => {
    const c = await boot();
    const client = connect(c.port, "secret-token");
    await client.open;
    const [project] = (await client.call("project.list")) as { id: string }[];
    const conv = (await client.call("conversation.create", { projectId: project!.id })) as { id: string };
    await client.call("events.subscribe", { conversationId: conv.id });
    const events = () => client.inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    // Too little yet: one turn.
    await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "First question about the doors." });
    await client.until(() => events().some((e) => e.type === "run.finished"));
    expect(await client.call("context.compact", { conversationId: conv.id })).toMatchObject({ compacted: false, reason: expect.stringMatching(/nothing older/) });
    for (const w of ["Second", "Third", "Fourth"]) {
      const before = events().filter((e) => e.type === "run.finished").length;
      await client.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: `${w} question about the doors on level L02. ${"Fire rating and hardware. ".repeat(10)}` });
      await client.until(() => events().filter((e) => e.type === "run.finished").length > before);
    }
    // The model comes from the chat's last run.
    const r = (await client.call("context.compact", { conversationId: conv.id })) as { compacted: boolean; turns: number; tokensBefore: number; tokensAfter: number };
    expect(r).toMatchObject({ compacted: true, turns: 2 });
    expect(r.tokensAfter).toBeLessThan(r.tokensBefore);
    await client.until(() => events().some((e) => e.type === "context.compacted"));
    expect(events().find((e) => e.type === "context.compacted")?.payload).toMatchObject({ method: "extract", turns: 2 });
    await expect(client.call("context.compact", { conversationId: "nope" })).rejects.toThrow(/not found/);
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("context.compact", { conversationId: conv.id })).rejects.toThrow(/CLI token cannot/);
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
