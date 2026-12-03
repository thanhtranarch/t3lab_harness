/**
 * Starting an external agent's program (ACP agents, process agents, their --version check).
 *
 * Windows starts a .cmd or .bat file (npm installs every agent as a .cmd shim) only through
 * cmd.exe, and cmd.exe reads the whole line itself: an unquoted path with a space in it
 * ("C:\Users\Nguyen Van A\AppData\Roaming\npm\codex-acp.cmd") breaks, and & | < > ^ % ( ) " in an
 * argument run as commands or expand variables. `shell: true` quotes nothing. So the line is
 * built here, the way cross-spawn builds it: every argument quoted for the program, then every
 * character cmd.exe gives a meaning escaped with ^, twice for the arguments (once for the line
 * cmd.exe runs, once more for the shim's own %* line). Everything else starts without a shell.
 *
 * The environment is the Core's without secrets (security/childEnv.ts), with the proxy and
 * certificate variables, then what the harness adds and what the agent's config sets.
 */
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { join } from "node:path";
import { withNetworkEnv } from "../net/proxy.js";
import { childEnv } from "../security/childEnv.js";

/** Characters cmd.exe gives a meaning to on a command line (cross-spawn's list). */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
const caret = (s: string) => s.replace(CMD_META, "^$1");

/** True when Windows can start this file only through cmd.exe. */
export const needsCmd = (program: string, platform: NodeJS.Platform = process.platform) => platform === "win32" && /\.(cmd|bat)$/i.test(program);

/**
 * One argument as a Windows program splits its command line (the C runtime's rules): in quotes,
 * a quote as \", and backslashes before a quote or before the closing quote doubled.
 */
export function quoteArg(arg: string): string {
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;
}

/**
 * The line cmd.exe runs for a .cmd / .bat program: the path escaped (a path in quotes would still
 * expand %VAR%), each argument quoted and escaped twice. cmd.exe cannot carry a line break or a
 * NUL in an argument: those are refused, never cut.
 */
export function quoteCmd(program: string, args: readonly string[]): string {
  for (const a of [program, ...args]) {
    if (/[\r\n\0]/.test(a)) throw new Error("A line break cannot be passed to a .cmd or .bat program on Windows");
  }
  return [caret(program), ...args.map((a) => caret(caret(quoteArg(a))))].join(" ");
}

/**
 * The environment of an agent process. `extra`: what the harness adds on purpose (T3_CORE_PORT,
 * T3_CORE_TOKEN, PATH with t3lab); `config`: the agent's own `env` from agents.json, set last.
 */
export function agentEnv(extra?: Record<string, string>, config?: Record<string, string>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...withNetworkEnv(childEnv(base, extra)), ...config };
}

export interface SpawnAgentOptions {
  cwd?: string;
  env: NodeJS.ProcessEnv;
  stdio?: StdioOptions;
  platform?: NodeJS.Platform;
}

/**
 * Starts an agent's program with no shell, or through cmd.exe with a quoted line when it is a
 * .cmd / .bat file on Windows. Elsewhere it gets its own process group, so killTree (process.ts)
 * ends the processes it starts too.
 */
export function spawnAgent(program: string, args: readonly string[], o: SpawnAgentOptions): ChildProcess {
  const platform = o.platform ?? process.platform;
  const base = { ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env, stdio: o.stdio ?? (["pipe", "pipe", "pipe"] as StdioOptions), windowsHide: true, detached: platform !== "win32" };
  if (needsCmd(program, platform)) {
    // /d: no AutoRun commands; /s /c "<line>": cmd.exe drops only the outer quotes.
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${quoteCmd(program, args)}"`], { ...base, windowsVerbatimArguments: true });
  }
  return spawn(program, [...args], base);
}

/**
 * Kills a process and the processes it started (on Windows taskkill /T, elsewhere its process
 * group: spawnAgent starts agents detached). Resolves once that is done, at most after 5 s.
 */
export function killTree(p: ChildProcess): Promise<void> {
  if (p.exitCode !== null || p.signalCode !== null || !p.pid) return Promise.resolve();
  const pid = p.pid;
  const fallback = () => {
    try {
      p.kill("SIGKILL");
    } catch {
      // already gone
    }
  };
  return new Promise<void>((resolve) => {
    try {
      if (process.platform === "win32") {
        // By full path: a bare name is looked up in the current folder first.
        const exe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
        const k = spawn(exe, ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        const t = setTimeout(resolve, 5000);
        t.unref?.();
        k.on("exit", () => {
          clearTimeout(t);
          resolve();
        });
        k.on("error", () => {
          clearTimeout(t);
          fallback();
          resolve();
        });
        return;
      }
      process.kill(-pid, "SIGKILL");
    } catch {
      fallback();
    }
    resolve();
  });
}
