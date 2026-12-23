/**
 * artifacts.export (roadmap/e-artifacts.md E.4.4, A17): an artifact becomes a file in the project
 * folder through the change set, as files.write does.
 */
import type { Actor, ChatRequest, FileChangeItem, PermissionRequestedPayload, ProviderAdapter, StreamEvent, ToolCallPayload } from "@t3lab/protocol";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { artifactContentCsp } from "../src/artifacts/framePage.js";
import { ArtifactService } from "../src/artifacts/service.js";
import { ArtifactStore } from "../src/artifacts/store.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ArtifactsServer, exportContent } from "../src/tools/artifacts.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { CallContext } from "../src/tools/types.js";

const MODEL: Actor = { kind: "model", id: "p:test-model", label: "test-model" };
const REPORT = "# Door report\n\n| Door | Rating |\n|---|---|\n| D1 | EI60 |\n\nCửa tầng 2.";
const PAGE = "<html><head><title>Calc</title></head><body><script>1</script></body></html>";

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

const lastResult = (req: ChatRequest) => ((req.messages.at(-1)!.parts[0] as { content: { text: string }[] }).content[0]!.text);

let runners: Runner[] = [];
afterEach(async () => {
  await Promise.all(runners.map((r) => r.closeSessions()));
  runners = [];
});

function setup(adapter: ProviderAdapter, mode?: "auto" | "accept-edits" | "read-only") {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const artifacts = new ArtifactService(new ArtifactStore(db), bus);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new ArtifactsServer(artifacts));
  // Ask by default (an IT policy cap); Read-only is a policy cap too; Auto and Accept edits are the chat's own.
  const permissions = new PermissionEngine({ policy: { maxMode: mode === "read-only" ? "read-only" : mode ? "auto" : "ask" } });
  const root = mkdtempSync(join(tmpdir(), "t3-artexp-"));
  const project = store.createProject("P", "", root);
  const conv = store.createConversation("C", project.id);
  const other = store.createConversation("Other", project.id);
  if (mode === "auto" || mode === "accept-edits") permissions.setMode(mode, conv.id);
  const rootFor = (id: string) => {
    const c = store.getConversation(id);
    return c?.projectId ? (store.getProject(c.projectId)?.rootFolder ?? null) : null;
  };
  const changes = new ChangeSets({ dir: null, bus, rootFor });
  const runner = new Runner(store, bus, reg, tools, permissions, { changes });
  runners.push(runner);
  const asked: PermissionRequestedPayload[] = [];
  bus.subscribeAll((e) => {
    if (e.type !== "permission.requested") return;
    asked.push(e.payload as PermissionRequestedPayload);
    setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, "allow_once"), 5);
  });
  const md = artifacts.create(conv.id, { title: "Door report", type: "markdown", text: REPORT }, { author: MODEL }).artifact.id;
  artifacts.update(conv.id, { id: md, replace: [{ old: "EI60", new: "EI90" }] }, { author: MODEL });
  const html = artifacts.create(conv.id, { title: "Calc", type: "html", text: PAGE }, { author: MODEL }).artifact.id;
  const csv = artifacts.create(conv.id, { title: "Doors", type: "csv", text: "Door,Rating\nD1,EI60\n" }, { author: MODEL }).artifact.id;
  const elsewhere = artifacts.create(other.id, { title: "Not here", type: "markdown", text: "x" }, { author: MODEL }).artifact.id;
  const send = () => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "export" }).done;
  return { store, artifacts, changes, root, conv, send, asked, ids: { md, html, csv, elsewhere } };
}

describe("artifacts.export (A17)", () => {
  it("in Ask, waits in the change set without asking; nothing reaches the folder until Apply", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([
      () => callTool("e1", "artifacts__export", { id: ids.md, path: "docs/report.md" }),
      () => callTool("e2", "artifacts__export", { id: ids.md, path: "docs/report-v1.md", version: 1 }),
      () => callTool("e3", "artifacts__export", { id: ids.html, path: "calc.html" }),
      () => callTool("r1", "files__read", { path: "docs/report.md" }),
    ]);
    const s = setup(adapter);
    ids = s.ids;
    await s.send();

    expect(s.asked).toHaveLength(0);
    expect(existsSync(join(s.root, "docs/report.md"))).toBe(false);
    expect(existsSync(join(s.root, "calc.html"))).toBe(false);
    expect(lastResult(seen[1]!)).toMatch(new RegExp(`^${ids.md} v2: Staged docs/report.md .*not in the project folder yet`));
    expect(lastResult(seen[4]!)).toContain("EI90");
    const call = s.store.events(s.conv.id).find((e) => e.type === "tool.call")!.payload as ToolCallPayload;
    expect(call).toMatchObject({ server: "artifacts", name: "export", staged: true });

    const set = s.changes.open(s.conv.id)!;
    expect((set.items as FileChangeItem[]).map((i) => [i.path, i.op, i.status])).toEqual([
      ["docs/report.md", "create", "pending"],
      ["docs/report-v1.md", "create", "pending"],
      ["calc.html", "create", "pending"],
    ]);
    expect(s.changes.content(set.id, set.items[0]!.id).after).toBe(REPORT.replace("EI60", "EI90"));
    expect(s.changes.content(set.id, set.items[1]!.id).after).toBe(REPORT);
    const page = s.changes.content(set.id, set.items[2]!.id).after!;
    expect(page.startsWith(`<html><head><meta http-equiv="Content-Security-Policy" content="${artifactContentCsp(true)}"><title>`)).toBe(true);

    await s.changes.apply(set.id);
    expect(readFileSync(join(s.root, "docs/report.md"), "utf8")).toBe(REPORT.replace("EI60", "EI90"));
    expect(readFileSync(join(s.root, "calc.html"), "utf8")).toContain("connect-src 'none'");
  });

  it("refuses a path outside the project and a protected path; nothing is staged or written", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([
      () => callTool("e1", "artifacts__export", { id: ids.md, path: "../outside.md" }),
      () => callTool("e2", "artifacts__export", { id: ids.md, path: ".git/hooks/pre-commit" }),
      () => callTool("e3", "artifacts__export", { id: ids.md, path: "mcp.json" }),
      () => callTool("e4", "artifacts__export", { id: ids.md, path: "model.rvt" }),
    ]);
    const s = setup(adapter);
    ids = s.ids;
    await s.send();
    // Outside the folder: the tool refuses (a staged tool does not ask).
    expect(lastResult(seen[1]!)).toMatch(/outside the project folder/);
    // Protected: the runner denies before the call.
    expect(lastResult(seen[2]!)).toMatch(/^Not allowed: Protected path \.git\/hooks\/pre-commit/);
    expect(lastResult(seen[3]!)).toMatch(/^Not allowed: Protected path mcp\.json/);
    expect(lastResult(seen[4]!)).toMatch(/^Not allowed: Protected path model\.rvt/);
    expect(s.changes.open(s.conv.id)).toBeUndefined();
    expect(existsSync(join(s.root, "..", "outside.md"))).toBe(false);
    expect(existsSync(join(s.root, ".git"))).toBe(false);
  });

  it("refuses an artifact of another chat, a deleted one, and a PDF of a non-markdown artifact", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([
      () => callTool("e1", "artifacts__export", { id: ids.elsewhere, path: "a.md" }),
      () => callTool("e2", "artifacts__export", { id: ids.csv, path: "doors.pdf" }),
      () => callTool("e3", "artifacts__export", { id: ids.html, path: "calc.html" }),
    ]);
    const s = setup(adapter);
    ids = s.ids;
    s.artifacts.remove(ids.html, { author: { kind: "user", id: "user", label: "You" } });
    await s.send();
    expect(lastResult(seen[1]!)).toMatch(/not found|another chat|this chat/i);
    expect(lastResult(seen[2]!)).toMatch(/Only a markdown artifact can be exported as PDF; this one is csv/);
    expect(lastResult(seen[3]!)).toMatch(/was deleted by the user/);
    expect(s.changes.open(s.conv.id)).toBeUndefined();
  });

  it("a .pdf path stages a PDF of a markdown artifact", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter } = scripted([() => callTool("e1", "artifacts__export", { id: ids.md, path: "out/report.pdf" })]);
    const s = setup(adapter);
    ids = s.ids;
    await s.send();
    const set = s.changes.open(s.conv.id)!;
    expect(set.items.map((i) => (i as FileChangeItem).path)).toEqual(["out/report.pdf"]);
    await s.changes.apply(set.id);
    const pdf = readFileSync(join(s.root, "out/report.pdf"));
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("in Auto, writes through the change set with Undo", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([() => callTool("e1", "artifacts__export", { id: ids.csv, path: "doors.csv" })]);
    const s = setup(adapter, "auto");
    ids = s.ids;
    await s.send();
    expect(s.asked).toHaveLength(0);
    expect(readFileSync(join(s.root, "doors.csv"), "utf8")).toBe("Door,Rating\nD1,EI60\n");
    expect(lastResult(seen[1]!)).toMatch(/ran it without asking; the user can undo it/);
    const set = s.changes.open(s.conv.id)!;
    await s.changes.undo(set.id, set.items[0]!.id);
    expect(existsSync(join(s.root, "doors.csv"))).toBe(false);
  });

  it("in Accept edits, an export into the project is an edit: written through the change set with Undo, no card", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([() => callTool("e1", "artifacts__export", { id: ids.csv, path: "doors.csv" })]);
    const s = setup(adapter, "accept-edits");
    ids = s.ids;
    await s.send();
    expect(s.asked).toHaveLength(0);
    expect(readFileSync(join(s.root, "doors.csv"), "utf8")).toBe("Door,Rating\nD1,EI60\n");
    expect(lastResult(seen[1]!)).toMatch(/ran it without asking; the user can undo it/);
  });

  it("in Read-only, is denied", async () => {
    let ids: ReturnType<typeof setup>["ids"];
    const { adapter, seen } = scripted([() => callTool("e1", "artifacts__export", { id: ids.md, path: "a.md" })]);
    const s = setup(adapter, "read-only");
    ids = s.ids;
    await s.send();
    expect(lastResult(seen[1]!)).toMatch(/^Not allowed: Read-only \(your organization.s policy\)/);
    expect(existsSync(join(s.root, "a.md"))).toBe(false);
  });
});

describe("ArtifactsServer.export called directly", () => {
  function direct() {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const artifacts = new ArtifactService(new ArtifactStore(db), new EventBus(store));
    const conv = store.createConversation("C", null);
    const id = artifacts.create(conv.id, { title: "R", type: "markdown", text: "# R" }, { author: MODEL }).artifact.id;
    const root = mkdtempSync(join(tmpdir(), "t3-artexp-d-"));
    const server = new ArtifactsServer(artifacts);
    const ctx = (over: Partial<CallContext> = {}): CallContext => ({ conversationId: conv.id, rootFolder: root, ...over });
    return { server, ctx, id, root };
  }

  it("refuses a protected path itself, needs a project folder, and checks its arguments", async () => {
    const { server, ctx, id } = direct();
    expect((await server.call("export", { id, path: ".claude/settings.json" }, ctx())).text).toMatch(/^Protected path/);
    expect((await server.call("export", { id, path: "a/permissions.json" }, ctx())).text).toMatch(/^Protected path/);
    expect((await server.call("export", { id, path: "a.md" }, ctx({ rootFolder: null }))).text).toMatch(/No project folder/);
    const bad = await server.call("export", { id, path: "" }, ctx());
    expect(bad.isError).toBe(true);
  });

  it("refuses a symlink inside the folder that points out of it", async () => {
    const { server, ctx, id, root } = direct();
    const out = mkdtempSync(join(tmpdir(), "t3-artexp-out-"));
    try {
      symlinkSync(out, join(root, "link"), "dir");
    } catch {
      return; // no symlinks on this machine
    }
    const r = await server.call("export", { id, path: "link/a.md" }, ctx());
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/outside the project folder/);
    expect(existsSync(join(out, "a.md"))).toBe(false);
  });

  it("without a change set (staging off), writes the file", async () => {
    const { server, ctx, id, root } = direct();
    mkdirSync(join(root, "d"));
    const r = await server.call("export", { id, path: "d/r.md" }, ctx());
    expect(r.isError).toBe(false);
    expect(readFileSync(join(root, "d/r.md"), "utf8")).toBe("# R");
  });
});

describe("exportContent", () => {
  it("adds the meta CSP to html only and renders markdown as PDF for .pdf", () => {
    expect(exportContent({ title: "T", type: "markdown" }, "# T", "a.md")).toEqual({ data: "# T" });
    expect(exportContent({ title: "T", type: "svg" }, "<svg/>", "a.svg")).toEqual({ data: "<svg/>" });
    const html = exportContent({ title: "T", type: "html" }, "<p>x</p>", "a.html") as { data: string };
    expect(html.data).toContain(`content="${artifactContentCsp(true)}"`);
    const pdf = exportContent({ title: "T", type: "markdown" }, "# T\n\nCửa", "A.PDF") as { data: Buffer };
    expect(Buffer.isBuffer(pdf.data)).toBe(true);
    expect(exportContent({ title: "T", type: "html" }, "<p/>", "a.pdf")).toMatchObject({ error: expect.stringMatching(/markdown/) });
  });

  it("guards the formula cells of a CSV file, and keeps its numbers", () => {
    expect(exportContent({ title: "T", type: "csv" }, 'Mark,Offset\n"=T(1,2)",-150\n', "a.csv")).toEqual({ data: 'Mark,Offset\n"\'=T(1,2)",-150\n' });
    expect(exportContent({ title: "T", type: "code" }, "a,b\n@x,1", "a.csv")).toEqual({ data: "a,b\n'@x,1" });
  });
});
