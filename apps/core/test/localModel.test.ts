import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ItPolicy, ModelPackManifest, ProviderAccount } from "@t3lab/protocol";
import { ollamaContextName } from "@t3lab/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalModelService } from "../src/providers/localModel.js";
import { PackManager } from "../src/providers/packs.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const FILE = Buffer.from("weights ".repeat(1000));

/** A stand-in Ollama: /api/ps, /api/generate (load with keep_alive), /api/show, /api/create, /api/pull (NDJSON) and /v1/chat/completions. */
interface FakeOllama {
  server: Server;
  base: string;
  loaded: Map<string, string>;
  models: Map<string, number | undefined>;
  calls: { path: string; body: Record<string, unknown> }[];
  chatLoadWait: string[];
}

async function fakeOllama(): Promise<FakeOllama> {
  const f: FakeOllama = { server: undefined as unknown as Server, base: "", loaded: new Map(), models: new Map([["small:4b", undefined]]), calls: [], chatLoadWait: [] };
  const read = (req: IncomingMessage) => new Promise<Record<string, unknown>>((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => r(s ? JSON.parse(s) : {}));
  });
  f.server = createServer(async (req, res) => {
    const body = await read(req);
    f.calls.push({ path: req.url!, body });
    const json = (code: number, o: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(o));
    };
    if (req.url === "/api/ps") return json(200, { models: [...f.loaded.keys()].map((name) => ({ name, size: 100, context_length: f.models.get(name) ?? 4096 })) });
    if (req.url === "/api/generate") {
      if (!f.models.has(String(body.model))) return json(404, { error: `model "${body.model}" not found` });
      if (body.keep_alive === 0) f.loaded.delete(String(body.model));
      else f.loaded.set(String(body.model), String(body.keep_alive));
      return json(200, { model: body.model, done: true, done_reason: "load" });
    }
    if (req.url === "/api/show") {
      if (!f.models.has(String(body.model))) return json(404, { error: "not found" });
      const ctx = f.models.get(String(body.model));
      return json(200, { parameters: ctx ? `num_ctx ${ctx}\ntemperature 0.7` : "" });
    }
    if (req.url === "/api/create") {
      const params = body.parameters as { num_ctx?: number };
      f.models.set(String(body.model), params.num_ctx);
      return json(200, { status: "success" });
    }
    if (req.url === "/api/pull") {
      if (body.model === "missing:1b") return json(500, { error: "pull model manifest: file does not exist" });
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(`${JSON.stringify({ status: "pulling manifest" })}\n`);
      res.write(`${JSON.stringify({ status: "pulling abc", total: 1000, completed: 400 })}\n`);
      res.write(`${JSON.stringify({ status: "pulling abc", total: 1000, completed: 1000 })}\n`);
      res.end(`${JSON.stringify({ status: "success" })}\n`);
      f.models.set(String(body.model), undefined);
      return;
    }
    if (req.url === "/v1/chat/completions") {
      // A model that is not loaded yet has a load wait before the first token.
      if (!f.loaded.has(String(body.model))) f.chatLoadWait.push(String(body.model));
      f.loaded.set(String(body.model), "5m");
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] })}\n\n`);
      return res.end("data: [DONE]\n\n");
    }
    json(404, { error: "not found" });
  });
  await new Promise<void>((r) => f.server.listen(0, "127.0.0.1", () => r()));
  f.base = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`;
  return f;
}

let ollama: FakeOllama;
let dir: string;
let policy: ItPolicy;
const close: (() => Promise<void> | void)[] = [];

beforeEach(async () => {
  ollama = await fakeOllama();
  dir = mkdtempSync(join(tmpdir(), "t3-lm-"));
  policy = {};
  close.push(() => new Promise<void>((r) => ollama.server.close(() => r())));
});
afterEach(async () => {
  for (const c of close.splice(0)) await c();
});

function service(o: { manifestUrl?: string; fetchImpl?: typeof fetch } = {}) {
  const accounts: Record<string, ProviderAccount> = { ollama: { id: "ollama", kind: "ollama", label: "Ollama", credential: "local", baseUrl: `${ollama.base}/v1`, where: "this-pc" } };
  const packs = new PackManager({ dir: join(dir, "packs"), freeBytes: () => 1e12 });
  const svc = new LocalModelService({
    dir: join(dir, "local-model"),
    packs,
    account: (id) => accounts[id],
    policy: () => policy,
    ...(o.manifestUrl ? { manifestUrl: o.manifestUrl } : {}),
    ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
    unzip: async (_zip, into) => cpSync(join(dir, "share"), into, { recursive: true }),
  });
  close.push(() => svc.close());
  return { svc, packs };
}

/** A shared folder as IT prepares it: model-packs.json and one folder per pack. */
function share(): ModelPackManifest {
  const manifest: ModelPackManifest = {
    version: 1,
    packs: [
      { id: "starter", title: "Starter", stage: "starter", runtime: "onnx-genai", license: { name: "Apache-2.0" }, minRamGb: 8, settings: { threads: 4 }, files: [{ path: "chat/genai_config.json", url: "https://example.test/a", sha256: sha(FILE), size: FILE.length }] },
      { id: "pro", title: "Pro", runtime: "onnx-genai", license: { name: "Apache-2.0" }, minRamGb: 64, files: [{ path: "w.bin", url: "https://example.test/b", sha256: sha("other"), size: 5 }] },
    ],
  };
  mkdirSync(join(dir, "share", "starter", "chat"), { recursive: true });
  writeFileSync(join(dir, "share", "starter", "chat", "genai_config.json"), FILE);
  mkdirSync(join(dir, "share", "pro"), { recursive: true });
  writeFileSync(join(dir, "share", "pro", "w.bin"), "wrong"); // right size, wrong hash
  writeFileSync(join(dir, "share", "model-packs.json"), JSON.stringify(manifest));
  return manifest;
}

describe("local model: warm-up, keep loaded and context (LM05)", () => {
  it("warms an Ollama model before the first message, so the chat has no load wait", async () => {
    const { svc } = service();
    const w = await svc.warm("ollama", "small:4b", true);
    expect(w).toMatchObject({ loaded: true, alreadyLoaded: false, keepMinutes: 20 });
    expect(ollama.loaded.get("small:4b")).toBe("20m");
    expect((await svc.warm("ollama", "small:4b")).alreadyLoaded).toBe(true);
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: `${ollama.base}/v1` });
    for await (const _ of a.chat({ model: "small:4b", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] })) void _;
    expect(ollama.chatLoadWait).toEqual([]);
    await expect(svc.warm("ollama", "nope:1b")).rejects.toThrow(/not found/);
    // Warm on open turned off: a chat's call loads nothing.
    svc.setSettings({ warmOnOpen: false });
    ollama.loaded.clear();
    expect(await svc.warm("ollama", "small:4b", true)).toMatchObject({ loaded: false });
    expect(ollama.loaded.size).toBe(0);
  });

  it("makes a copy with num_ctx, reuses it, and the server then loads it with that context", async () => {
    const { svc } = service();
    const r = await svc.ollamaContext("ollama", "small:4b", 16384);
    expect(r).toEqual({ model: "small:4b-ctx16k", contextTokens: 16384, created: true });
    expect(ollama.calls.find((c) => c.path === "/api/create")?.body).toMatchObject({ model: "small:4b-ctx16k", from: "small:4b", parameters: { num_ctx: 16384 } });
    expect((await svc.ollamaContext("ollama", "small:4b", 16384)).created).toBe(false);
    // The context the adapter reads for the run is the copy's.
    await svc.warm("ollama", r.model, true);
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: `${ollama.base}/v1` });
    expect(await a.loadedWindow(r.model)).toBe(16384);
    expect(ollamaContextName("qwen", 8192)).toBe("qwen:latest-ctx8k");
    expect(ollamaContextName("a:b-ctx8k", 32768)).toBe("a:b-ctx32k");
  });

  it("keeps a model loaded after each local request: longer for a chat than for background work", async () => {
    const { svc } = service();
    svc.setSettings({ keepLoadedChatMinutes: 30, keepLoadedMinutes: 2 });
    const r = new ProviderRegistry();
    r.add({ id: "ollama", kind: "ollama", label: "Ollama", credential: "local", baseUrl: `${ollama.base}/v1`, where: "this-pc" }, new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: `${ollama.base}/v1` }));
    const done: Promise<void>[] = [];
    r.onLocalDone = (id, model, priority) => void done.push(svc.keepLoaded(id, model, priority !== "background"));
    for await (const _ of r.chat("ollama", { model: "small:4b", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }, "chat")) void _;
    await Promise.all(done);
    expect(ollama.loaded.get("small:4b")).toBe("30m");
    for await (const _ of r.chat("ollama", { model: "small:4b", messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] }, "background")) void _;
    await Promise.all(done);
    expect(ollama.loaded.get("small:4b")).toBe("2m");
  });

  it("pulls an Ollama model with progress, and reports a failed pull", async () => {
    const { svc } = service();
    svc.ollamaPull("ollama", "new:8b");
    await svc.pullsSettled();
    expect(svc.state().pulls[0]).toMatchObject({ model: "new:8b", state: "done", total: 1000, completed: 1000 });
    svc.ollamaPull("ollama", "missing:1b");
    await svc.pullsSettled();
    expect(svc.state().pulls[0]).toMatchObject({ model: "missing:1b", state: "failed", error: expect.stringMatching(/does not exist/) });
    policy = { modelPackSource: "share" };
    expect(() => svc.ollamaPull("ollama", "new:8b")).toThrow(/policy/);
  });
});

describe("local model: settings, pack list and first run (LM03)", () => {
  it("keeps the first-run choice and the settings across a restart", () => {
    const { svc } = service();
    expect(svc.state().settings).toMatchObject({ warmOnOpen: true, keepLoadedChatMinutes: 20 });
    svc.setSettings({ choice: "both", backgroundPacks: "yes", maxKBps: 2048 });
    const again = service().svc;
    again.load();
    expect(again.state().settings).toMatchObject({ choice: "both", backgroundPacks: "yes", maxKBps: 2048 });
  });

  it("gets the pack list from the release on a click; a missing list is said plainly", async () => {
    const manifest = share();
    let status = 404;
    const fetchImpl = (async () => new Response(JSON.stringify(manifest), { status })) as typeof fetch;
    const { svc } = service({ manifestUrl: "https://example.test/model-packs.json", fetchImpl });
    expect((await svc.refreshManifest()).manifest.error).toMatch(/no model pack list yet/);
    status = 200;
    const st = await svc.refreshManifest();
    expect(st.manifest.source).toBe("release");
    expect(st.packs.map((p) => [p.id, p.stage, p.state])).toEqual([["starter", "starter", "not-installed"], ["pro", "optional", "not-installed"]]);
    svc.setProbe({ totalRamBytes: 32 * 1024 ** 3, freeRamBytes: 12 * 1024 ** 3, gpus: [] });
    const s2 = svc.state();
    expect(s2.packs.find((p) => p.id === "pro")?.fits).toBe(false);
    expect(s2.packs.find((p) => p.id === "starter")?.fits).toBe(true);
    expect(s2.advice?.totalRamGb).toBe(32);
  });

  it("the IT policy turns the local model off, limits packs and keeps downloads to a share", async () => {
    const manifest = share();
    const { svc } = service({ manifestUrl: "https://example.test/x", fetchImpl: (async () => new Response(JSON.stringify(manifest))) as typeof fetch });
    await svc.refreshManifest();
    policy = { modelPacks: ["starter"] };
    expect(svc.state().packs.map((p) => p.allowed)).toEqual([true, false]);
    await expect(svc.installPack("pro")).rejects.toThrow(/does not allow the pack/);
    policy = { modelPackSource: "share" };
    await expect(svc.installPack("starter")).rejects.toThrow(/Use Import/);
    await expect(svc.refreshManifest()).rejects.toThrow(/team folder or a network share/);
    policy = { localModel: "off" };
    expect(svc.state().policy.allowed).toBe(false);
    await expect(svc.installPack("starter")).rejects.toThrow(/organization's policy/);
  });
});

describe("local model: one pack at a time, the next waits (LM03)", () => {
  it("queues Standard behind Starter, then downloads it; pause takes a waiting pack out", async () => {
    const files: Record<string, Buffer> = { "https://example.test/s": Buffer.from("starter".repeat(500)), "https://example.test/t": Buffer.from("standard".repeat(500)) };
    const fetchImpl = (async (url: string) => new Response(files[url]!)) as unknown as typeof fetch;
    const accounts = {} as Record<string, ProviderAccount>;
    const packs = new PackManager({ dir: join(dir, "packs"), freeBytes: () => 1e12, fetchImpl });
    const svc = new LocalModelService({ dir: null, packs, account: (id) => accounts[id], policy: () => policy });
    const pack = (id: string, url: string, stage: "starter" | "background") => ({ id, title: id, stage, runtime: "onnx-genai", license: { name: "MIT" }, minRamGb: 1, files: [{ path: "m.bin", url, sha256: sha(files[url]!), size: files[url]!.length }] });
    svc.setManifest({ version: 1, packs: [pack("starter", "https://example.test/s", "starter"), pack("standard", "https://example.test/t", "background")] }, "file");
    await svc.installPack("starter");
    const st = await svc.installPack("standard");
    expect(st.packs.map((p) => p.state)).toEqual(["downloading", "queued"]);
    await svc.packsSettled();
    expect(svc.state().packs.map((p) => p.state)).toEqual(["installed", "installed"]);
    svc.removePack("standard");
    svc.removePack("starter");
    await svc.installPack("starter");
    await svc.installPack("standard");
    expect(svc.pausePack("standard").packs[1]!.state).toBe("not-installed");
    await svc.packsSettled();
    expect(svc.state().packs.map((p) => p.state)).toEqual(["installed", "not-installed"]);
  });
});

describe("local model: offline and team-share packs (LM17)", () => {
  it("installs Starter from a share with no Internet: each file checked, a bad pack skipped, settings written", async () => {
    share();
    const offline = (async () => { throw new Error("no network"); }) as typeof fetch;
    const { svc, packs } = service({ fetchImpl: offline });
    policy = { modelPackSource: "share" };
    const r = await svc.importPacks(join(dir, "share"));
    expect(r.imported).toEqual(["starter"]);
    expect(r.skipped).toEqual([{ id: "pro", reason: "w.bin does not match its SHA-256" }]);
    expect(r.state.packs.find((p) => p.id === "starter")?.state).toBe("installed");
    expect(r.state.manifest.source).toBe("file");
    const starter = svc.pack("starter");
    expect(readFileSync(packs.filePath(starter, "chat/genai_config.json")!).equals(FILE)).toBe(true);
    expect(JSON.parse(readFileSync(join(packs.folderOf(starter), "t3lab-runtime.json"), "utf8"))).toEqual({ threads: 4 });
    expect(existsSync(join(packs.folderOf(svc.pack("pro")), "w.bin"))).toBe(false);
    // Again: already installed, nothing copied twice.
    expect((await svc.importPacks(join(dir, "share"), ["starter"])).imported).toEqual(["starter"]);
  });

  it("imports from a zip, keeps to the allow list, and refuses when the local model is off", async () => {
    share();
    writeFileSync(join(dir, "offline.zip"), "zip");
    const { svc } = service();
    policy = { modelPacks: ["pro"] };
    const r = await svc.importPacks(join(dir, "offline.zip"));
    expect(r.imported).toEqual([]);
    expect(r.skipped.map((s) => s.id)).toEqual(["starter", "pro"]);
    expect(r.skipped[0]!.reason).toMatch(/policy/);
    policy = { localModel: "off" };
    await expect(svc.importPacks(join(dir, "share"))).rejects.toThrow(/policy/);
    policy = {};
    await expect(svc.importPacks(join(dir, "nowhere"))).rejects.toThrow(/Not found/);
    writeFileSync(join(dir, "x.txt"), "x");
    await expect(svc.importPacks(join(dir, "x.txt"))).rejects.toThrow(/folder or a \.zip/);
  });
});
