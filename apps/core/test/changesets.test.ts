import type { BusEvent, ChangeSet, ChangeSetEventPayload, FileChangeItem, ChatRequest, PermissionRequestedPayload, ProviderAdapter, StreamEvent, ToolCallPayload } from "@t3lab/protocol";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent } from "../src/agents/acp.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

function scripted(turns: ((req: ChatRequest) => StreamEvent[])[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      yield* (turns[seen.length - 1] ?? (() => [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent]))(req);
    },
  };
  return { adapter, seen };
}

const callTool = (id: string, name: string, args: unknown): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
  { type: "finish", reason: "tool_calls" },
];

/** The text the model got back for its last tool call. */
const lastResult = (req: ChatRequest) => ((req.messages.at(-1)!.parts[0] as { content: { text: string }[] }).content[0]!.text);

let runners: Runner[] = [];
afterEach(async () => {
  await Promise.all(runners.map((r) => r.closeSessions()));
  runners = [];
});

function setup(opts: { adapter?: ProviderAdapter; dir?: string | null; agents?: AgentRegistry } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  if (opts.adapter) reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, opts.adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  // Ask (an IT policy cap): staged writes wait in the change set, other writes ask.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const root = mkdtempSync(join(tmpdir(), "t3-cs-"));
  writeFileSync(join(root, "spec.txt"), "line 1\nline 2\nline 3\n");
  const project = store.createProject("P", "", root);
  const conv = store.createConversation("C", project.id);
  const rootFor = (id: string) => {
    const c = store.getConversation(id);
    return c?.projectId ? (store.getProject(c.projectId)?.rootFolder ?? null) : null;
  };
  const changes = new ChangeSets({ dir: opts.dir ?? null, bus, rootFor });
  const runner = new Runner(store, bus, reg, tools, permissions, { changes, ...(opts.agents ? { agents: opts.agents } : {}) });
  runners.push(runner);
  const asked: PermissionRequestedPayload[] = [];
  bus.subscribeAll((e) => {
    if (e.type !== "permission.requested") return;
    asked.push(e.payload as PermissionRequestedPayload);
    setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, "allow_once"), 5);
  });
  const send = (text = "go") => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done;
  const csEvents = () => store.events(conv.id).filter((e) => e.type.startsWith("changeset.")) as BusEvent<ChangeSetEventPayload>[];
  return { store, bus, runner, changes, root, conv, send, asked, csEvents, rootFor };
}

describe("file change sets (5.8)", () => {
  it("stages a write instead of writing, without asking, and later reads see the staged text", async () => {
    const { adapter, seen } = scripted([
      () => callTool("w1", "files__write", { path: "spec.txt", text: "line 1\nline two\nline 3\n" }),
      () => callTool("w2", "files__write", { path: "out/new.txt", text: "hello" }),
      () => callTool("r1", "files__read", { path: "spec.txt" }),
      () => callTool("l1", "files__list", { path: "out" }),
    ]);
    const { root, conv, changes, send, asked, csEvents, store } = setup({ adapter });
    await send("edit the spec");

    expect(asked).toHaveLength(0);
    expect(readFileSync(join(root, "spec.txt"), "utf8")).toBe("line 1\nline 2\nline 3\n");
    expect(existsSync(join(root, "out/new.txt"))).toBe(false);
    expect(lastResult(seen[1]!)).toMatch(/^Staged spec.txt .*\+1 −1 lines.*not in the project folder yet/);
    expect(lastResult(seen[3]!)).toContain("line two");
    expect(lastResult(seen[3]!)).toContain("staged version");
    expect(lastResult(seen[4]!)).toBe("new.txt (staged, not applied yet)");
    const call = store.events(conv.id).find((e) => e.type === "tool.call")!.payload as ToolCallPayload;
    expect(call.staged).toBe(true);

    const set = changes.open(conv.id)!;
    expect((set.items as FileChangeItem[]).map((i) => [i.path, i.op, i.mode, i.status, i.added, i.removed])).toEqual([
      ["spec.txt", "replace", "staged", "pending", 1, 1],
      ["out/new.txt", "create", "staged", "pending", 1, 0],
    ]);
    expect(changes.content(set.id, set.items[0]!.id)).toEqual({ before: "line 1\nline 2\nline 3\n", after: "line 1\nline two\nline 3\n" });
    expect(csEvents().map((e) => e.type)).toEqual(["changeset.updated", "changeset.updated"]);
    expect(csEvents().at(-1)!.payload.changeSet.items).toHaveLength(2);
    expect(csEvents()[0]!.runId).toBeTruthy();
  });

  it("keeps one item per file: a second write to the same file replaces the staged text", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "a.txt", text: "one" }),
      () => callTool("w2", "files__write", { path: "a.txt", text: "two" }),
    ]);
    const { conv, changes, send } = setup({ adapter });
    await send();
    const set = changes.open(conv.id)!;
    expect(set.items).toHaveLength(1);
    expect(changes.content(set.id, set.items[0]!.id).after).toBe("two");
  });

  it("applies the items that are not excluded, and records it", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "a.txt", text: "A" }),
      () => callTool("w2", "files__write", { path: "b.txt", text: "B" }),
    ]);
    const { root, conv, changes, send, csEvents } = setup({ adapter });
    await send();
    const set = changes.open(conv.id)!;
    changes.exclude(set.id, set.items[1]!.id, true);
    const done = await changes.apply(set.id);
    expect(done.state).toBe("applied");
    expect(done.items.map((i) => i.status)).toEqual(["applied", "discarded"]);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("A");
    expect(existsSync(join(root, "b.txt"))).toBe(false);
    expect(changes.open(conv.id)).toBeUndefined();
    expect(csEvents().map((e) => e.type)).toEqual(["changeset.updated", "changeset.updated", "changeset.updated", "changeset.applied"]);
    await expect(changes.apply(set.id)).rejects.toThrow(/already applied/);
  });

  it("leaves several items out in one step with one event; an unknown id changes none", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "a.txt", text: "A" }),
      () => callTool("w2", "files__write", { path: "b.txt", text: "B" }),
    ]);
    const { conv, changes, send, csEvents } = setup({ adapter });
    await send();
    const set = changes.open(conv.id)!;
    const ids = set.items.map((i) => i.id);
    const before = csEvents().length;
    expect(() => changes.exclude(set.id, [ids[0]!, "chg_NOPE"], true)).toThrow("Change not found");
    expect(changes.get(set.id).items.map((i) => i.excluded)).toEqual([false, false]);
    expect(csEvents()).toHaveLength(before);
    changes.exclude(set.id, ids, true);
    expect(changes.get(set.id).items.map((i) => i.excluded)).toEqual([true, true]);
    expect(csEvents()).toHaveLength(before + 1);
    changes.exclude(set.id, ids, false);
    expect(changes.get(set.id).items.map((i) => i.excluded)).toEqual([false, false]);
  });

  it("discards: nothing reaches the folder, and the next write opens a new set", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "a.txt", text: "A" }),
      () => [{ type: "text_delta", text: "ok" }, { type: "finish", reason: "stop" }],
      () => callTool("w2", "files__write", { path: "a.txt", text: "A2" }),
    ]);
    const { root, conv, changes, send, csEvents } = setup({ adapter });
    await send();
    const first = changes.open(conv.id)!;
    const dropped = await changes.discard(first.id);
    expect(dropped.state).toBe("discarded");
    expect(dropped.items[0]!.status).toBe("discarded");
    expect(existsSync(join(root, "a.txt"))).toBe(false);
    expect(csEvents().at(-1)!.type).toBe("changeset.discarded");
    await send();
    const second = changes.open(conv.id)!;
    expect(second.id).not.toBe(first.id);
    expect(changes.list(conv.id).map((s) => s.state)).toEqual(["open", "discarded"]);
  });

  it("refuses an item whose file changed on disk since it was staged, and writes the rest", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "spec.txt", text: "mine" }),
      () => callTool("w2", "files__write", { path: "new.txt", text: "fresh" }),
    ]);
    const { root, conv, changes, send } = setup({ adapter });
    await send();
    writeFileSync(join(root, "spec.txt"), "someone else edited this");
    const done = await changes.apply(changes.open(conv.id)!.id);
    expect(done.items.map((i) => i.status)).toEqual(["conflict", "applied"]);
    expect(done.items[0]!.message).toMatch(/changed on disk/);
    expect(readFileSync(join(root, "spec.txt"), "utf8")).toBe("someone else edited this");
    expect(readFileSync(join(root, "new.txt"), "utf8")).toBe("fresh");
  });

  it("asks and writes at once when staging is off", async () => {
    const { adapter } = scripted([() => callTool("w1", "files__write", { path: "a.txt", text: "A" })]);
    const { root, conv, changes, send, asked } = setup({ adapter });
    changes.setSettings({ stageWrites: false });
    await send();
    expect(asked).toHaveLength(1);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("A");
    expect(changes.open(conv.id)).toBeUndefined();
  });

  it("keeps sets and overlays on disk, so a restart still has them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-csdir-"));
    const { adapter } = scripted([() => callTool("w1", "files__write", { path: "a.txt", text: "A" })]);
    const { conv, send, bus, rootFor, changes } = setup({ adapter, dir });
    changes.setSettings({ stageWrites: true });
    await send();
    const again = new ChangeSets({ dir, bus, rootFor });
    expect(again.settings()).toEqual({ stageWrites: true });
    const set = again.open(conv.id)!;
    expect((set.items[0] as FileChangeItem).path).toBe("a.txt");
    expect(again.content(set.id, set.items[0]!.id)).toEqual({ before: null, after: "A" });
    expect(existsSync(join(dir, conv.id, set.id, "files", set.items[0]!.id))).toBe(true);
    // A set can be found by id alone, as the RPCs do.
    const fresh = new ChangeSets({ dir, bus, rootFor });
    expect((await fresh.apply(set.id)).state).toBe("applied");
  });
});

describe("external agent writes: snapshot and undo (5.8)", () => {
  const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
  const cfg: AcpAgentConfig = { id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: true };
  const acpSetup = () => setup({ agents: new AgentRegistry().add(new AcpAgent(cfg, { clientVersion: "test" })) });
  const sendAgent = (s: ReturnType<typeof acpSetup>, text: string) => s.runner.send({ conversationId: s.conv.id, agentId: "fake", text }).done;

  it("keeps the old text before an approved write and puts it back on Undo", async () => {
    const s = acpSetup();
    writeFileSync(join(s.root, "report.md"), "old report\n");
    await sendAgent(s, "write the report");
    expect(readFileSync(join(s.root, "report.md"), "utf8")).toBe("# Report\n14 clashes");
    const set = s.changes.open(s.conv.id)!;
    const item = set.items[0]!;
    expect(item).toMatchObject({ path: "report.md", op: "replace", mode: "written", status: "applied", from: { kind: "agent", id: "fake" } });
    expect(s.changes.content(set.id, item.id)).toEqual({ before: "old report\n", after: "# Report\n14 clashes" });
    expect(() => s.changes.exclude(set.id, item.id, true)).toThrow(/undone instead/);
    const undone = await s.changes.undo(set.id, item.id);
    expect(undone.items[0]!.status).toBe("undone");
    expect(readFileSync(join(s.root, "report.md"), "utf8")).toBe("old report\n");
    expect(s.csEvents().map((e) => e.type)).toEqual(["changeset.updated", "changeset.updated"]);
  }, 20_000);

  it("Undo of a new file deletes it, and refuses when the file changed since", async () => {
    const s = acpSetup();
    await sendAgent(s, "write the report");
    const set = s.changes.open(s.conv.id)!;
    expect((set.items[0] as { op?: string }).op).toBe("create");
    writeFileSync(join(s.root, "report.md"), "edited by hand");
    await expect(s.changes.undo(set.id, set.items[0]!.id)).rejects.toThrow(/changed after the agent wrote it/);
    writeFileSync(join(s.root, "report.md"), "# Report\n14 clashes");
    await s.changes.undo(set.id, set.items[0]!.id);
    expect(existsSync(join(s.root, "report.md"))).toBe(false);
    // Apply on a set with only written items just closes it.
    const closed = await s.changes.apply(set.id);
    expect(closed.state).toBe("applied");
    expect(closed.items[0]!.status).toBe("undone");
  }, 20_000);
});

describe("change set list helpers", () => {
  it("overlap (T26): two chats of one project staged the same file; Apply is refused, then allowed with acceptOverlap", async () => {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const root = mkdtempSync(join(tmpdir(), "t3-ov-"));
    writeFileSync(join(root, "spec.txt"), "old\n");
    const project = store.createProject("P", "", root);
    const a = store.createConversation("Architecture", project.id);
    const b = store.createConversation("Structure", project.id);
    const other = store.createConversation("Elsewhere", store.createProject("Q", "", root).id);
    const changes = new ChangeSets({
      dir: null,
      bus,
      rootFor: () => root,
      projectConversations: (id) => store.listConversations(store.getConversation(id)!.projectId!).map((c) => c.id),
      conversationTitle: (id) => store.getConversation(id)?.title,
    });
    const agent = { kind: "agent", id: "x" } as const;
    await changes.stage(a.id, "spec.txt", "from A\n", agent);
    await changes.stage(a.id, "a-only.txt", "A\n", agent);
    await changes.stage(b.id, "spec.txt", "from B\n", agent);
    await changes.stage(other.id, "spec.txt", "other project\n", agent);
    const setA = changes.open(a.id)!;
    const setB = changes.open(b.id)!;

    expect(changes.overlaps(setA.id)).toEqual([{ key: "file:spec.txt", kind: "file", setIds: [setA.id, setB.id], conversations: [{ id: b.id, title: "Structure" }] }]);
    await expect(changes.apply(setA.id)).rejects.toMatchObject({ code: "changeset_overlap", message: expect.stringMatching(/also changes 1 file .*also changed in: "Structure".*Nothing was changed/) });
    expect(readFileSync(join(root, "spec.txt"), "utf8")).toBe("old\n");
    expect(changes.get(setA.id).state).toBe("open");

    // Leaving the shared file out ends the overlap.
    changes.exclude(setA.id, setA.items[0]!.id, true);
    expect(changes.overlaps(setA.id)).toEqual([]);
    changes.exclude(setA.id, setA.items[0]!.id, false);

    const done = await changes.apply(setA.id, { acceptOverlap: true });
    expect(done.state).toBe("applied");
    expect(readFileSync(join(root, "spec.txt"), "utf8")).toBe("from A\n");
    // A is no longer open, so B overlaps nothing (its own Apply then finds the file changed on disk).
    expect(changes.overlaps(setB.id)).toEqual([]);
    expect((await changes.apply(setB.id)).items.map((i) => i.status)).toEqual(["conflict"]);
  });

  it("lists sets newest first", async () => {
    const { adapter } = scripted([() => callTool("w1", "files__write", { path: "a.txt", text: "A" })]);
    const { conv, changes, send } = setup({ adapter });
    await send();
    const sets: ChangeSet[] = changes.list(conv.id);
    expect(sets).toHaveLength(1);
    expect(sets[0]!.target).toBe("files");
  });
});
