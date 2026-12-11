/**
 * The sandbox of Builder script tools (docs/architecture.md 9.4).
 *
 * - Plans for every OS (pure): what the Core starts on Windows (the Shell's Job Object runner),
 *   Linux (ulimit, bubblewrap) and macOS (ulimit, sandbox-exec), and what each reports. The
 *   Windows and macOS plans are only checked here, not run: this suite runs on Linux.
 * - Real runs on Linux: runaway memory and CPU of Node and Python (through the bundled uv) are
 *   stopped; with bubblewrap, no network, a hidden home folder and no writes outside the run's
 *   folder; the process group is killed when the script ends.
 */
import { spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { UserToolInput } from "@t3lab/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findUv } from "../src/config.js";
import { envSecrets } from "../src/providers/registry.js";
import { HELPER_FLAG, MAC_NO_NETWORK_PROFILE, NODE_NATIVE_MB, bwrapArgs, dataLimitMb, findBwrap, limitHit, planSandbox, stripLimitLine, ulimitScript, type SandboxInput } from "../src/tools/scriptSandbox.js";
import { UserToolStore } from "../src/tools/userTools.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const input = (patch: Partial<SandboxInput> = {}): SandboxInput => ({
  platform: "linux", runtime: "node", program: "/opt/node/bin/node", args: ["--max-old-space-size=512", "/tmp/t3-tool-x/calc.mjs"],
  workdir: "/tmp/t3-tool-x", memoryMb: 512, cpuSeconds: 30, network: "none", wallMs: 35_000, processes: 64,
  writable: [], readable: ["/opt/node/bin"], home: "/home/ana", ...patch,
});

describe("Script sandbox plans (every OS, not run)", () => {
  it("Windows with the Shell: the Job Object runner gets every limit, then the command unchanged", () => {
    const p = planSandbox(input({ platform: "win32", program: "C:\\app\\uv.exe", args: ["run", "--no-project", "C:\\T\\calc.py"], runtime: "python", helper: "C:\\app\\t3lab-harness.exe" }));
    expect(p.program).toBe("C:\\app\\t3lab-harness.exe");
    expect(p.args).toEqual([HELPER_FLAG, "--memory-mb", "512", "--cpu-seconds", "30", "--processes", "64", "--wall-ms", "35000", "--", "C:\\app\\uv.exe", "run", "--no-project", "C:\\T\\calc.py"]);
    // Honest: the network and files are not limited on Windows; Python has no heap flag.
    expect(p.report).toEqual({ via: ["Job Object"], enforced: ["memory", "cpu", "processes", "clipboard"], notEnforced: ["network", "files"] });
    expect(p.networkBlocked).toBe(false);
  });

  it("the data limit is the memory limit, plus Node's own room for Node scripts", () => {
    expect(dataLimitMb("python", 128)).toBe(128);
    expect(dataLimitMb("node", 64)).toBe(64 + NODE_NATIVE_MB);
    expect(planSandbox(input({ runtime: "python", program: "/usr/bin/uv", args: ["run", "x.py"] })).args[1]).toBe(ulimitScript(30, 512));
  });

  it("Windows without the Shell (Core started by hand): no runner, only Node's heap cap", () => {
    const p = planSandbox(input({ platform: "win32", program: "node.exe", args: ["x.mjs"] }));
    expect(p).toMatchObject({ program: "node.exe", args: ["x.mjs"], report: { via: [], enforced: ["heap"], notEnforced: ["memory", "cpu", "processes", "network", "files"] } });
    // A tool that allows the network does not list it as missing.
    expect(planSandbox(input({ platform: "win32", network: "allowed" })).report.notEnforced).not.toContain("network");
  });

  it("Linux with bubblewrap: ulimit, then bwrap with no network, the home folder hidden and only the run's folder writable", () => {
    const p = planSandbox(input({ bwrap: "/usr/bin/bwrap", writable: ["/data/runtimes"] }));
    expect(p.program).toBe("/bin/sh");
    // Node gets room for its own memory above the heap cap, so the heap cap is what stops it.
    expect(p.args.slice(0, 2)).toEqual(["-c", ulimitScript(30, 512 + NODE_NATIVE_MB)]);
    const rest = p.args.slice(2);
    expect(rest[0]).toBe("/usr/bin/bwrap");
    expect(rest.slice(rest.indexOf("--"))).toEqual(["--", "/opt/node/bin/node", "--max-old-space-size=512", "/tmp/t3-tool-x/calc.mjs"]);
    expect(rest).toContain("--unshare-all");
    expect(rest).not.toContain("--share-net");
    expect(p.report).toEqual({ via: ["rlimit", "bubblewrap"], enforced: ["heap", "cpu", "memory", "files", "network"], notEnforced: ["processes"] });
    expect(p.networkBlocked).toBe(true);
  });

  it("bubblewrap mounts in order: system read-only, then /tmp, /run and home hidden, then the folders the run needs", () => {
    const a = bwrapArgs({ workdir: "/tmp/t3-tool-x", network: "allowed", writable: ["/data/rt"], readable: ["/tmp/.mount_app/usr/bin"], home: "/home/ana" });
    const at = (...xs: string[]) => {
      for (let i = 0; i < a.length; i++) if (xs.every((x, j) => a[i + j] === x)) return i;
      return -1;
    };
    expect(at("--share-net")).toBeGreaterThan(0);
    expect(at("--ro-bind", "/", "/")).toBeLessThan(at("--tmpfs", "/tmp"));
    expect(at("--tmpfs", "/run")).toBeLessThan(at("--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve"));
    expect(at("--tmpfs", "/home/ana")).toBeGreaterThan(at("--tmpfs", "/tmp"));
    // An AppImage's runtime under /tmp stays readable; uv's folder is writable; the run's folder last.
    expect(at("--ro-bind-try", "/tmp/.mount_app/usr/bin", "/tmp/.mount_app/usr/bin")).toBeGreaterThan(at("--tmpfs", "/home/ana"));
    expect(at("--bind-try", "/data/rt", "/data/rt")).toBeGreaterThan(at("--tmpfs", "/home/ana"));
    expect(a.slice(-5)).toEqual(["--bind", "/tmp/t3-tool-x", "/tmp/t3-tool-x", "--chdir", "/tmp/t3-tool-x"]);
    // No home folder to hide when HOME is / or missing.
    expect(bwrapArgs({ workdir: "/w", network: "none", writable: [], readable: [], home: "/" }).filter((x) => x === "--tmpfs")).toHaveLength(2);
  });

  it("Linux without bubblewrap: limits only; the network and files are not limited and the report says so", () => {
    const p = planSandbox(input({ runtime: "python", program: "/usr/bin/uv", args: ["run", "x.py"] }));
    expect(p.args.slice(2)).toEqual(["/usr/bin/uv", "run", "x.py"]);
    expect(p.report).toEqual({ via: ["rlimit"], enforced: ["cpu", "memory"], notEnforced: ["network", "files", "processes"] });
    expect(p.networkBlocked).toBe(false);
  });

  it("macOS: ulimit (the data limit is not enforced there) and sandbox-exec without network", () => {
    const p = planSandbox(input({ platform: "darwin", sandboxExec: "/usr/bin/sandbox-exec" }));
    expect(p.args.slice(2, 5)).toEqual(["/usr/bin/sandbox-exec", "-p", MAC_NO_NETWORK_PROFILE]);
    expect(MAC_NO_NETWORK_PROFILE).toContain("(deny network*)");
    expect(p.report).toEqual({ via: ["rlimit", "sandbox-exec"], enforced: ["heap", "cpu", "network"], notEnforced: ["memory", "files", "processes"] });
    // Network allowed: no sandbox-exec at all.
    const open = planSandbox(input({ platform: "darwin", sandboxExec: "/usr/bin/sandbox-exec", network: "allowed" }));
    expect(open.args).not.toContain("/usr/bin/sandbox-exec");
    expect(open.report.via).toEqual(["rlimit"]);
  });

  it("ulimit: no core files, soft then hard CPU limit, data limit in KB, then exec of the command", () => {
    expect(ulimitScript(5, 256)).toBe('ulimit -c 0 2>/dev/null; ulimit -S -t 5 2>/dev/null; ulimit -H -t 7 2>/dev/null; ulimit -d 262144 2>/dev/null; exec "$0" "$@"');
  });

  it("names the limit that stopped a run", () => {
    expect(limitHit({ code: 137, signal: null }, "boom\nT3_SANDBOX_LIMIT cpu\n")).toBe("cpu");
    expect(limitHit({ code: 1, signal: null }, "MemoryError\n\nT3_SANDBOX_LIMIT memory")).toBe("memory");
    expect(limitHit({ code: 1, signal: null }, "T3_SANDBOX_LIMIT processes")).toBe("processes");
    expect(limitHit({ code: null, signal: "SIGXCPU" }, "")).toBe("cpu");
    expect(limitHit({ code: 152, signal: null }, "")).toBe("cpu");
    expect(limitHit({ code: 1, signal: null }, "Traceback…\nMemoryError")).toBe("memory");
    expect(limitHit({ code: null, signal: "SIGABRT" }, "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")).toBe("memory");
    expect(limitHit({ code: 0, signal: null }, "warning: out of memory? no")).toBeUndefined();
    expect(limitHit({ code: 3, signal: null }, "boom")).toBeUndefined();
    expect(stripLimitLine("boom\nT3_SANDBOX_LIMIT cpu\n")).toBe("boom");
    expect(stripLimitLine("boom")).toBe("boom");
  });
});

const linux = process.platform === "linux";
const uv = findUv();
const bwrap = linux ? findBwrap() : undefined;

// uv alone is not enough: behind a proxy or offline it cannot fetch Python, and the Python suites would fail
// for that reason only. Probe once, with the Core's own uv setting (managed Python only), and skip with a
// reason when uv cannot run Python here. T3_REQUIRE_UV_PYTHON=1 (set in CI) turns a failed probe into a
// failure, so a skip never hides a broken sandbox where Python is expected to work.
const uvRuns = (args: string[]): boolean =>
  !!uv && spawnSync(uv, args, { encoding: "utf8", timeout: 300_000, env: { ...process.env, UV_NO_PROGRESS: "1", UV_PYTHON_PREFERENCE: "only-managed" } }).status === 0;
const uvPython = linux && uvRuns(["run", "--no-project", "--quiet", "python", "-c", "print(1)"]);
const uvPackages = uvPython && uvRuns(["run", "--no-project", "--quiet", "--with", "six", "python", "-c", "import six"]);
if (process.env.T3_REQUIRE_UV_PYTHON === "1" && linux && !uvPackages) {
  throw new Error(`T3_REQUIRE_UV_PYTHON=1, but ${uv ? "uv cannot run Python or fetch a package here" : "uv was not found"}`);
}
if (linux && uv && !uvPython) console.warn("scriptSandbox: uv is here but cannot run Python (no network or proxy?); the Python sandbox tests are skipped");
else if (uvPython && !uvPackages) console.warn("scriptSandbox: uv runs Python but cannot fetch packages; the package test is skipped");

const script = (code: string, patch: Partial<Extract<UserToolInput, { kind: "script" }>> = {}): UserToolInput => ({
  kind: "script", id: "probe", title: "Probe", description: "Runs a script", runtime: "node", script: code,
  inputSchema: { type: "object", properties: {} }, timeoutMs: 60_000, ...patch,
});
const store = (bw: string | null) => new UserToolStore({ file: null, secrets: envSecrets({}), blockedPorts: () => [], uv, isolation: { bwrap: bw } });

// Each mode the Linux Core can be in: with bubblewrap (when it works here) and without.
const modes: [string, string | null][] = [["limits only", null], ...(bwrap ? [["bubblewrap", bwrap] as [string, string]] : [])];

// The Linux suites test the Linux sandbox itself (setrlimit through sh, bubblewrap); Windows has its own tests in sandbox.rs.
describe.skipIf(!linux)("Script sandbox on Linux: runaway Node scripts", () => {
  for (const [mode, bw] of modes) {
    it(`${mode}: a Node script that fills memory outside the JS heap (Buffers) is stopped at its memory limit`, async () => {
      const r = await store(bw).test(script("const keep = []; for (;;) keep.push(Buffer.alloc(1e7, 1));", { sandbox: { memoryMb: 128 } }), {});
      expect(r, r.script?.stderr).toMatchObject({ ok: false, error: "memory", script: { sandbox: { hit: "memory" } } });
    }, 60_000);

    it(`${mode}: a Node script that spins is stopped at its CPU time limit, long before the time limit`, async () => {
      const t0 = Date.now();
      const r = await store(bw).test(script("for (;;) {}", { sandbox: { cpuSeconds: 1 } }), {});
      expect(r, r.script?.stderr).toMatchObject({ ok: false, error: "cpu", script: { timedOut: false, sandbox: { hit: "cpu" } } });
      expect(r.output).toMatch(/CPU time limit of 1 s/);
      expect(Date.now() - t0).toBeLessThan(20_000);
    }, 60_000);
  }

  it("what the script leaves running in its process group ends with it", async () => {
    const marker = join(mkdtempSync(join(tmpdir(), "t3-sbx-orphan-")), "child-ran");
    const code = `
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["-e", ${JSON.stringify(`setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x"), 1500)`)}], { stdio: "ignore" }).unref();
      console.log("bye");
    `;
    // Without bubblewrap the child could write the marker; the group kill must stop it.
    const r = await store(null).test(script(code), {});
    expect(r).toMatchObject({ ok: true, output: "bye" });
    await sleep(2500);
    expect(existsSync(marker)).toBe(false);
  }, 15_000);
});

describe.skipIf(!uvPython)("Script sandbox on Linux: runaway Python scripts (bundled uv)", () => {
  for (const [mode, bw] of modes) {
    it(`${mode}: a Python script that fills memory gets MemoryError at its memory limit`, async () => {
      const r = await store(bw).test(script("keep = []\nwhile True:\n    keep.append(bytearray(10**7))\n", { runtime: "python", sandbox: { memoryMb: 128 } }), {});
      expect(r, r.script?.stderr).toMatchObject({ ok: false, error: "memory", script: { sandbox: { hit: "memory" } } });
      expect(r.script?.stderr).toMatch(/MemoryError/);
    }, 300_000);

    it(`${mode}: a Python script that spins is stopped at its CPU time limit`, async () => {
      const r = await store(bw).test(script("while True:\n    pass\n", { runtime: "python", sandbox: { cpuSeconds: 1 } }), {});
      expect(r, r.script?.stderr).toMatchObject({ ok: false, error: "cpu", script: { timedOut: false, sandbox: { hit: "cpu" } } });
    }, 300_000);
  }

  it("a normal Python script still works and prints its answer", async () => {
    const r = await store(bwrap ?? null).test(script("import json, sys\nprint(json.dumps({'n': json.load(sys.stdin)['n'] * 2}))\n", { runtime: "python" }), { n: 21 });
    expect(r, `${r.output}\n${r.script?.stderr}`).toMatchObject({ ok: true, output: '{"n": 42}' });
  }, 300_000);
});

describe.skipIf(!linux || !bwrap)("Script sandbox on Linux with bubblewrap: network and files", () => {
  let server: Server;
  let url = "";
  const home = homedir();
  const secretDir = mkdtempSync(join(home, ".t3-sbx-secret-"));
  const secretFile = join(secretDir, "key.txt");
  const outside = mkdtempSync(join(tmpdir(), "t3-sbx-outside-"));
  beforeAll(async () => {
    writeFileSync(secretFile, "do-not-read");
    server = createServer((_req, res) => res.end("hello"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    rmSync(secretDir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    await new Promise<void>((r) => server.close(() => r()));
  });

  const fetchCode = () => `
    try { const r = await fetch(${JSON.stringify(url)}); console.log("reached " + (await r.text())); }
    catch (e) { console.log("blocked " + (e.cause?.code ?? e.message)); }
  `;

  it("network none: the script cannot connect, even to this PC; the report says the network is blocked", async () => {
    const r = await store(bwrap!).test(script(fetchCode()), {});
    expect(r.ok, r.script?.stderr).toBe(true);
    expect(r.output).toMatch(/^blocked/);
    expect(r.script?.sandbox).toMatchObject({ via: ["rlimit", "bubblewrap"], enforced: expect.arrayContaining(["network", "files", "memory", "cpu"]) });
  }, 30_000);

  it("network allowed: the same script connects", async () => {
    const r = await store(bwrap!).test(script(fetchCode(), { sandbox: { network: "allowed" } }), {});
    expect(r.output).toBe("reached hello");
    expect(r.script?.sandbox?.enforced).not.toContain("network");
  }, 30_000);

  it("without bubblewrap the network is not blocked, and the report says so", async () => {
    const r = await store(null).test(script(fetchCode()), {});
    expect(r.output).toBe("reached hello");
    expect(r.script?.sandbox).toMatchObject({ via: ["rlimit"], notEnforced: expect.arrayContaining(["network", "files"]) });
  }, 30_000);

  it("files: the home folder is hidden, the system is read-only and only the run's folder takes writes", async () => {
    const code = `
      import { readFileSync, writeFileSync } from "node:fs";
      const tryIt = (f) => { try { f(); return "yes"; } catch (e) { return e.code; } };
      console.log(JSON.stringify({
        readHome: tryIt(() => readFileSync(${JSON.stringify(secretFile)}, "utf8")),
        writeOutside: tryIt(() => writeFileSync(${JSON.stringify(join(outside, "x.txt"))}, "x")),
        writeEtc: tryIt(() => writeFileSync("/etc/t3-sbx-test", "x")),
        writeHere: tryIt(() => writeFileSync("here.txt", "x")),
        writeTemp: tryIt(() => writeFileSync(process.env.TMPDIR + "/t.txt", "x")),
      }));
    `;
    const r = await store(bwrap!).test(script(code), {});
    expect(r.ok, r.script?.stderr).toBe(true);
    const out = JSON.parse(r.output) as Record<string, string>;
    expect(out.readHome).toBe("ENOENT");
    expect(out.writeOutside).toBe("ENOENT"); // /tmp is a fresh, empty tmpfs inside
    expect(["EROFS", "EACCES"]).toContain(out.writeEtc);
    expect(out).toMatchObject({ writeHere: "yes", writeTemp: "yes" });
    expect(existsSync(join(outside, "x.txt"))).toBe(false);
  }, 30_000);

  it.skipIf(!uvPackages)("a Python script with packages runs without network: uv fetches them first, outside the sandbox", async () => {
    const code = "# /// script\n# dependencies = [\"six\"]\n# ///\nimport six, socket\ntry:\n    socket.create_connection(('127.0.0.1', " + "PORT" + "), timeout=2)\n    print('net ' + six.__name__)\nexcept OSError:\n    print('blocked ' + six.__name__)\n";
    const r = await store(bwrap!).test(script(code.replace("PORT", new URL(url).port), { runtime: "python" }), {});
    expect(r, `${r.output}\n${r.script?.stderr}`).toMatchObject({ ok: true, output: "blocked six" });
    expect(r.script?.command).toBe("python probe.py");
  }, 300_000);
});
