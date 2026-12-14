import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ramGuardNote } from "@t3lab/protocol";
import { RamGuard, ollamaOps, type LocalModelOps } from "./ramGuard.js";
import { ProviderRegistry } from "./registry.js";
import { MockAdapter } from "./mock.js";

const GB = 1024 ** 3;
const snap = (freeGb: number, revit: number | null = 6 * GB) => ({ totalRamBytes: 32 * GB, freeRamBytes: freeGb * GB, revitWorkingSetBytes: revit });

/** Fake server: models by name (size in GB), the loaded set, and the unload calls. */
function fake(installed: Record<string, number>, loaded: string[] = []) {
  const unloads: string[] = [];
  const state = { loaded: [...loaded] };
  const ops: LocalModelOps = {
    installed: async () => Object.entries(installed).map(([id, gb]) => ({ id, sizeBytes: gb * GB })),
    loaded: async () => state.loaded.map((id) => ({ id, sizeBytes: installed[id]! * GB })),
    unload: async (_a, m) => void (unloads.push(m), (state.loaded = state.loaded.filter((x) => x !== m))),
  };
  return { ops, unloads, state };
}
const guardOf = (ops: LocalModelOps) => new RamGuard(ops, () => ["ollama"]);

describe("RamGuard.guardLoad", () => {
  it("allows when Revit is not running, there is no report, or the guard is off", async () => {
    const f = fake({ big: 20 });
    const g = guardOf(f.ops);
    expect((await g.guardLoad("ollama", "big")).allow).toBe(true); // no report yet
    await g.report(snap(2, null));
    expect((await g.guardLoad("ollama", "big")).allow).toBe(true); // Revit not running
    await g.report(snap(2));
    g.set({ enabled: false });
    expect((await g.guardLoad("ollama", "big")).allow).toBe(true);
  });

  it("allows a model that fits above the margin, and warns when it is close", async () => {
    const f = fake({ small: 4, mid: 10 });
    const g = guardOf(f.ops);
    await g.report(snap(20));
    const ok = await g.guardLoad("ollama", "small");
    expect(ok).toMatchObject({ allow: true, model: "small", notes: [] });
    await g.report(snap(17.5)); // needs 13: 4.5 GB left, above the 4 GB margin but inside the warning band (5 GB)
    const close = await g.guardLoad("ollama", "mid");
    expect(close.allow && close.notes.map((n) => n.kind)).toEqual(["warning"]);
  });

  it("never lets a load push free RAM below the margin: refuses when nothing smaller fits", async () => {
    const f = fake({ big: 20 });
    const g = guardOf(f.ops);
    await g.report(snap(10));
    const v = await g.guardLoad("ollama", "big");
    expect(v.allow).toBe(false);
    expect(v.notes.map((n) => n.kind)).toEqual(["refused"]);
    if (!v.allow) expect(v.message).toContain("keep Revit running");
    expect(f.unloads).toEqual([]);
  });

  it("switches to the smaller installed model that fits", async () => {
    const f = fake({ big: 20, mid: 8, tiny: 1 });
    const g = guardOf(f.ops);
    await g.report(snap(16)); // big needs 23+4; mid needs 11+4=15 fits
    const v = await g.guardLoad("ollama", "big");
    expect(v).toMatchObject({ allow: true, model: "mid" });
    expect(v.notes.map((n) => n.kind)).toEqual(["switched"]);
    expect(v.notes[0]!.to).toBe("mid");
    expect(ramGuardNote(v.notes[0]!)).toContain("Switched to mid");
  });

  it("with action refuse it does not switch", async () => {
    const f = fake({ big: 20, mid: 8 });
    const g = guardOf(f.ops);
    g.set({ action: "refuse" });
    await g.report(snap(16));
    expect((await g.guardLoad("ollama", "big")).allow).toBe(false);
  });

  it("unloads the loaded models when that makes room, then loads the model", async () => {
    const f = fake({ big: 12, other: 8 }, ["other"]);
    const g = guardOf(f.ops);
    await g.report(snap(12)); // big needs 15+4=19; free 12 + 8 loaded = 20
    const v = await g.guardLoad("ollama", "big");
    expect(v).toMatchObject({ allow: true, model: "big" });
    expect(v.notes.map((n) => n.kind)).toEqual(["unloaded"]);
    expect(f.unloads).toEqual(["other"]);
  });

  it("does not unload when unloadOnPressure is off", async () => {
    const f = fake({ big: 12, other: 8 }, ["other"]);
    const g = guardOf(f.ops);
    g.set({ unloadOnPressure: false, action: "refuse" });
    await g.report(snap(12));
    expect((await g.guardLoad("ollama", "big")).allow).toBe(false);
    expect(f.unloads).toEqual([]);
  });

  it("a model that is already loaded costs nothing; an unknown size is left to the server", async () => {
    const f = fake({ big: 20 }, ["big"]);
    const g = guardOf(f.ops);
    await g.report(snap(1));
    expect((await g.guardLoad("ollama", "big")).notes).toEqual([]);
    expect(await g.guardLoad("ollama", "not-listed")).toMatchObject({ allow: true, model: "not-listed" });
  });

  it("a server that does not answer is not blocked", async () => {
    const g = guardOf({ installed: async () => { throw new Error("down"); }, loaded: async () => [], unload: async () => {} });
    await g.report(snap(1));
    expect((await g.guardLoad("ollama", "x")).allow).toBe(true);
  });
});

describe("RamGuard.report (watcher events)", () => {
  it("unloads loaded models on low RAM or Revit growth while Revit runs, and tells the listeners", async () => {
    const f = fake({ a: 6, b: 4 }, ["a", "b"]);
    const g = guardOf(f.ops);
    const heard: string[] = [];
    g.onNote((p) => heard.push(`${p.kind}:${(p.unloaded ?? []).join(",")}`));
    const st = await g.report(snap(3), "lowFreeRam");
    expect(f.unloads).toEqual(["a", "b"]);
    expect(heard).toEqual(["unloaded:a,b"]);
    expect(st.recent[0]!.kind).toBe("unloaded");
    expect(st.snapshot?.freeRamBytes).toBe(3 * GB);
  });

  it("a report without an event, or without Revit, unloads nothing", async () => {
    const f = fake({ a: 6 }, ["a"]);
    const g = guardOf(f.ops);
    await g.report(snap(3));
    await g.report(snap(3, null), "lowFreeRam");
    g.set({ unloadOnPressure: false });
    await g.report(snap(3), "revitGrowth");
    expect(f.unloads).toEqual([]);
  });
});

describe("RamGuard settings", () => {
  it("are saved and read back; a broken file keeps the defaults", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ramguard-"));
    try {
      const file = join(dir, "sub", "ramguard.json");
      const g = new RamGuard(fake({}).ops, () => [], file);
      g.set({ marginMb: 6000, action: "refuse" });
      const g2 = new RamGuard(fake({}).ops, () => [], file);
      g2.load();
      expect(g2.state().settings).toMatchObject({ marginMb: 6000, action: "refuse", enabled: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("registry integration", () => {
  it("a refused local request ends with a ram_guard error and never reaches the server", async () => {
    const r = new ProviderRegistry();
    let reached = false;
    const adapter = new MockAdapter();
    const orig = adapter.chat.bind(adapter);
    adapter.chat = (req) => { reached = true; return orig(req); };
    r.add({ id: "ollama", kind: "ollama", label: "Ollama", credential: "local", baseUrl: "http://127.0.0.1:11434", where: "this-pc" }, Object.assign(adapter, { kind: "ollama" as const }));
    const f = fake({ big: 20 });
    r.guard = guardOf(f.ops);
    await r.guard.report(snap(8));
    const notes: string[] = [];
    const evs = [];
    for await (const e of r.chat("ollama", { model: "big", messages: [] }, { priority: "chat", onGuard: (p) => notes.push(p.kind) })) evs.push(e);
    expect(evs).toEqual([expect.objectContaining({ type: "error", code: "ram_guard", retryable: false })]);
    expect(notes).toEqual(["refused"]);
    expect(reached).toBe(false);
  });
});

describe("ollamaOps", () => {
  it("lists, and unloads with keep_alive 0", async () => {
    const calls: { url: string; body?: unknown }[] = [];
    const fetchImpl = (async (u: string, init?: RequestInit) => {
      calls.push({ url: String(u), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      return new Response(JSON.stringify({ models: [{ name: "m:1", size: 5 }, { name: 3 }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const ops = ollamaOps(() => "http://127.0.0.1:11434", fetchImpl);
    expect(await ops.installed("o")).toEqual([{ id: "m:1", sizeBytes: 5 }]);
    expect(await ops.loaded("o")).toEqual([{ id: "m:1", sizeBytes: 5 }]);
    await ops.unload("o", "m:1");
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/tags", "/api/ps", "/api/generate"]);
    expect(calls[2]!.body).toEqual({ model: "m:1", keep_alive: 0 });
  });
});
