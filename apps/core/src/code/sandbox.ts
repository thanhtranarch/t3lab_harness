/**
 * The Code Mode sandbox (packages/protocol/src/codeMode.ts), the Core's side. Each snippet runs in
 * a new worker thread (worker.ts) with its own QuickJS WebAssembly instance; the worker is ended
 * afterwards, so nothing a snippet leaves behind reaches the next one.
 *
 * Inside the worker there is no `require`, `import`, `process`, `fetch`, timers or files: the
 * snippet can only print and call tools. Each tool call comes here and goes to `onCall`, which
 * runs it with the same permission checks, change sets, guards and events as a direct call.
 * This is the same on Windows, Linux and macOS, unlike the OS sandbox of Builder scripts
 * (tools/scriptSandbox.ts).
 *
 * Limits: QuickJS stops the snippet after `burstMs` of computing without a tool call and after
 * `cpuMs` in all, and at its memory limit. A watchdog here ends the worker when a single native
 * operation keeps it busy past those limits (QuickJS cannot interrupt one). Waiting for a tool or
 * an approval does not count. The run's signal ends it at once.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { CODE_LIMITS, type ScriptReport } from "@t3lab/protocol";
import type { CoreMessage, WorkerInput, WorkerMessage } from "./worker.js";

export interface ScriptLimits {
  cpuMs: number;
  burstMs: number;
  memoryBytes: number;
  stackBytes: number;
  calls: number;
  resultChars: number;
  outputChars: number;
  codeChars: number;
}

export interface ScriptCallResult {
  text: string;
  isError: boolean;
  /** The call was refused by the user, a rule, a mode or the script's own policy. */
  denied?: boolean;
}

export interface RunScriptOptions {
  /** Tool ids the snippet gets as `tools.<server>.<name>`; other ids still go to onCall, which refuses them. */
  toolIds: readonly string[];
  /** Runs one tool call. Calls come one at a time, in the order the snippet made them. */
  onCall(toolId: string, args: unknown): Promise<ScriptCallResult>;
  signal: AbortSignal;
  limits?: Partial<ScriptLimits>;
}

export interface ScriptResult {
  /** What the snippet printed. */
  output: string;
  /** Its return value as text ("" for none). */
  value: string;
  report: ScriptReport;
}

/** Extra time the watchdog gives the worker over QuickJS's own limits (start-up, messages). */
const WATCHDOG_GRACE_MS = 1500;
/** Time the worker may take to start and load QuickJS. */
const START_MS = 15_000;

/**
 * Where the worker is: next to this file when built with tsc (worker.js) or run from sources
 * (worker.ts, with tsx), or next to the bundled Core (codeWorker.mjs, scripts/package-resources.mjs).
 */
function workerTarget(): { url: URL; execArgv?: string[] } {
  const here = import.meta.url;
  if (here.endsWith(".ts")) return { url: new URL("./worker.ts", here), execArgv: ["--import", "tsx"] };
  const built = new URL("./worker.js", here);
  if (existsSync(fileURLToPath(built))) return { url: built };
  return { url: new URL("./codeWorker.mjs", here) };
}

/** Runs a snippet; never throws (errors and limits are in the report). */
export async function runScript(code: string, o: RunScriptOptions): Promise<ScriptResult> {
  const lim: ScriptLimits = { ...CODE_LIMITS, ...o.limits };
  const report: ScriptReport = { calls: 0, failed: 0, denied: 0, cpuMs: 0 };
  const fail = (error: string, limit?: ScriptReport["limit"]): ScriptResult => ({ output: "", value: "", report: { ...report, error, ...(limit ? { limit } : {}) } });
  if (code.length > lim.codeChars) return fail(`The script has ${code.length} characters; at most ${lim.codeChars}.`, "code");
  if (o.signal.aborted) return fail("Stopped.", "stopped");

  const input: WorkerInput = { code, toolIds: [...o.toolIds], cpuMs: lim.cpuMs, burstMs: lim.burstMs, memoryBytes: lim.memoryBytes, stackBytes: lim.stackBytes, outputChars: lim.outputChars };
  const target = workerTarget();
  const worker = new Worker(target.url, {
    workerData: { t3CodeWorker: input },
    ...(target.execArgv ? { execArgv: target.execArgv } : {}),
    // The worker's own JavaScript heap (QuickJS's heap is WebAssembly memory, capped by QuickJS).
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    stdout: true,
    stderr: true,
  });

  let stop: ScriptReport["limit"];
  let callLimitHit = false;
  /** Computing since (ms), or undefined while starting or waiting for a tool. The worker says "busy" when QuickJS starts the snippet. */
  let busySince: number | undefined;
  let busyTotal = 0;
  let started = false;
  const t0 = Date.now();

  return await new Promise<ScriptResult>((resolve) => {
    let ended = false;
    const end = (r: ScriptResult) => {
      if (ended) return;
      ended = true;
      clearInterval(watchdog);
      o.signal.removeEventListener("abort", onAbort);
      void worker.terminate().catch(() => {});
      resolve(r);
    };
    const killed = (error: string, limit: ScriptReport["limit"]) => end({ output: "", value: "", report: { ...report, cpuMs: busyTotal + (busySince ? Date.now() - busySince : 0), error, limit } });
    const onAbort = () => killed("Stopped.", "stopped");
    o.signal.addEventListener("abort", onAbort, { once: true });

    const cpuError = `The script computed for too long (at most ${(lim.burstMs / 1000).toFixed(2)} s between two tool calls, ${(lim.cpuMs / 1000).toFixed(0)} s in all). Do less work in the script, or ask the tools for less data.`;
    const watchdog = setInterval(() => {
      const now = Date.now();
      if (!started) {
        if (now - t0 > START_MS) killed("The script sandbox did not start.", undefined);
        return;
      }
      if (busySince === undefined) return;
      const burst = now - busySince;
      if (burst > lim.burstMs + WATCHDOG_GRACE_MS || busyTotal + burst > lim.cpuMs + WATCHDOG_GRACE_MS) killed(cpuError, "cpu");
    }, 100);
    watchdog.unref?.();

    const reply = (m: CoreMessage) => {
      if (!ended) worker.postMessage(m);
    };

    /** One call at a time, in order. */
    let queue: Promise<void> = Promise.resolve();
    const onCall = (m: Extract<WorkerMessage, { t: "call" }>) => {
      // The snippet waits from here until the result is back.
      if (busySince !== undefined) busyTotal += Date.now() - busySince;
      busySince = undefined;
      queue = queue.then(async () => {
        if (ended) return;
        if (report.calls >= lim.calls) {
          callLimitHit = true;
          report.failed++;
          return reply({ t: "result", n: m.n, ok: false, text: `Limit: a script may make at most ${lim.calls} tool calls.` });
        }
        report.calls++;
        let args: unknown;
        try {
          args = JSON.parse(m.args);
        } catch {
          report.failed++;
          return reply({ t: "result", n: m.n, ok: false, text: "The arguments are not JSON." });
        }
        let r: ScriptCallResult;
        try {
          r = await o.onCall(m.toolId, args);
        } catch (err) {
          r = { text: err instanceof Error ? err.message : String(err), isError: true };
        }
        if (r.isError) report.failed++;
        if (r.denied) report.denied++;
        const text = r.text.length > lim.resultChars ? `${r.text.slice(0, lim.resultChars)}\n… cut at ${lim.resultChars} characters` : r.text;
        reply({ t: "result", n: m.n, ok: !r.isError, text });
      });
    };

    worker.on("message", (m: WorkerMessage) => {
      if (ended) return;
      started = true;
      if (m.t === "call") onCall(m);
      else if (m.t === "busy") busySince = Date.now();
      else if (m.t === "done") {
        stop = m.stop ?? (callLimitHit ? "calls" : undefined);
        let error = m.error;
        if (stop === "cpu" && error !== undefined) error = cpuError;
        if (stop === "memory") error = `The script used more than ${Math.round(lim.memoryBytes / 1024 / 1024)} MB. Ask the tools for fewer fields or rows.`;
        end({ output: m.output, value: m.value, report: { ...report, cpuMs: m.cpuMs, ...(error !== undefined ? { error } : {}), ...(stop ? { limit: stop } : {}) } });
      }
    });
    worker.on("error", (err) => killed(/memory/i.test(err.message) ? `The script used too much memory.` : `The script sandbox failed: ${err.message}`, /memory/i.test(err.message) ? "memory" : undefined));
    worker.on("exit", () => {
      if (!ended) killed("The script sandbox ended.", undefined);
    });
  });
}
