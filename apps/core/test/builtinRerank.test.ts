/**
 * Built-in reranker (roadmap/q-local-model.md LM20): installed rerank packs, the worker request and the
 * knowledge search with rerank mode "builtin". The worker is a stand-in; the Python side has its own tests
 * (apps/knowledge-py/tests/test_rerank.py). No real reranker model runs here.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ItPolicy, ModelPackManifest } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { BuiltinReranker } from "../src/knowledge/builtinRerank.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { LocalModelService } from "../src/providers/localModel.js";
import { PackManager } from "../src/providers/packs.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { knowledgeAdapter } from "../src/team/adapters.js";

const FIRE = `# Fire safety

## 1 Fire walls

Fire walls between fire compartments shall have a rating of EI 60.

## 2 Doors

Doors on escape routes shall open in the direction of travel.

## 3 Services

Ducts crossing a compartment boundary need a fire damper.
`;

const sha = "0".repeat(64);

function packsService(policy: ItPolicy = {}) {
  const dir = mkdtempSync(join(tmpdir(), "t3-rr-"));
  const packs = new PackManager({ dir: join(dir, "packs"), freeBytes: () => 1e12 });
  const svc = new LocalModelService({ dir: null, packs, account: () => undefined, policy: () => policy });
  const manifest: ModelPackManifest = {
    version: 1,
    packs: [
      { id: "chat-a", title: "Chat A", runtime: "onnx-genai", license: { name: "MIT" }, minRamGb: 8, files: [{ path: "m.bin", url: "https://example.test/a", sha256: sha, size: 3 }] },
      { id: "rr-missing", title: "Reranker not installed", kind: "rerank", runtime: "onnx", license: { name: "MIT" }, minRamGb: 2, files: [{ path: "model.onnx", url: "https://example.test/b", sha256: sha, size: 3 }] },
      { id: "rr-one", title: "Reranker One", kind: "rerank", runtime: "onnx", license: { name: "MIT" }, minRamGb: 2, files: [{ path: "model.onnx", url: "https://example.test/c", sha256: sha, size: 3 }] },
    ],
  };
  svc.setManifest(manifest, "file");
  // Installed = every file on disk at its size.
  for (const id of ["chat-a", "rr-one"]) {
    mkdirSync(join(dir, "packs", id), { recursive: true });
    writeFileSync(join(dir, "packs", id, id === "chat-a" ? "m.bin" : "model.onnx"), "abc");
  }
  return { svc, dir };
}

/** A stand-in worker: scores a passage by how many query words it holds. */
function fakeWorker() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  return {
    calls,
    request: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      calls.push({ method, params });
      const words = String(params.query).toLowerCase().split(/\s+/);
      const scores = (params.passages as string[]).map((p) => Math.min(1, words.filter((w) => p.toLowerCase().includes(w)).length / words.length));
      return { scores } as T;
    },
  };
}

describe("installed rerank packs", () => {
  it("lists installed packs of the kind, with their folder, as the IT policy allows", () => {
    const { svc, dir } = packsService();
    expect(svc.installedPacks("rerank")).toEqual([{ id: "rr-one", title: "Reranker One", folder: join(dir, "packs", "rr-one") }]);
    expect(svc.installedPacks("chat").map((p) => p.id)).toEqual(["chat-a"]);
    expect(packsService({ modelPacks: ["chat-a"] }).svc.installedPacks("rerank")).toEqual([]);
    expect(packsService({ localModel: "off" }).svc.installedPacks("chat")).toEqual([]);
  });
});

describe("BuiltinReranker", () => {
  it("sends the pack folder, query and passages to the worker and checks the scores", async () => {
    const w = fakeWorker();
    const r = new BuiltinReranker({ worker: w, packs: () => [{ id: "rr", title: "Reranker", folder: "/packs/rr" }] });
    const out = await r.rerank("fire damper", ["ducts need a fire damper", "doors", "x".repeat(5000)]);
    expect(out.by).toBe("Reranker");
    expect(out.scores).toEqual([1, 0, 0]);
    expect(w.calls[0]).toMatchObject({ method: "rerank", params: { model_dir: "/packs/rr", query: "fire damper" } });
    expect((w.calls[0]!.params.passages as string[])[2]!.length).toBe(2000);
    const bad = new BuiltinReranker({ worker: { request: async <T>() => ({ scores: [2] }) as T }, packs: () => [{ id: "rr", title: "R", folder: "/r" }] });
    await expect(bad.rerank("q", ["a"])).rejects.toThrow(/1 scores for 1/);
    await expect(new BuiltinReranker({ worker: w, packs: () => [] }).rerank("q", ["a"])).rejects.toThrow(/No rerank pack is installed/);
  });
});

async function setup(builtinRerank?: BuiltinReranker) {
  const root = mkdtempSync(join(tmpdir(), "t3-rrkb-"));
  writeFileSync(join(root, "fire.md"), FIRE);
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const p = store.createProject("Tower", "", root);
  const kb = new KnowledgeService(db, store, new DrawingIndex(), { providers: new ProviderRegistry(), ...(builtinRerank ? { builtinRerank } : {}) });
  const base = kb.create(p.id, "Specs");
  await kb.addSources(base.id, ["fire.md"]);
  await kb.idle();
  return { kb, project: p, base };
}

const settings = (mode: "off" | "builtin", minScore = 0.2) => ({
  rerank: { mode, model: null, topN: 20, minScore },
  helper: null,
  vectorCutoff: 0.75,
  rewrite: { glossary: false, llm: false },
  groundedDefault: false,
});

describe("knowledge search with the built-in reranker", () => {
  it("reranks with the installed pack, drops passages under the floor and names the pack", async () => {
    const w = fakeWorker();
    const { kb, project: p, base } = await setup(new BuiltinReranker({ worker: w, packs: () => [{ id: "rr", title: "Reranker One", folder: "/packs/rr" }] }));
    expect(kb.builtinRerankAvailable()).toBe(true);
    kb.setSettings(base.id, settings("builtin", 0.5));
    const r = await kb.retrieve(p.id, "fire damper ducts", { limit: 10 });
    expect(w.calls.length).toBe(1);
    expect(r.rerankedBy).toBe("Reranker One");
    expect(r.hits[0]!.heading).toContain("3 Services");
    expect(r.hits.every((h) => h.rerankedBy === "Reranker One" && (h.rerankScore ?? 0) >= 0.5)).toBe(true);
  });

  it("keeps the search order with a note when no pack is installed", async () => {
    const { kb, project: p, base } = await setup(new BuiltinReranker({ worker: fakeWorker(), packs: () => [] }));
    kb.setSettings(base.id, settings("builtin"));
    const r = await kb.retrieve(p.id, "fire damper ducts", { limit: 10 });
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.rerankedBy).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/built-in reranker failed.*No rerank pack is installed/);
  });

  it("is refused where the installation has no built-in reranker; a Team setting then keeps this PC's mode", async () => {
    const { kb, base, project: p } = await setup();
    expect(kb.builtinRerankAvailable()).toBe(false);
    expect(() => kb.setSettings(base.id, settings("builtin"))).toThrow(/not available in this installation/);
    const adapter = knowledgeAdapter(kb, () => [{ key: "tower", projectId: p.id, name: "Tower" }] as never);
    const [key] = [...(adapter.list() as Map<string, unknown>).keys()];
    adapter.apply(key!, { name: "Specs", rerank: { mode: "builtin", topN: 10, minScore: 0.3 }, vectorCutoff: 0.5, rewrite: { glossary: true, llm: false }, groundedDefault: false }, "Tower / Specs");
    expect(kb.get(base.id).settings.rerank).toMatchObject({ mode: "off", topN: 10, minScore: 0.3 });
  });
});
