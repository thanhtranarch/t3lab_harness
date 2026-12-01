import { describe, expect, it } from "vitest";
import { runScript } from "../src/code/sandbox.js";

const none = { toolIds: [] as string[], onCall: async () => ({ text: "", isError: false }) };
const run = (code: string, o: Partial<Parameters<typeof runScript>[1]> = {}) => runScript(code, { ...none, signal: new AbortController().signal, ...o });

describe("Code Mode sandbox (QuickJS in a worker)", () => {
  it("has no modules, process, network, timers, files or WebAssembly", async () => {
    const r = await run(`
      const probes = {
        require: typeof require, process: typeof process, fetch: typeof fetch, setTimeout: typeof setTimeout,
        WebAssembly: typeof WebAssembly, XMLHttpRequest: typeof XMLHttpRequest, Deno: typeof Deno, Bun: typeof Bun,
        viaFunction: typeof (Function("return this")().process),
        viaConstructor: ({}).constructor.constructor("return typeof process")(),
      };
      let dyn = "no";
      try { await import("node:fs"); dyn = "yes"; } catch (e) { dyn = e.name; }
      return { ...probes, dyn };`);
    const v = JSON.parse(r.value) as Record<string, string>;
    for (const k of ["require", "process", "fetch", "setTimeout", "WebAssembly", "XMLHttpRequest", "Deno", "Bun", "viaFunction"]) expect(v[k], k).toBe("undefined");
    expect(v.viaConstructor).toBe("undefined");
    expect(v.dyn).not.toBe("yes");
  }, 30_000);

  it("stops an endless loop at the time limit", async () => {
    const r = await run("while (true) {}", { limits: { burstMs: 200 } });
    expect(r.report.limit).toBe("cpu");
    expect(r.report.error).toMatch(/computed for too long/);
  }, 30_000);

  it("ends the worker when one native operation keeps it busy, and the Core's thread stays free", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 50);
    const t0 = Date.now();
    const r = await run('let a = []; for (;;) a.push("x".repeat(1e6));', { limits: { burstMs: 200, memoryBytes: 512 * 1024 * 1024 } });
    clearInterval(timer);
    expect(["cpu", "memory"]).toContain(r.report.limit);
    expect(Date.now() - t0).toBeLessThan(6000);
    // The event loop kept running while the script was busy.
    expect(ticks).toBeGreaterThan(5);
  }, 30_000);

  it("stops at the memory limit", async () => {
    const r = await run('"x".repeat(5e8)', { limits: { memoryBytes: 16 * 1024 * 1024 } });
    expect(r.report.limit).toBe("memory");
  }, 30_000);

  it("survives deep recursion as an error", async () => {
    const r = await run("const f = (n) => f(n + 1) + 1; f(0);");
    expect(r.report.error).toMatch(/stack|recursion/i);
  }, 30_000);

  it("cuts long output", async () => {
    const r = await run('for (let i = 0; i < 1000; i++) print("x".repeat(100));', { limits: { outputChars: 2000 } });
    expect(r.output.length).toBeLessThan(2100);
    expect(r.output).toContain("output cut");
    expect(r.report.limit).toBe("output");
  }, 30_000);

  it("refuses a script that is too long, and caps the number of tool calls", async () => {
    expect((await run("x".repeat(30), { limits: { codeChars: 10 } })).report.limit).toBe("code");
    let calls = 0;
    const r = await run('let ok = 0, fail = 0; for (let i = 0; i < 10; i++) { try { await tools.a.b({}); ok++; } catch (e) { fail++; } } return [ok, fail];', {
      toolIds: ["a__b"], limits: { calls: 3 }, onCall: async () => (calls++, { text: "{}", isError: false }),
    });
    expect(JSON.parse(r.value)).toEqual([3, 7]);
    expect(calls).toBe(3);
    expect(r.report.limit).toBe("calls");
  }, 30_000);

  it("reports a script that waits for nothing", async () => {
    const r = await run("await new Promise(() => {});");
    expect(r.report.error).toMatch(/never finished/);
  }, 30_000);

  it("ends at once when the run is stopped, also while a tool call waits", async () => {
    const ac = new AbortController();
    const t0 = Date.now();
    const p = runScript("await tools.a.b({}); print('after');", { toolIds: ["a__b"], signal: ac.signal, onCall: () => new Promise(() => {}) });
    setTimeout(() => ac.abort(), 300);
    const r = await p;
    expect(r.report.limit).toBe("stopped");
    expect(r.output).toBe("");
    expect(Date.now() - t0).toBeLessThan(5000);
  }, 30_000);

  it("gives JSON results parsed, text as text, and failed calls as ToolError", async () => {
    const r = await run('const a = await tools.x.json({}); const b = await tools.x.text({}); let c; try { await tools.x.bad({}); } catch (e) { c = e.name + ":" + e.tool; } return [a.n, b, c];', {
      toolIds: ["x__json", "x__text", "x__bad"],
      onCall: async (id) => (id === "x__json" ? { text: '{"n":2}', isError: false } : id === "x__text" ? { text: "plain", isError: false } : { text: "nope", isError: true }),
    });
    expect(JSON.parse(r.value)).toEqual([2, "plain", "ToolError:x__bad"]);
    expect(r.report).toMatchObject({ calls: 3, failed: 1 });
  }, 30_000);

  it("gives each script a fresh interpreter", async () => {
    await run("globalThis.leak = 42;");
    const r = await run("return typeof globalThis.leak;");
    expect(r.value).toBe("undefined");
  }, 30_000);
});
