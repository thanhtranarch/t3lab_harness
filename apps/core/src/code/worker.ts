/**
 * The Code Mode worker (sandbox.ts starts one per snippet and ends it afterwards). It runs the
 * snippet in QuickJS compiled to WebAssembly: no `require`, `import`, `process`, `fetch`, timers
 * or files inside. The only ways out are `__call` (a tool call, sent to the Core's thread, which
 * checks it like any other call) and `__print`.
 *
 * Keep this file free of other workspace imports: it is bundled on its own (core/codeWorker.mjs).
 */
import { parentPort, workerData } from "node:worker_threads";
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import { newQuickJSWASMModuleFromVariant, type QuickJSHandle } from "quickjs-emscripten-core";

export interface WorkerInput {
  code: string;
  toolIds: string[];
  cpuMs: number;
  burstMs: number;
  memoryBytes: number;
  stackBytes: number;
  outputChars: number;
}

/** Worker → Core. */
export type WorkerMessage =
  | { t: "call"; n: number; toolId: string; args: string }
  /** The snippet computes again after a tool call (the Core's watchdog clock runs). */
  | { t: "busy" }
  | { t: "done"; output: string; value: string; error?: string; cpuMs: number; stop?: "cpu" | "memory" | "output" };

/** Core → worker. */
export type CoreMessage = { t: "result"; n: number; ok: boolean; text: string };

const PRELUDE = `
class ToolError extends Error { constructor(message, tool) { super(message); this.name = "ToolError"; this.tool = tool; } }
const __fmt = (v) => { if (typeof v === "string") return v; try { const s = JSON.stringify(v, null, 1); return s === undefined ? String(v) : s; } catch (e) { return String(v); } };
function print(...a) { __print(a.map(__fmt).join(" ")); }
const console = { log: print, info: print, warn: print, error: print, debug: print };
async function call(id, args) {
  const r = JSON.parse(await __call(String(id), JSON.stringify(args === undefined ? {} : args)));
  if (!r.ok) throw new ToolError(r.text, String(id));
  try { return JSON.parse(r.text); } catch (e) { return r.text; }
}
const tools = {};
for (const id of JSON.parse(__ids)) {
  const i = id.indexOf("__");
  if (i < 1) continue;
  const s = id.slice(0, i), n = id.slice(i + 2);
  (tools[s] = tools[s] || {})[n] = (args) => call(id, args);
}
`;

const errorText = (e: unknown): string => {
  if (e && typeof e === "object") {
    const o = e as { name?: unknown; message?: unknown };
    if (typeof o.message === "string") return `${typeof o.name === "string" && o.name ? `${o.name}: ` : ""}${o.message}`;
  }
  return String(e);
};

async function main(input: WorkerInput): Promise<void> {
  const port = parentPort!;
  const post = (m: WorkerMessage) => port.postMessage(m);
  const mod = await newQuickJSWASMModuleFromVariant(variant);
  const rt = mod.newRuntime();
  rt.setMemoryLimit(input.memoryBytes);
  rt.setMaxStackSize(input.stackBytes);
  const vm = rt.newContext();

  let cpu = 0;
  let burstStart = 0;
  let stop: "cpu" | "memory" | "output" | undefined;
  rt.setInterruptHandler(() => {
    const now = Date.now();
    if (now - burstStart > input.burstMs || cpu + (now - burstStart) > input.cpuMs) {
      stop = "cpu";
      return true;
    }
    return false;
  });
  const burst = <T>(f: () => T): T => {
    burstStart = Date.now();
    try {
      return f();
    } finally {
      cpu += Date.now() - burstStart;
    }
  };

  let output = "";
  let outputFull = false;
  let finished = false;
  let pending = 0;
  const finish = (r: { value?: string; error?: string }) => {
    if (finished) return;
    finished = true;
    let error = r.error;
    if (error && /out of memory/i.test(error)) stop = "memory";
    post({ t: "done", output: output.replace(/\n$/, ""), value: r.value ?? "", cpuMs: cpu, ...(error !== undefined ? { error } : {}), ...(stop ? { stop } : {}) });
  };

  const fn = (name: string, f: (...args: QuickJSHandle[]) => QuickJSHandle | void) => {
    const h = vm.newFunction(name, f);
    vm.setProp(vm.global, name, h);
    h.dispose();
  };
  fn("__print", (h) => {
    if (outputFull) return;
    const text = vm.getString(h);
    if (output.length + text.length + 1 > input.outputChars) {
      output += `${text.slice(0, Math.max(0, input.outputChars - output.length - 1))}\n… output cut\n`;
      outputFull = true;
      stop ??= "output";
      return;
    }
    output += `${text}\n`;
  });
  fn("__done", (h) => finish({ value: vm.getString(h) }));
  fn("__fail", (h) => finish({ error: vm.getString(h) }));

  /** Runs QuickJS's pending jobs (promise reactions) after something settled. */
  const pump = () => {
    if (finished) return;
    const r = burst(() => rt.executePendingJobs());
    if (r.error) {
      const e = vm.dump(r.error) as unknown;
      r.error.dispose();
      finish({ error: errorText(e) });
      return;
    }
    if (!finished && pending === 0) finish({ error: "The script never finished: it waits for something that never comes (only tool calls can be awaited)." });
  };

  let next = 0;
  const waiting = new Map<number, { resolve: (h: QuickJSHandle) => void }>();
  port.on("message", (m: CoreMessage) => {
    if (m.t !== "result" || finished) return;
    const d = waiting.get(m.n);
    if (!d) return;
    waiting.delete(m.n);
    pending--;
    post({ t: "busy" });
    const s = vm.newString(JSON.stringify({ ok: m.ok, text: m.text }));
    d.resolve(s);
    s.dispose();
    pump();
  });
  fn("__call", (idH, argsH) => {
    const d = vm.newPromise();
    const n = ++next;
    pending++;
    waiting.set(n, { resolve: (h) => d.resolve(h) });
    post({ t: "call", n, toolId: vm.getString(idH), args: argsH ? vm.getString(argsH) : "{}" });
    return d.handle;
  });

  const ids = vm.newString(JSON.stringify(input.toolIds));
  vm.setProp(vm.global, "__ids", ids);
  ids.dispose();

  const wrapped = `${PRELUDE}\n(async () => {\n${input.code}\n})().then((v) => __done(v === undefined ? "" : __fmt(v)), (e) => __fail(e && e.name ? e.name + ": " + e.message : String(e)));`;
  post({ t: "busy" });
  try {
    const r = burst(() => vm.evalCode(wrapped, "script.js"));
    if (r.error) {
      const e = vm.dump(r.error) as unknown;
      r.error.dispose();
      finish({ error: errorText(e) });
    } else {
      r.value.dispose();
      pump();
    }
  } catch (err) {
    finish({ error: errorText(err) });
  }
  // The Core ends the worker once it has the result; the instance is never reused.
}

if (parentPort && workerData && typeof (workerData as { t3CodeWorker?: unknown }).t3CodeWorker === "object") {
  void main((workerData as { t3CodeWorker: WorkerInput }).t3CodeWorker);
}
