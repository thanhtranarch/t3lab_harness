import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { BuiltinAdapter, BuiltinRuntime, builtinAccount, builtinFound } from "../src/providers/builtin.js";
import { findLocalServers } from "../src/providers/discover.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { KnowledgeWorker } from "../src/worker/knowledge.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-llm-server.mjs", import.meta.url));

function packs(): string {
  const dir = mkdtempSync(join(tmpdir(), "t3-builtin-"));
  for (const [id, ctx] of [["starter", 4096], ["standard", 16384]] as const) {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, "genai_config.json"), JSON.stringify({ model: { context_length: ctx } }));
  }
  return dir;
}

const running: BuiltinRuntime[] = [];
function runtime(o: { installed?: boolean; env?: Record<string, string> } = {}) {
  const rt = new BuiltinRuntime({ modelsDir: packs(), command: () => (o.installed === false ? undefined : { program: process.execPath, args: [FAKE] }), startTimeoutMs: 10_000 });
  running.push(rt);
  return rt;
}

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

afterEach(async () => {
  delete process.env.FAKE_LLM_FAIL;
  await Promise.all(running.splice(0).map((r) => r.stop()));
});

describe("built-in local model (LM15)", () => {
  it("is not installed without the worker's llm part, and says how to get it", async () => {
    const rt = runtime({ installed: false });
    const a = new BuiltinAdapter(rt);
    expect(rt.state()).toBe("not-installed");
    expect(await a.listModels()).toEqual([]);
    expect((await a.healthCheck()).ok).toBe(false);
    const ev = await collect(a.chat({ model: "starter", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }));
    expect(ev[0]).toMatchObject({ type: "error", code: "builtin_unavailable" });
  });

  it("starts on the first request, lists the pack folders with their context, and chats with tools", async () => {
    const rt = runtime();
    const a = new BuiltinAdapter(rt);
    expect(rt.state()).toBe("stopped");
    const models = await a.listModels();
    expect(rt.state()).toBe("running");
    expect(models.map((m) => m.id).sort()).toEqual(["standard", "starter"]);
    const standard = models.find((m) => m.id === "standard")!;
    expect(standard.contextWindow).toBe(16384);
    expect(standard.caps.tools && standard.caps.jsonSchemaOutput).toBe(true);
    const text = await collect(a.chat({ model: "starter", messages: [{ role: "user", parts: [{ type: "text", text: "chào" }] }] }));
    expect(text.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text).join("")).toBe("Xin chào");
    expect(text.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 12, cachedTokens: 8 });
    const tool = await collect(a.chat({
      model: "starter",
      messages: [{ role: "user", parts: [{ type: "text", text: "rooms?" }] }],
      tools: [{ name: "revit__count", description: "Count", inputSchema: { type: "object" } }],
    }));
    expect(tool.find((e) => e.type === "tool_call_end")).toMatchObject({ args: { category: "Rooms" } });
    expect(tool.at(-1)).toEqual({ type: "finish", reason: "tool_calls" });
    // The loaded model reports its context; the adapter reads it for the run.
    expect(await a.loadedWindow("starter")).toBe(4096);
  });

  it("sends the token, and a wrong one is refused by the server", async () => {
    const rt = runtime();
    const { baseUrl, token } = await rt.ensure();
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    expect((await fetch(`${baseUrl}/models`, { headers: { authorization: "Bearer nope" } })).status).toBe(401);
    expect(await rt.post("/v1/load", { model: "starter", keep_alive: 600 })).toMatchObject({ loaded: true, ms: 42 });
  });

  it("reports a server that does not start, with its last words", async () => {
    process.env.FAKE_LLM_FAIL = "1";
    const rt = runtime();
    await expect(rt.ensure()).rejects.toThrow(/did not start.*boom: no runtime/);
    expect(rt.error()).toMatch(/boom/);
  });

  it("shows in Find local servers while it runs, as the built-in account", async () => {
    const rt = runtime();
    const scan0 = await findLocalServers({ accounts: [], fetchImpl: (async () => { throw new Error("off"); }) as typeof fetch, builtin: async () => builtinFound(rt, []) });
    expect(scan0.servers).toEqual([]);
    await rt.ensure();
    const scan = await findLocalServers({ accounts: [], fetchImpl: (async () => { throw new Error("off"); }) as typeof fetch, builtin: async () => builtinFound(rt, [{ id: "starter", loaded: true }]) });
    expect(scan.servers[0]).toMatchObject({ kind: "built-in", accountId: "builtin", models: [{ id: "starter", loaded: true }] });
  });

  it("is a local account: queued like any server on this PC", () => {
    const r = new ProviderRegistry();
    r.add(builtinAccount(), new BuiltinAdapter(runtime()));
    expect(r.account("builtin")).toMatchObject({ label: "Built-in (this PC)", where: "this-pc", kind: "openai-compatible" });
  });

  it("the worker gives its Python only when the llm part is installed", () => {
    const fake = new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: tmpdir(), command: { program: "x", args: [] }, fakeExtras: ["llm"] });
    expect(fake.moduleCommand("t3lab_knowledge.llm_server", "llm")).toBeUndefined();
    const none = new KnowledgeWorker({ projectDir: undefined, uv: undefined, runtimesDir: tmpdir() });
    expect(none.moduleCommand("t3lab_knowledge.llm_server", "llm")).toBeUndefined();
  });
});
