/**
 * One review-before-apply path for wire and MCP hosts (roadmap/u-host-adapter.md, HA04): a dry run,
 * a staged change set, and Apply as one Undo step, through the Runner, for
 * - a wire host (SketchUp on its TCP wire: HostToolServer on a WireTransport, fakeHostAddin),
 * - an MCP host (Archicad through its bridge: HostToolServer on an McpTransport, a fake bridge here),
 * - a T3Lab bridge from mcp.json (McpStdioServer, fixtures/fake-mcp-host-bridge.mjs),
 * in Auto and Accept edits (a clean preview is applied by the mode) and under an IT policy capped at
 * Ask (the preview waits for the user's Apply). An isolated run (a parallel child) waits in every mode.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_DESCRIPTORS, type ChangeSet, type ChatRequest, type PermissionPolicy, type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { createHostAdapter, McpTransport, type HostMcpClient } from "../src/hosts/adapter.js";
import type { WireCallResult, WireTool } from "../src/hosts/client.js";
import { previewDocument } from "../src/hosts/preview.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { McpStdioServer } from "../src/tools/mcp.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { ToolServer } from "../src/tools/types.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/fake-mcp-host-bridge.mjs", import.meta.url));

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** One host write as the host saw it: a dry run, or an apply with a token. */
type Write = { kind: "dry_run" | "apply"; args: Record<string, unknown>; token?: string };

/** A host under test: its tool server, the write the agent makes, and what the host saw. */
interface Host {
  server: ToolServer;
  tool: string;
  args: Record<string, unknown>;
  target: ChangeSet["target"];
  /** The host's writes so far (reads and status calls left out). */
  writes(): Promise<Write[]> | Write[];
  /** The value the write sets, read from the host's model. */
  value(): Promise<unknown> | unknown;
  /** The change sets' way back to the host. */
  changeSetHosts: Pick<ConstructorParameters<typeof ChangeSets>[0], "hosts" | "mcp">;
}

const asWrite = (args: Record<string, unknown>): Write => {
  const { dry_run, preview_token, ...rest } = args;
  return dry_run === true ? { kind: "dry_run", args: rest } : { kind: "apply", args: rest, ...(typeof preview_token === "string" ? { token: preview_token } : {}) };
};

/** SketchUp on its wire: the fake add-in with review before apply on a small model. */
async function wireHost(): Promise<Host> {
  const ports = await freePorts(1);
  const dir = mkdtempSync(join(tmpdir(), "t3-review-wire-"));
  const token = "s".repeat(64);
  writeFileSync(join(dir, "auth_token"), token);
  const model = fakeModel();
  const addin: FakeAddin = await fakeAddin(ports.min, { app: "T3LabSketchUp", tools: DRY_RUN_TOOLS, model, token, activeDocument: "C:\\Models\\House.skp", health: { sketchup: "25.0.574" } });
  cleanups.push(() => addin.close(), () => rmSync(dir, { recursive: true, force: true }));
  const server = new HostToolServer(createHostAdapter(HOST_DESCRIPTORS.sketchup, { wire: { ports, tokenFile: join(dir, "auth_token") } }), { cacheFile: null, pollMs: 0 });
  await server.start();
  expect(server.previewable()).toBe(true);
  return {
    server, tool: "set_parameter", args: { element_ids: [1001], values: { Comments: "Checked" } }, target: "sketchup",
    writes: () => addin.calls.filter((c) => c.method === "tools/call" && c.params?.name === "set_parameter").map((c) => asWrite(c.params!.arguments as Record<string, unknown>)),
    value: () => model.elements.get(1001)!.params.Comments,
    changeSetHosts: { hosts: (t) => (t === server.review.target ? server.review : undefined) },
  };
}

/** Archicad through its MCP bridge: a fake bridge per process (lane and agent), each with its own tokens. */
async function mcpHost(): Promise<Host> {
  const objects: Record<string, Record<string, unknown>> = { "007": { Tag: "Doors" } };
  const log: { bridge: string; name: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const text = (j: unknown, isError = false): WireCallResult => ({ content: [{ type: "text", text: JSON.stringify(j) }], ...(isError ? { isError } : {}) });
  const tools: WireTool[] = [
    { name: "get_status", description: "Status", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
    { name: "set_properties", description: "Sets properties", inputSchema: { type: "object", properties: { ids: { type: "array" }, values: { type: "object" }, dry_run: { type: "boolean" }, preview_token: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: false } },
  ];
  const connect = async (env: Record<string, string>): Promise<HostMcpClient> => {
    const bridge = JSON.stringify(env);
    // A bridge process keeps the tokens it issued: only it can redeem them.
    const tokens = new Map<string, string>();
    return {
      listTools: async () => ({ tools }),
      callTool: async ({ name, arguments: a }) => {
        log.push({ bridge, name, args: a });
        if (name === "get_status") return text({ capabilities: ["dry_run"], document: { path: "D:\\Projects\\Hall.pln" } });
        const { dry_run, preview_token, ...rest } = a;
        const ids = (rest.ids as string[]) ?? [];
        const values = (rest.values as Record<string, unknown>) ?? {};
        const changes = ids.flatMap((id) => Object.entries(values).map(([field, after]) => ({ id, category: "Door", name: `Door ${id}`, field, before: objects[id]?.[field] ?? null, after })));
        if (dry_run === true) {
          const tok = `pv1:${createHash("sha256").update(`t${++n}`).digest("hex")}`;
          tokens.set(tok, JSON.stringify(rest));
          return text({ dry_run: true, tool: name, preview_fidelity: "executed", changes, changes_total: changes.length, warnings: [], errors: [], effects: { created: 0, modified: ids.length, deleted: 0 }, can_apply: true, preview_token: tok, undo_name: `T3Lab: ${name}` });
        }
        if (typeof preview_token === "string") {
          if (tokens.get(preview_token) !== JSON.stringify(rest)) return text({ error_code: "stale_preview", reason: "unknown_token", message: "Unknown preview token. Nothing was changed." }, true);
          tokens.delete(preview_token);
        }
        for (const c of changes) objects[c.id]![c.field] = c.after;
        return text({ applied_preview: typeof preview_token === "string", changes, undo_name: `T3Lab: ${name}`, verify: { checked: changes.length, matched: changes.length, mismatched: [], outcome: "verified" } });
      },
    };
  };
  const adapter = createHostAdapter(HOST_DESCRIPTORS.archicad, { mcp: connect });
  const server = new HostToolServer(adapter, { cacheFile: null, pollMs: 0 });
  cleanups.push(() => (adapter.transport as McpTransport).close());
  await server.start();
  expect(server.previewable()).toBe(true);
  return {
    server, tool: "set_properties", args: { ids: ["007"], values: { Tag: "Fire doors" } }, target: "archicad",
    writes: () => log.filter((c) => c.name === "set_properties").map((c) => asWrite(c.args)),
    value: () => objects["007"]!.Tag,
    changeSetHosts: { mcp: (id) => (id === server.id ? server : undefined) },
  };
}

/** A T3Lab SketchUp bridge from mcp.json (stdio MCP), the fixture bridge. */
async function stdioHost(env: Record<string, string> = {}): Promise<Host> {
  const dir = mkdtempSync(join(tmpdir(), "t3-review-stdio-"));
  const log = join(dir, "calls.jsonl");
  const server = new McpStdioServer({ id: "t3lab-sketchup", command: process.execPath, args: [FIXTURE], env: { FAKE_LOG: log, ...env } }, { pingEveryMs: 0, waitReadyMs: 5000 });
  cleanups.push(() => server.stop(), () => rmSync(dir, { recursive: true, force: true }));
  await server.start();
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { name: string; arguments: Record<string, unknown> }) : []);
  return {
    server, tool: "set_properties", args: { ids: ["007"], values: { Tag: "Fire doors" } }, target: "sketchup",
    writes: () => calls().filter((c) => c.name === "set_properties").map((c) => asWrite(c.arguments)),
    value: async () => (JSON.parse((await server.call("get_objects", {}, { conversationId: "c", rootFolder: null })).text) as { objects: Record<string, { props: Record<string, unknown> }> }).objects["007"]!.props.Tag,
    changeSetHosts: { mcp: (id) => (id === server.id ? server : undefined) },
  };
}

/** A model that makes one tool call, then says done. */
function oneCall(name: string, args: unknown): ProviderAdapter {
  let n = 0;
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(_req: ChatRequest) {
      if (n++ === 0) {
        yield { type: "tool_call_start", id: "t1", name };
        yield { type: "tool_call_end", id: "t1", args };
        yield { type: "finish", reason: "tool_calls" } as StreamEvent;
        return;
      }
      yield { type: "text_delta", text: "done" };
      yield { type: "finish", reason: "stop" } as StreamEvent;
    },
  };
}

type Mode = "auto" | "accept-edits" | "ask-cap";

/** Runs one chat turn in which the agent makes the host's write, in the given mode. */
async function run(host: Host, mode: Mode, o: { isolateWrites?: boolean; answer?: "allow_once" | "deny" } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, oneCall(`${host.server.id}__${host.tool}`, host.args));
  const tools = new ToolHost();
  tools.add(host.server);
  const dir = mkdtempSync(join(tmpdir(), "t3-review-proj-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const project = store.createProject("P", "", dir);
  const conv = store.createConversation("C", project.id);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, ...host.changeSetHosts });
  const policy: PermissionPolicy | undefined = mode === "ask-cap" ? { maxMode: "ask" } : undefined;
  const permissions = new PermissionEngine(policy ? { policy } : {});
  if (mode !== "ask-cap") permissions.setMode(mode, conv.id);
  let asks = 0;
  bus.subscribe(conv.id, (e) => {
    if (e.type !== "permission.requested") return;
    asks++;
    permissions.respond((e.payload as { requestId: string }).requestId, o.answer ?? "allow_once");
  });
  const runner = new Runner(store, bus, reg, tools, permissions, { changes, sessionIdleMs: 0 });
  await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go", ...(o.isolateWrites ? { isolateWrites: true } : {}) }).done;
  const call = store.events(conv.id).find((e) => e.type === "tool.call")!.payload as ToolCallPayload;
  const result = store.events(conv.id).find((e) => e.type === "tool.result" || e.type === "tool.error")!.payload as ToolResultPayload;
  const sets = changes.list(conv.id).filter((s) => s.target === host.target);
  return { call, result, sets, changes, asks: () => asks };
}

const HOSTS: [string, () => Promise<Host> | Host][] = [
  ["wire host (SketchUp on its wire)", wireHost],
  ["MCP host (Archicad through its bridge)", mcpHost],
  ["T3Lab bridge from mcp.json (McpStdioServer)", () => stdioHost()],
];

describe("one review-before-apply path (HA04)", () => {
  for (const [label, make] of HOSTS) {
    describe(label, () => {
      it("the staged tool is marked for host review, without dry_run / preview_token in its schema", async () => {
        const host = await make();
        const t = host.server.listTools().find((x) => x.name === host.tool)!;
        expect(t).toMatchObject({ staged: true, hostReview: true });
        expect(Object.keys((t.inputSchema as { properties: object }).properties)).not.toContain("preview_token");
        expect(Object.keys((t.inputSchema as { properties: object }).properties)).not.toContain("dry_run");
      });

      for (const mode of ["auto", "accept-edits"] as const) {
        it(`${mode}: the dry run is staged, then applied by the mode as one call with the token`, async () => {
          const host = await make();
          const before = await host.value();
          const r = await run(host, mode);
          expect(r.call).toMatchObject({ staged: true, permission: { decision: "allow" } });
          expect(r.sets).toHaveLength(1);
          const set = r.sets[0]!;
          expect(set.preview).toMatchObject({ tool: host.tool, args: host.args, canApply: true, fidelity: "executed", via: host.server instanceof HostToolServer ? host.server.review.via : "mcp" });
          const writes = await host.writes();
          // An MCP tool without annotations is not an edit Accept edits runs by itself (it always asks): its preview waits for the user.
          if (mode === "accept-edits" && !(host.server instanceof HostToolServer)) {
            expect(set.state).toBe("open");
            expect(writes.map((w) => w.kind)).toEqual(["dry_run"]);
            return;
          }
          expect(r.asks()).toBe(0);
          expect(set).toMatchObject({ state: "applied", autoApplied: true });
          expect(r.result.text).toMatch(new RegExp(`Previewed ${host.tool} as a dry run, then applied it through ${mode === "auto" ? "Auto" : "Accept edits"} \\(change set ${set.id}\\)`));
          // One dry run, then one apply with the dry run's token and the same arguments: one Undo step in the host.
          expect(writes.map((w) => w.kind)).toEqual(["dry_run", "apply"]);
          expect(writes[1]).toEqual({ kind: "apply", args: host.args, token: set.preview!.token });
          expect(await host.value()).not.toEqual(before);
        }, 30_000);

        it(`${mode}, an isolated run (a parallel child): the dry run is staged and the mode does not apply it`, async () => {
          const host = await make();
          const before = await host.value();
          const r = await run(host, mode, { isolateWrites: true });
          expect(r.call.staged).toBe(true);
          expect(r.sets.map((s) => s.state)).toEqual(["open"]);
          expect(r.sets[0]!.autoApplied).toBeUndefined();
          expect((await host.writes()).map((w) => w.kind)).toEqual(["dry_run"]);
          expect(await host.value()).toEqual(before);
        }, 30_000);
      }

      it("Ask (IT policy cap): the dry run is staged and waits; the user's Apply sends the token once", async () => {
        const host = await make();
        const before = await host.value();
        const r = await run(host, "ask-cap");
        expect(r.call.staged).toBe(true);
        expect(r.sets).toHaveLength(1);
        const set = r.sets[0]!;
        expect(set.state).toBe("open");
        expect(set.autoApplied).toBeUndefined();
        expect(r.result.text).toMatch(/Staged a preview of/);
        expect((await host.writes()).map((w) => w.kind)).toEqual(["dry_run"]);
        expect(await host.value()).toEqual(before);

        const applied = await r.changes.apply(set.id);
        expect(applied.state).toBe("applied");
        const writes = await host.writes();
        expect(writes.map((w) => w.kind)).toEqual(["dry_run", "apply"]);
        expect(writes[1]).toEqual({ kind: "apply", args: host.args, token: set.preview!.token });
        expect(await host.value()).not.toEqual(before);
        await expect(r.changes.apply(set.id)).rejects.toThrow(/already applied/);
      }, 30_000);
    });
  }

  it("Auto, an isolated run: a write the host cannot preview asks instead of running at once", async () => {
    const host = await stdioHost({ FAKE_UNSUPPORTED: "set_properties" });
    const before = await host.value();
    const r = await run(host, "auto", { isolateWrites: true, answer: "deny" });
    expect(r.asks()).toBe(1);
    expect(r.sets).toEqual([]);
    expect((await host.writes()).map((w) => w.kind)).toEqual(["dry_run"]);
    expect(await host.value()).toEqual(before);
    // Any other run in Auto still writes directly.
    const other = await stdioHost({ FAKE_UNSUPPORTED: "set_properties" });
    expect((await run(other, "auto")).asks()).toBe(0);
    expect(await other.value()).not.toEqual(before);
  }, 30_000);

  it("MCP host: a dry run made for an agent is applied by the bridge process that made its token", async () => {
    const host = await mcpHost();
    const r = await run(host, "ask-cap");
    const set = r.sets[0]!;
    await r.changes.apply(set.id);
    expect((await host.writes()).map((w) => w.kind)).toEqual(["dry_run", "apply"]);
    expect(set.preview).toMatchObject({ via: "mcp", server: "archicad" });
    expect(set.document).toEqual({ title: "Hall.pln", path: "D:\\Projects\\Hall.pln" });
  }, 30_000);

  it("Preview again goes through the same path: a new token from the same host, then Apply", async () => {
    for (const make of [wireHost, mcpHost, stdioHost]) {
      const host = await make();
      const r = await run(host, "ask-cap");
      const set = r.sets[0]!;
      const again = await r.changes.repreview(set.id);
      expect(again.preview!.token).toMatch(/^pv1:[0-9a-f]{64}$/);
      await r.changes.apply(set.id);
      const writes = await host.writes();
      expect(writes.map((w) => w.kind)).toEqual(["dry_run", "dry_run", "apply"]);
      expect(writes[2]!.token).toBe(again.preview!.token);
    }
  }, 30_000);

  it("previewDocument works for every host, by id or by descriptor, with or without a document argument", () => {
    const w = { port: 48921, activeDocument: "C:\\Models\\House.skp", hostVersion: "25.0.574" };
    expect(previewDocument(w, {}, "sketchup")).toEqual({ title: "House.skp", path: "C:\\Models\\House.skp" });
    expect(previewDocument({ port: 48931, hostVersion: "2025" }, {}, "tekla")).toEqual({ title: "Tekla model", session: "48931" });
    expect(previewDocument({ port: 1 }, {}, "archicad")).toEqual({ title: "Archicad model", session: "1" });
    expect(previewDocument({ port: 48900 }, { autocad_document: "D:\\P\\Plan.dwg" }, HOST_DESCRIPTORS.autocad)).toEqual({ title: "Plan.dwg", path: "D:\\P\\Plan.dwg" });
    expect(previewDocument({ port: 48910, activeDocument: "A.rvt", hostVersion: "2026 (test)" }, {})).toEqual({ title: "A.rvt", session: "48910", version: "2026" });
  });
});
