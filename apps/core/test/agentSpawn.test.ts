/**
 * Starting and stopping external agents (P3): a .cmd shim in a folder with spaces, arguments cmd.exe
 * would read as commands, an agent that never answers initialize, a stop while it starts, the
 * processes an agent leaves behind, and what its environment holds.
 */
import { DEFAULT_GUARDS } from "@t3lab/protocol";
import type { BusEvent, MessageCreatedPayload, RunFailedPayload } from "@t3lab/protocol";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent, type AcpAgentOptions } from "../src/agents/acp.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { agentEnv, quoteArg, quoteCmd } from "../src/agents/spawn.js";
import { AgentRegistry, type AgentSession } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-spawn.mjs", import.meta.url));
const win = process.platform === "win32";
/** Arguments cmd.exe would read as commands, variables or quotes if they reached it as they are. */
const TRICKY = ["--flag", "with space", "a&b", "%PATH%", 'say "hi"', "x^y|z", "(p) <q>", "50%", "!bang!", "tail\\"];

let cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanup.map((c) => c()));
  cleanup = [];
  delete process.env.ANTHROPIC_API_KEY;
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function gone(pid: number, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}
async function report(file: string, ms = 10_000): Promise<{ argv: string[]; apiKey: string | null; token: string | null; pid: number; grandchild?: number }> {
  const end = Date.now() + ms;
  while (!existsSync(file) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  return JSON.parse(readFileSync(file, "utf8"));
}

/** A folder with spaces in its name (and in its parent's), like C:\Users\Nguyen Van A\AppData\Roaming\npm. */
const spacedDir = () => {
  const dir = join(mkdtempSync(join(tmpdir(), "t3 lab ")), "a b");
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** An npm-style .cmd shim (the same lines npm writes) that runs the fake agent with node. */
function shim(dir: string): string {
  const file = join(dir, "fake-agent.cmd");
  writeFileSync(
    file,
    [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      `SET "_prog=${process.execPath}"`,
      `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "${fake}" %*`,
      "",
    ].join("\r\n"),
  );
  return file;
}

const cfg = (over: Partial<AcpAgentConfig> = {}): AcpAgentConfig => ({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: true, ...over });

function agent(c: AcpAgentConfig, opts: Partial<AcpAgentOptions> = {}): AcpAgent {
  return new AcpAgent(c, { clientVersion: "test", ...opts });
}

async function start(a: AcpAgent, signal?: AbortSignal): Promise<AgentSession> {
  const s = await a.start({ conversationId: "c1", cwd: mkdtempSync(join(tmpdir(), "t3-spawn-")), ...(signal ? { signal } : {}) });
  cleanup.push(() => s.close());
  return s;
}

function setup(a: AcpAgent) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const runner = new Runner(store, bus, new ProviderRegistry(), undefined, new PermissionEngine(), { agents: new AgentRegistry().add(a), guards: () => DEFAULT_GUARDS });
  cleanup.push(() => runner.closeSessions());
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3 spawn ")));
  const conv = store.createConversation("C", project.id);
  const send = (text: string) => runner.send({ conversationId: conv.id, agentId: "fake", text });
  const events = (runId: string) => store.events(conv.id).filter((e) => e.runId === runId);
  return { bus, runner, send, events };
}

function nextEvent(bus: EventBus, runId: string, match: (e: BusEvent) => boolean): Promise<BusEvent> {
  return new Promise((resolve) => {
    const off = bus.subscribeAll((e) => {
      if (e.runId === runId && match(e)) {
        off();
        resolve(e);
      }
    });
  });
}
const saidWorking = (e: BusEvent) => e.type === "message.delta" && (e.payload as { text: string }).text === "Working";
const answer = (events: BusEvent[]) => (events.filter((e) => e.type === "message.created").at(-1)?.payload as MessageCreatedPayload | undefined)?.text;

describe("the command line and environment of an agent", () => {
  it("quotes every argument and escapes what cmd.exe reads, twice for a shim's %* line", () => {
    expect(quoteArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteArg("tail\\")).toBe('"tail\\\\"');
    expect(quoteCmd("C:\\Users\\Nguyen Van A\\npm\\codex-acp.cmd", ["a&b"])).toBe('C:\\Users\\Nguyen^ Van^ A\\npm\\codex-acp.cmd ^^^"a^^^&b^^^"');
    expect(() => quoteCmd("x.cmd", ["two\nlines"])).toThrow(/line break/);
  });

  it("drops secrets from the Core's environment, keeps what the harness adds and lets agents.json set its own", () => {
    const env = agentEnv({ T3_CORE_TOKEN: "cli" }, { OPENAI_API_KEY: "mine", MODE: "x" }, { PATH: "/bin", ANTHROPIC_API_KEY: "core", T3_CORE_TOKEN: "core-token", APS_REFRESH_TOKEN: "r" });
    expect(env).toMatchObject({ PATH: "/bin", T3_CORE_TOKEN: "cli", OPENAI_API_KEY: "mine", MODE: "x" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.APS_REFRESH_TOKEN).toBeUndefined();
  });
});

describe("external agents on Windows: .cmd shims", () => {
  it.runIf(win)("starts a .cmd agent in a folder with spaces and passes its arguments unchanged", async () => {
    const dir = spacedDir();
    const out = join(dir, "report.json");
    const { send, events } = setup(agent(cfg({ command: shim(dir), args: TRICKY, env: { FAKE_REPORT: out } })));
    const r = send("hello");
    await r.done;
    const ev = events(r.runId);
    expect(ev.at(-1)!.type).toBe("run.finished");
    expect(answer(ev)).toBe(`argv ${JSON.stringify(TRICKY)}`);
    expect((await report(out)).argv).toEqual(TRICKY);
  }, 30_000);

  it.runIf(win)("finds the shim by its bare name on PATH, also in a folder with spaces", async () => {
    const dir = spacedDir();
    shim(dir);
    const out = join(dir, "report.json");
    const s = await start(agent(cfg({ command: "fake-agent", args: ["x&y"], env: { FAKE_REPORT: out, PATH: `${dir};${process.env.PATH ?? ""}` } })));
    expect(s.alive?.()).toBe(true);
    expect((await report(out)).argv).toEqual(["x&y"]);
  }, 30_000);
});

describe("external agents: start, stop and environment", () => {
  it("never hands the agent the Core's API keys; the harness's own variables still reach it", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-secret";
    const out = join(mkdtempSync(join(tmpdir(), "t3-env-")), "report.json");
    await start(agent(cfg({ env: { FAKE_REPORT: out } }), { env: () => ({ T3_CORE_TOKEN: "cli-token" }) }));
    const r = await report(out);
    expect(r.apiKey).toBeNull();
    expect(r.token).toBe("cli-token");
  }, 20_000);

  it("an agent that never answers initialize fails after the start timeout, and its process is ended", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "t3-hang-")), "report.json");
    const t0 = Date.now();
    await expect(start(agent(cfg({ env: { FAKE_HANG: "1", FAKE_REPORT: out } }), { startTimeoutMs: 300 }))).rejects.toThrow(/Fake ACP did not answer while starting within 300 ms/);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(await gone((await report(out)).pid)).toBe(true);
  }, 20_000);

  it("a stop while the agent is starting ends the start in under a second", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "t3-abort-")), "report.json");
    const ac = new AbortController();
    const started = start(agent(cfg({ env: { FAKE_HANG: "1", FAKE_REPORT: out } })), ac.signal);
    const pid = (await report(out)).pid; // the process runs and waits in initialize
    const t0 = Date.now();
    ac.abort();
    await expect(started).rejects.toThrow(/stopped while it was starting/);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(await gone(pid)).toBe(true);
  }, 20_000);

  it("closing a session ends the processes the agent started too", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "t3-tree-")), "report.json");
    const s = await start(agent(cfg({ env: { FAKE_GRANDCHILD: "1", FAKE_REPORT: out } })));
    const r = await report(out);
    expect(r.grandchild).toBeTypeOf("number");
    expect(alive(r.grandchild!)).toBe(true);
    await s.close();
    expect(await gone(r.pid)).toBe(true);
    expect(await gone(r.grandchild!)).toBe(true);
  }, 20_000);

  it.runIf(win)("closing a .cmd agent ends cmd.exe, node and what node started", async () => {
    const dir = spacedDir();
    const out = join(dir, "report.json");
    const s = await start(agent(cfg({ command: shim(dir), args: [], env: { FAKE_GRANDCHILD: "1", FAKE_REPORT: out } })));
    const r = await report(out);
    await s.close();
    expect(await gone(r.pid)).toBe(true);
    expect(await gone(r.grandchild!)).toBe(true);
  }, 30_000);

  it("a second message on a session that is still answering fails as busy, without taking over the first", async () => {
    const { bus, runner, send, events } = setup(agent(cfg()));
    const first = send("wait");
    await nextEvent(bus, first.runId, saidWorking);
    // The Runner refuses it before it reaches the agent (the chat's queue is for that); the
    // session's own busy answer stays as a second line of defence.
    expect(() => send("hello")).toThrow(/still answering/);
    runner.cancel(first.runId);
    await first.done;
    expect(events(first.runId).at(-1)!.type).toBe("run.cancelled");
    expect(answer(events(first.runId))).toBe("Working");
  }, 20_000);

  it("an agent that ignores the cancel is ended; the next message starts a new one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-deaf-"));
    const out = join(dir, "report.json");
    const { bus, runner, send, events } = setup(agent(cfg({ env: { FAKE_REPORT: out } }), { cancelGraceMs: 300 }));
    const r = send("deaf");
    await nextEvent(bus, r.runId, saidWorking);
    const pid = (await report(out)).pid;
    runner.cancel(r.runId);
    await r.done;
    expect(events(r.runId).at(-1)!.type).toBe("run.cancelled");
    expect(await gone(pid)).toBe(true);
    const again = send("hello");
    await again.done;
    expect(events(again.runId).at(-1)!.type).toBe("run.finished");
    expect((await report(out)).pid).not.toBe(pid);
  }, 30_000);
});
