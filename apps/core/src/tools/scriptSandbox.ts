/**
 * The sandbox of a Builder script tool (docs/architecture.md 9.4): how the Core wraps the script's
 * command on each OS, and what that enforces. `planSandbox` is a pure function of its input, so
 * the Windows and macOS plans are tested on Linux too (they are not run there).
 *
 * - Windows: the Shell's exe in `--t3-sandbox-run` mode puts the script in a Job Object (memory
 *   and CPU time of all its processes together, number of processes, kill on close, no breakaway,
 *   no clipboard). Without the Shell (the Core started by hand) there is no runner: only Node's
 *   heap cap applies. The network and files are not limited on Windows.
 * - Linux: `ulimit` in /bin/sh before `exec` (RLIMIT_CPU and RLIMIT_DATA per process, no core
 *   files). With bubblewrap installed and working: new namespaces (no network when the tool says
 *   none, own process tree, no IPC), the system read-only, the home folder, /tmp and /run hidden,
 *   writes only in the run's folder (and uv's folders for Python).
 * - macOS: the same `ulimit` (the kernel enforces the CPU limit, not the data limit). With
 *   network none, `sandbox-exec` with a profile that denies the network.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { childEnv } from "../security/childEnv.js";
import type { UserToolNetwork, UserToolSandboxGuard, UserToolSandboxReport } from "@t3lab/protocol";

export interface SandboxInput {
  platform: NodeJS.Platform;
  runtime: "python" | "node";
  program: string;
  args: string[];
  /** The run's own folder (cwd, the script file, TEMP). */
  workdir: string;
  memoryMb: number;
  cpuSeconds: number;
  network: UserToolNetwork;
  /** Wall-clock backup for the Windows runner (the Core's own timer comes first). */
  wallMs: number;
  processes: number;
  /** Folders the script may write besides workdir (uv's Python and cache). */
  writable: string[];
  /** Folders kept readable when the home folder, /tmp and /run are hidden (the runtimes' own folders). */
  readable: string[];
  /** The home folder to hide (bubblewrap). */
  home?: string | undefined;
  /** Windows: the Job Object runner (the Shell's exe). */
  helper?: string | undefined;
  /** Linux: bubblewrap, when it is installed and works on this PC. */
  bwrap?: string | undefined;
  /** macOS: sandbox-exec. */
  sandboxExec?: string | undefined;
}

export interface SandboxPlan {
  program: string;
  args: string[];
  report: Omit<UserToolSandboxReport, "hit">;
  /** True when the script cannot reach the network (Python needs uv to fetch first, outside). */
  networkBlocked: boolean;
}

/** The first argument of the Windows runner (apps/desktop/src-tauri/src/sandbox.rs). */
export const HELPER_FLAG = "--t3-sandbox-run";
/** The runner's last stderr line when a limit was hit. */
export const LIMIT_LINE = "T3_SANDBOX_LIMIT ";

/** sh: limits for this process and what it execs, then the command ("$0" "$@"). */
export function ulimitScript(cpuSeconds: number, memoryMb: number): string {
  // Soft CPU limit first (SIGXCPU), hard 2 s later (SIGKILL) for a script that ignores SIGXCPU.
  // A limit the shell cannot set (already lower) keeps the lower one.
  return [
    "ulimit -c 0 2>/dev/null",
    `ulimit -S -t ${cpuSeconds} 2>/dev/null`,
    `ulimit -H -t ${cpuSeconds + 2} 2>/dev/null`,
    `ulimit -d ${memoryMb * 1024} 2>/dev/null`,
    'exec "$0" "$@"',
  ].join("; ");
}

/** bubblewrap arguments before the command. */
export function bwrapArgs(i: Pick<SandboxInput, "workdir" | "network" | "writable" | "readable" | "home">): string[] {
  const a = ["--die-with-parent", "--new-session", "--unshare-all"];
  if (i.network === "allowed") a.push("--share-net");
  a.push("--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/run");
  // /run/user holds the D-Bus and keyring sockets; DNS through systemd-resolved needs its folder.
  if (i.network === "allowed") a.push("--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve");
  if (i.home && i.home !== "/") a.push("--tmpfs", i.home);
  for (const r of i.readable) a.push("--ro-bind-try", r, r);
  for (const w of i.writable) a.push("--bind-try", w, w);
  a.push("--bind", i.workdir, i.workdir, "--chdir", i.workdir);
  return a;
}

/** sandbox-exec profile (macOS): everything as usual, but no network. */
export const MAC_NO_NETWORK_PROFILE = "(version 1)(allow default)(deny network*)";

export function planSandbox(i: SandboxInput): SandboxPlan {
  const heap: UserToolSandboxGuard[] = i.runtime === "node" ? ["heap"] : [];
  const wantNet: UserToolSandboxGuard[] = i.network === "none" ? ["network"] : [];
  if (i.platform === "win32") {
    if (!i.helper) {
      return { program: i.program, args: i.args, networkBlocked: false, report: { via: [], enforced: heap, notEnforced: ["memory", "cpu", "processes", ...wantNet, "files"] } };
    }
    const args = [HELPER_FLAG, "--memory-mb", String(dataLimitMb(i.runtime, i.memoryMb)), "--cpu-seconds", String(i.cpuSeconds), "--processes", String(i.processes), "--wall-ms", String(i.wallMs), "--", i.program, ...i.args];
    return { program: i.helper, args, networkBlocked: false, report: { via: ["Job Object"], enforced: [...heap, "memory", "cpu", "processes", "clipboard"], notEnforced: [...wantNet, "files"] } };
  }
  let inner = [i.program, ...i.args];
  const via = ["rlimit"];
  let networkBlocked = false;
  const enforced: UserToolSandboxGuard[] = [...heap, "cpu"];
  const notEnforced: UserToolSandboxGuard[] = [];
  // RLIMIT_DATA: the Linux kernel counts every private writable mapping; macOS does not enforce it.
  if (i.platform === "darwin") notEnforced.push("memory");
  else enforced.push("memory");
  if (i.platform === "linux" && i.bwrap) {
    inner = [i.bwrap, ...bwrapArgs(i), "--", ...inner];
    via.push("bubblewrap");
    enforced.push("files");
    if (i.network === "none") {
      enforced.push("network");
      networkBlocked = true;
    }
  } else if (i.platform === "darwin" && i.sandboxExec && i.network === "none") {
    inner = [i.sandboxExec, "-p", MAC_NO_NETWORK_PROFILE, ...inner];
    via.push("sandbox-exec");
    enforced.push("network");
    networkBlocked = true;
    notEnforced.push("files");
  } else {
    notEnforced.push(...wantNet, "files");
  }
  notEnforced.push("processes");
  return { program: "/bin/sh", args: ["-c", ulimitScript(i.cpuSeconds, dataLimitMb(i.runtime, i.memoryMb)), ...inner], networkBlocked, report: { via, enforced, notEnforced } };
}

/**
 * Room for Node's own memory (code, threads, buffers) above its JS heap cap. With RLIMIT_DATA equal
 * to the heap cap, the kernel refuses V8's pages before the cap is reached, and V8 can keep
 * collecting garbage instead of failing (seen on the Ubuntu CI runner): the script then only ends
 * at its time limit. The heap cap (--max-old-space-size = memoryMb) is what stops a runaway script.
 */
export const NODE_NATIVE_MB = 256;

/** RLIMIT_DATA for a run: the memory limit, plus Node's own room for Node scripts. */
export function dataLimitMb(runtime: string, memoryMb: number): number {
  return runtime === "node" ? memoryMb + NODE_NATIVE_MB : memoryMb;
}

const MEMORY_TEXT = /MemoryError|heap out of memory|Array buffer allocation failed|Cannot allocate memory|std::bad_alloc|out of memory/i;

/**
 * The limit that ended or failed a run, from its exit and stderr: the Windows runner's line, a
 * CPU signal (SIGXCPU, or 152 = 128 + SIGXCPU when uv passes the child's end on as a code), or an
 * out-of-memory message of Node or Python.
 */
export function limitHit(exit: { code: number | null; signal: NodeJS.Signals | null }, stderr: string): UserToolSandboxReport["hit"] {
  const line = new RegExp(`${LIMIT_LINE}(memory|cpu|processes)\\s*$`).exec(stderr.trimEnd());
  if (line) return line[1] as "memory" | "cpu" | "processes";
  if (exit.signal === "SIGXCPU" || exit.code === 152) return "cpu";
  if (exit.code !== 0 && MEMORY_TEXT.test(stderr)) return "memory";
  return undefined;
}

/** Removes the runner's limit line from the stderr the user sees. */
export function stripLimitLine(stderr: string): string {
  return stderr.replace(new RegExp(`\\n?${LIMIT_LINE}\\w+\\s*$`), "");
}

let bwrapProbe: string | null | undefined;

/**
 * bubblewrap when it is on PATH and can make the namespaces it needs here (some distributions
 * turn off unprivileged user namespaces). Checked once.
 */
export function findBwrap(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (bwrapProbe !== undefined) return bwrapProbe ?? undefined;
  bwrapProbe = null;
  if (process.platform !== "linux" || env.T3_SANDBOX_BWRAP === "0") return undefined;
  for (const dir of (env.PATH ?? "").split(":")) {
    const p = `${dir}/bwrap`;
    if (!dir || !existsSync(p)) continue;
    const r = spawnSync(p, ["--die-with-parent", "--unshare-all", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "true"], { stdio: "ignore", timeout: 5000, env: childEnv(env) });
    if (r.status === 0) bwrapProbe = p;
    break;
  }
  return bwrapProbe ?? undefined;
}

export function findSandboxExec(): string | undefined {
  return process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec") ? "/usr/bin/sandbox-exec" : undefined;
}
