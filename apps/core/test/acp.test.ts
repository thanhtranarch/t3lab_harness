import { DEFAULT_GUARDS, ScheduleLimitsSchema, type GuardSettings } from "@t3lab/protocol";
import type { AgentStatusPayload, BusEvent, MessageCreatedPayload, PermissionRequestedPayload, RunFailedPayload, ToolCallPayload, ToolResultPayload } from "@t3lab/protocol";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpAgent, PATH_DIR_TTL_MS, askingMode, findProgram, fullAccessMode, pathListingsSettled } from "../src/agents/acp.js";
import { loadAgentsConfig, type AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const cfg = (over: Partial<AcpAgentConfig> = {}): AcpAgentConfig => ({ id: "fake", name: "Fake ACP", command: process.execPath, args: [fake], env: {}, enabled: true, ...over });

let runners: Runner[] = [];
afterEach(async () => {
  await Promise.all(runners.map((r) => r.closeSessions()));
  runners = [];
});

function setup(agentCfg = cfg(), opts: { recordDir?: string; statusEveryMs?: number; answerAfterMs?: number } = {}, guards: Partial<GuardSettings> = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  // Ask (an IT policy cap): writes ask, so the tests see the approvals.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const { answerAfterMs = 5, ...agentOpts } = opts;
  const agents = new AgentRegistry().add(new AcpAgent(agentCfg, { clientVersion: "test", ...agentOpts }));
  const settings = { ...DEFAULT_GUARDS, ...guards };
  const runner = new Runner(store, bus, new ProviderRegistry(), undefined, permissions, { agents, guards: () => settings });
  runners.push(runner);
  const root = mkdtempSync(join(tmpdir(), "t3-acp-"));
  writeFileSync(join(root, "notes.txt"), "line one\nCorridor clear height 2.6 m\nline three\n");
  const project = store.createProject("P", "", root);
  const conv = store.createConversation("C", project.id);
  // Answer approvals like a user would.
  let answer: "allow_once" | "allow_conversation" | "deny" = "allow_once";
  bus.subscribeAll((e) => {
    if (e.type === "permission.requested") setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, answer), answerAfterMs);
  });
  const send = async (text: string, extra: Partial<Parameters<Runner["send"]>[0]> = {}) => {
    const r = runner.send({ conversationId: conv.id, agentId: agentCfg.id, text, ...extra });
    await r.done;
    return r;
  };
  return { store, bus, runner, root, conv, send, permissions, setAnswer: (a: typeof answer) => (answer = a) };
}

/** Resolves on the first bus event of this run that matches: waits on what the test needs, not on a clock. */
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

const ofRun = (events: BusEvent[], runId: string) => events.filter((e) => e.runId === runId);
const last = (events: BusEvent[], type: string) => events.filter((e) => e.type === type).at(-1);

describe("agents.json", () => {
  it("loads Local ACP commands and reports mistakes", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-agents-"));
    const ok = join(dir, "ok.json");
    writeFileSync(ok, JSON.stringify({ agents: [{ id: "codex", name: "Codex", vendor: "OpenAI", command: "codex-acp" }] }));
    expect(loadAgentsConfig(ok).agents).toEqual([{ id: "codex", name: "Codex", vendor: "OpenAI", command: "codex-acp", args: [], env: {}, enabled: true }]);
    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ agents: [{ id: "native", name: "x", command: "y" }] }));
    expect(loadAgentsConfig(bad).error).toMatch(/built-in/);
    writeFileSync(bad, JSON.stringify({ agents: [{ id: "a", name: "A", command: "x" }, { id: "a", name: "B", command: "y" }] }));
    expect(loadAgentsConfig(bad).error).toMatch(/used twice/);
    expect(loadAgentsConfig(join(dir, "missing.json"))).toEqual({ agents: [] });
  });

  it("checks health passively: finds the program, never runs it", () => {
    expect(findProgram(process.execPath)).toBe(process.execPath);
    expect(findProgram("node")).toBeTruthy();
    expect(findProgram("no-such-agent-xyz")).toBeUndefined();
    // Windows: npm's extensionless sh shim sits next to the .cmd; only the .cmd can be started.
    const bin = mkdtempSync(join(tmpdir(), "t3-bin-"));
    writeFileSync(join(bin, "codex-acp"), "#!/bin/sh\n");
    writeFileSync(join(bin, "codex-acp.cmd"), "@echo off\r\n");
    const winEnv = { PATH: bin, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(findProgram("codex-acp", winEnv, "win32")).toBe(join(bin, "codex-acp.cmd"));
    expect(findProgram("codex-acp.cmd", winEnv, "win32")).toBe(join(bin, "codex-acp.cmd"));
    expect(findProgram(join(bin, "codex-acp"), winEnv, "win32")).toBe(join(bin, "codex-acp.cmd"));
    expect(findProgram("codex-acp", { PATH: bin }, "linux")).toBe(join(bin, "codex-acp"));
    expect(new AcpAgent(cfg({ command: "no-such-agent-xyz" }), { clientVersion: "t" }).descriptor).toMatchObject({ status: "unavailable", detail: "no-such-agent-xyz was not found" });
    expect(new AcpAgent(cfg({ enabled: false }), { clientVersion: "t" }).descriptor).toMatchObject({ status: "unavailable", detail: "turned off" });
    expect(new AcpAgent(cfg(), { clientVersion: "t" }).descriptor).toMatchObject({ kind: "acp", status: "ready", caps: { choosesModel: false } });
  });

  it("does not count VS Code's copilot stand-in as the Copilot CLI", async () => {
    const { KNOWN_AGENTS } = await import("../src/agents/known.js");
    const copilot = KNOWN_AGENTS.find((k) => k.config.id === "copilot")!;
    const root = mkdtempSync(join(tmpdir(), "t3-shim-"));
    const shim = join(root, "copilot-shim");
    const real = join(root, "npm");
    for (const dir of [shim, real]) {
      mkdirSync(dir);
      writeFileSync(join(dir, "copilot"), "");
      writeFileSync(join(dir, "copilot.cmd"), "");
    }
    const at = (dir: string) => new AcpAgent({ ...copilot.config, enabled: true, env: { PATH: dir } }, { clientVersion: "t", meta: copilot.meta }).descriptor;
    expect(at(shim).program).toBeUndefined();
    expect(at(shim).detail).toBe("copilot was not found");
    expect(at(real).program).toContain(join(real, "copilot"));
  });

  it("lists each PATH folder once and again in the background, so agents.list stays fast; a check or a start looks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const bin = mkdtempSync(join(tmpdir(), "t3-bin-"));
      // Many empty or missing folders, as on a real Windows PATH.
      const dirs = Array.from({ length: 40 }, (_, i) => (i % 2 ? mkdtempSync(join(tmpdir(), "t3-path-")) : join(tmpdir(), `t3-missing-${i}-${Date.now()}`)));
      const env = { PATH: [...dirs, bin].join(process.platform === "win32" ? ";" : ":"), PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS;.PY" };
      expect(findProgram("late-agent", env, "win32")).toBeUndefined();
      writeFileSync(join(bin, "late-agent.cmd"), "@echo off");
      // The listing is reused: the new program shows after the TTL, or at once when asked fresh.
      expect(findProgram("late-agent", env, "win32")).toBeUndefined();
      expect(findProgram("late-agent", env, "win32", { fresh: true })).toBe(join(bin, "late-agent.cmd"));
      // Windows file names are matched without case.
      if (process.platform === "win32") expect(findProgram("LATE-AGENT", env, "win32")).toBe(join(bin, "LATE-AGENT.cmd"));
      writeFileSync(join(bin, "later-agent.cmd"), "@echo off");
      expect(findProgram("later-agent", env, "win32")).toBeUndefined();
      // After the TTL the old listing still answers once while the folders are read again.
      vi.setSystemTime(Date.now() + PATH_DIR_TTL_MS + 1);
      expect(findProgram("later-agent", env, "win32")).toBeUndefined();
      await pathListingsSettled();
      expect(findProgram("later-agent", env, "win32")).toBe(join(bin, "later-agent.cmd"));
      // A hundred look-ups of missing programs no longer stat every folder for every extension.
      const t0 = performance.now();
      for (let i = 0; i < 100; i++) expect(findProgram(`no-such-${i}`, env, "win32")).toBeUndefined();
      expect(performance.now() - t0).toBeLessThan(250);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("generic ACP client", () => {
  it("Auto switches the agent to its full-access mode, and back when the chat leaves it (Accept edits keeps it)", async () => {
    const { store, conv, send, permissions } = setup(cfg({ env: { FAKE_ACP_MODES: "1" } }));
    const said = async () => {
      const r = await send("mode?");
      return (last(ofRun(store.events(conv.id), r.runId), "message.created")!.payload as MessageCreatedPayload).text;
    };
    expect(await said()).toBe("mode=agent");
    permissions.setPolicy({});
    permissions.setMode("auto", conv.id);
    expect(await said()).toBe("mode=agent-full-access");
    permissions.setMode("accept-edits", conv.id);
    expect(await said()).toBe("mode=agent");
  }, 20_000);

  for (const mode of ["auto", "accept-edits"] as const) {
    it(`${mode}, an isolated run (a parallel child): the agent runs in its asking mode, and its own edits ask the user`, async () => {
      const { store, conv, root, send, permissions, setAnswer } = setup(cfg({ env: { FAKE_ACP_MODES: "1" } }));
      permissions.setPolicy({});
      permissions.setMode(mode, conv.id);
      const run = async (text: string, isolateWrites: boolean) => {
        const { runId } = await send(text, isolateWrites ? { isolateWrites } : {});
        const evs = ofRun(store.events(conv.id), runId);
        return { said: (last(evs, "message.created")!.payload as MessageCreatedPayload).text, asked: evs.filter((e) => e.type === "permission.requested").map((e) => e.payload as PermissionRequestedPayload) };
      };
      const usual = mode === "auto" ? "mode=agent-full-access" : "mode=agent";
      expect((await run("mode?", false)).said).toBe(usual);
      expect((await run("mode?", true)).said).toBe("mode=read-only");

      setAnswer("deny");
      const denied = await run("own edit", true);
      expect(denied.said).toBe("not allowed");
      expect(denied.asked).toHaveLength(1);
      expect(denied.asked[0]!.reason).toMatch(/cannot be staged/);
      expect(existsSync(join(root, "own.md"))).toBe(false);

      setAnswer("allow_once");
      expect((await run("own edit", true)).said).toBe("edited");
      expect(existsSync(join(root, "own.md"))).toBe(true);

      // The next run that is not isolated gets the chat's mode back, without a question.
      expect((await run("mode?", false)).said).toBe(usual);
      expect((await run("own edit", false)).asked).toEqual([]);
    }, 30_000);
  }

  for (const mode of ["auto", "accept-edits"] as const) {
    it(`${mode}, a scheduled run: the agent's own edit is refused, without a question`, async () => {
      const { store, conv, root, send, permissions } = setup(cfg({ env: { FAKE_ACP_MODES: "1" } }));
      permissions.setPolicy({});
      permissions.setMode(mode, conv.id);
      const { runId } = await send("own edit", { scheduled: { scheduleId: "s1", scheduleRunId: "r1", limits: ScheduleLimitsSchema.parse({ maxTokens: 10_000, maxMinutes: 5 }) } });
      const evs = ofRun(store.events(conv.id), runId);
      expect((last(evs, "message.created")!.payload as MessageCreatedPayload).text).toBe("not allowed");
      expect(existsSync(join(root, "own.md"))).toBe(false);
      expect(evs.filter((e) => e.type === "permission.requested")).toEqual([]);
    }, 20_000);
  }

  it("finds the mode that asks before every change, and never a plan mode", () => {
    expect(askingMode([{ id: "read-only" }, { id: "workspace-write" }, { id: "agent" }, { id: "agent-full-access" }])).toBe("read-only");
    expect(askingMode([{ id: "default" }, { id: "acceptEdits" }, { id: "plan" }, { id: "auto" }, { id: "bypassPermissions" }])).toBe("default");
    expect(askingMode([{ id: "plan" }, { id: "code" }])).toBeUndefined();
  });

  it("finds the full-access mode by id or name", () => {
    expect(fullAccessMode([{ id: "default" }, { id: "acceptEdits" }, { id: "plan" }, { id: "bypassPermissions" }])).toBe("bypassPermissions");
    expect(fullAccessMode([{ id: "agent" }, { id: "agent-full-access" }])).toBe("agent-full-access");
    expect(fullAccessMode([{ id: "x", name: "Full Access" }])).toBe("x");
    expect(fullAccessMode([{ id: "ask" }, { id: "code" }])).toBeUndefined();
  });

  it("turns a session into chat events: streaming text, thoughts, plan, tool rows; reads only in the project folder", async () => {
    const { store, conv, send } = setup();
    const r = await send("hello");
    const ev = ofRun(store.events(conv.id), r.runId);
    expect(ev.some((e) => e.type === "message.delta")).toBe(false); // deltas are not stored
    expect(ev.map((e) => e.type)).toEqual(["message.created", "run.started", "plan.updated", "tool.call", "tool.result", "message.created", "run.finished"]);
    const call = ev.find((e) => e.type === "tool.call")!.payload as ToolCallPayload;
    expect(call).toMatchObject({ toolId: "fake__read", server: "fake", name: "Read notes.txt", risk: "read", args: { path: "notes.txt" } });
    expect((ev.find((e) => e.type === "tool.result")!.payload as ToolResultPayload).text).toBe("Corridor clear height 2.6 m");
    const msg = last(ev, "message.created")!.payload as MessageCreatedPayload;
    expect(msg.text).toBe("Hello. Turn 1. Line 2 says: Corridor clear height 2.6 m");
    expect(msg.reasoning).toEqual([{ text: "Read the notes first." }]);
    expect(last(ev, "message.created")!.from).toEqual({ kind: "agent", id: "fake", label: "Fake ACP" });
    expect(ev.find((e) => e.type === "plan.updated")!.payload).toEqual({ entries: [{ text: "Read notes.txt", status: "in_progress", priority: "high" }] });

    // Same conversation, same ACP session.
    const r2 = await send("hello again");
    expect((last(ofRun(store.events(conv.id), r2.runId), "message.created")!.payload as MessageCreatedPayload).text).toContain("Turn 2.");
  }, 20_000);

  it("refuses files outside the project folder", async () => {
    const { store, conv, send } = setup();
    const r = await send("escape");
    expect((last(ofRun(store.events(conv.id), r.runId), "message.created")!.payload as MessageCreatedPayload).text).toMatch(/^refused: .*project folder/);
  }, 20_000);

  it("asks the user for the agent's permission requests and writes, and never picks 'always'", async () => {
    const { store, conv, root, send, setAnswer } = setup();
    const r = await send("write the report");
    const ev = ofRun(store.events(conv.id), r.runId);
    const asked = ev.filter((e) => e.type === "permission.requested").map((e) => e.payload as PermissionRequestedPayload);
    expect(asked.map((a) => [a.toolId, a.name, a.risk])).toEqual([["fake__edit", "Write report.md", "write"], ["fake__fs_write", "write file", "write"]]);
    expect(readFileSync(join(root, "report.md"), "utf8")).toBe("# Report\n14 clashes");
    expect((last(ev, "message.created")!.payload as MessageCreatedPayload).text).toBe("Wrote the report (option yes).");

    setAnswer("deny");
    const r2 = await send("write it again");
    const ev2 = ofRun(store.events(conv.id), r2.runId);
    expect((last(ev2, "message.created")!.payload as MessageCreatedPayload).text).toBe("Not allowed (no).");
    expect(ev2.filter((e) => e.type === "permission.resolved").map((e) => (e.payload as { decision: string }).decision)).toEqual(["deny"]);
  }, 20_000);

  it("remembers 'allow for this chat' in the harness, not in the agent", async () => {
    const { store, conv, send, setAnswer } = setup();
    setAnswer("allow_conversation");
    await send("write");
    const r2 = await send("write once more");
    const ev2 = ofRun(store.events(conv.id), r2.runId);
    expect(ev2.filter((e) => e.type === "permission.requested")).toHaveLength(0);
    expect((last(ev2, "message.created")!.payload as MessageCreatedPayload).text).toBe("Wrote the report (option yes).");
  }, 20_000);

  it("cancels a turn with session/cancel and closes what was open", async () => {
    const { store, bus, conv, runner } = setup();
    const r = runner.send({ conversationId: conv.id, agentId: "fake", text: "wait" });
    // Stop once the agent is in the turn. A fixed sleep raced the agent's start: under load the
    // fake agent can take over a second to answer initialize, and a stop before the prompt is a
    // different path (the next test) that never sends it.
    await nextEvent(bus, r.runId, saidWorking);
    runner.cancel(r.runId);
    await r.done;
    const ev = ofRun(store.events(conv.id), r.runId);
    expect(ev.at(-1)!.type).toBe("run.cancelled");
    expect((last(ev, "message.created")!.payload as MessageCreatedPayload).text).toBe("Working");
  }, 20_000);

  it("a stop while the agent is still starting never sends the prompt", async () => {
    const { store, conv, runner } = setup();
    // Cancel at once: the agent process is still starting, so the abort comes before the prompt.
    const r = runner.send({ conversationId: conv.id, agentId: "fake", text: "wait" });
    runner.cancel(r.runId);
    await r.done;
    const ev = ofRun(store.events(conv.id), r.runId);
    expect(ev.at(-1)!.type).toBe("run.cancelled");
    expect(ev.some((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).text === "Working")).toBe(false);
  }, 20_000);

  it("names usage limits and restarts an agent that died", async () => {
    const { store, conv, send } = setup();
    const q = await send("quota");
    expect(last(ofRun(store.events(conv.id), q.runId), "run.failed")!.payload as RunFailedPayload).toMatchObject({ code: "usage_limit", retryable: true });
    const c = await send("crash");
    expect(last(ofRun(store.events(conv.id), c.runId), "run.failed")!.payload as RunFailedPayload).toMatchObject({ code: "agent_stopped", message: expect.stringMatching(/Fake ACP stopped \(exit 2\)/) });
    const again = await send("hello");
    expect((last(ofRun(store.events(conv.id), again.runId), "message.created")!.payload as MessageCreatedPayload).text).toContain("Turn 1."); // a new process and session
  }, 30_000);

  it("sends images only to agents that accept them", async () => {
    const img = [{ mediaType: "image/png" as const, data: "iVBORw0KGgo=", label: "A-101 region" }];
    const a = setup();
    const r = await a.send("image please", { images: img });
    expect((last(ofRun(a.store.events(a.conv.id), r.runId), "message.created")!.payload as MessageCreatedPayload).text).toBe("I got 1 image(s).");
    const b = setup(cfg({ env: { FAKE_ACP_NO_IMAGE: "1" } }));
    const r2 = await b.send("image please", { images: img });
    expect((last(ofRun(b.store.events(b.conv.id), r2.runId), "message.created")!.payload as MessageCreatedPayload).text).toMatch(/I got 0 image\(s\)\.\n\n\(1 image\(s\) were not sent/);
  }, 20_000);

  it("explains a login that is needed and a protocol version it does not speak", async () => {
    const a = setup(cfg({ env: { FAKE_ACP_AUTH: "1" } }));
    const r = await a.send("hello");
    expect(last(a.store.events(a.conv.id), "run.failed")!.payload as RunFailedPayload).toMatchObject({ message: expect.stringMatching(/needs you to sign in.*never starts a login/) });
    const b = setup(cfg({ env: { FAKE_ACP_VERSION: "99" } }));
    await b.send("hello");
    expect((last(b.store.events(b.conv.id), "run.failed")!.payload as RunFailedPayload).message).toMatch(/speaks ACP version 99/);
    expect(r.runId).toBeTruthy();
  }, 20_000);

  it("needs a project folder", async () => {
    const store = new Store(openDatabase(":memory:"));
    const runner = new Runner(store, new EventBus(store), new ProviderRegistry(), undefined, new PermissionEngine(), { agents: new AgentRegistry().add(new AcpAgent(cfg(), { clientVersion: "t" })) });
    const conv = store.createConversation();
    await runner.send({ conversationId: conv.id, agentId: "fake", text: "hello" }).done;
    expect((last(store.events(conv.id), "run.failed")!.payload as RunFailedPayload).message).toMatch(/project folder/);
  });

  it("records the raw messages for replay fixtures when asked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-rec-"));
    const { send } = setup(cfg(), { recordDir: dir });
    await send("hello");
    const [file] = readdirSync(dir);
    const lines = readFileSync(join(dir, file!), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { dir: string; line: string });
    expect(lines[0]).toMatchObject({ dir: "out", line: expect.stringContaining('"method":"initialize"') });
    expect(lines.some((l) => l.dir === "in" && l.line.includes("agent_message_chunk"))).toBe(true);
    for (const l of lines) expect(() => JSON.parse(l.line), l.line.slice(0, 80)).not.toThrow(); // whole messages, never chunks
    expect(existsSync(dir)).toBe(true);
  }, 20_000);
});

describe("external agents in the app (step 6)", () => {
  it("keeps known agents off until the user turns them on and accepts the notice", async () => {
    const { KNOWN_AGENTS } = await import("../src/agents/known.js");
    const { AgentStateStore } = await import("../src/agents/state.js");
    const file = join(mkdtempSync(join(tmpdir(), "t3-st-")), "agents-state.json");
    const state = new AgentStateStore(file);
    const codex = KNOWN_AGENTS.find((k) => k.config.id === "codex")!;
    // Point the known entry at a program that exists, to see the switch alone.
    const agent = new AcpAgent({ ...codex.config, command: process.execPath }, { clientVersion: "t", state, meta: codex.meta });
    expect(agent.descriptor).toMatchObject({ source: "known", enabled: false, status: "unavailable", detail: "turned off", noticeAccepted: false });
    expect(agent.descriptor.notice).toMatch(/your own OpenAI .* plan: your plan's limits and terms apply/);
    expect(() => agent.setEnabled(true)).toThrow(/accept .*notice/);
    expect(agent.setEnabled(true, true)).toMatchObject({ enabled: true, noticeAccepted: true, status: "ready" });
    expect(new AgentStateStore(file).enabled("codex", false)).toBe(true); // saved
    expect(agent.setEnabled(false)).toMatchObject({ enabled: false, status: "unavailable" });
    expect(agent.setEnabled(true)).toMatchObject({ status: "ready" }); // the notice is asked once
    expect(KNOWN_AGENTS.every((k) => k.config.enabled === false)).toBe(true);
    // A Google entry (Gemini CLI, v1) keeps rule 9: the strongest warning, off, never delegated to.
    const gem = KNOWN_AGENTS.find((k) => k.config.id === "gemini-cli")!;
    const g = new AcpAgent({ ...gem.config, command: process.execPath }, { clientVersion: "t", state, meta: gem.meta });
    expect(g.descriptor).toMatchObject({ googleLogin: true, enabled: false });
    expect(g.descriptor.warning).toMatch(/account suspension/);
    expect(gem.config.args).toEqual(["--acp"]);
  });

  it("warns about Google sign-ins and keeps them off", async () => {
    const { AgentStateStore } = await import("../src/agents/state.js");
    const state = new AgentStateStore();
    const g = new AcpAgent(cfg({ id: "gemini", name: "Gemini CLI", command: process.execPath }), { clientVersion: "t", state, meta: { source: "config" } });
    expect(g.descriptor).toMatchObject({ enabled: false, status: "unavailable" });
    expect(g.descriptor.warning).toMatch(/account suspension.*never gives it work from other agents/);
    const mine = new AcpAgent(cfg(), { clientVersion: "t", state, meta: { source: "config" } });
    expect(mine.descriptor).toMatchObject({ enabled: true, status: "unavailable", detail: "waiting for you to read its notice" });
    expect(mine.descriptor.warning).toBeUndefined();
  });

  it("checks health with --version only", async () => {
    const r = await new AcpAgent(cfg(), { clientVersion: "t" }).check();
    expect(r).toEqual({ program: process.execPath, version: process.version });
    expect(await new AcpAgent(cfg({ command: "no-such-agent-xyz" }), { clientVersion: "t" }).check()).toEqual({ error: "no-such-agent-xyz was not found" });
  });

  it("starts the agent with the CLI token, the mcp.json servers and the t3lab note", async () => {
    const store = new Store(openDatabase(":memory:"));
    const agent = new AcpAgent(cfg(), {
      clientVersion: "t",
      env: () => ({ T3_CORE_PORT: "4321", T3_CORE_TOKEN: "cli-token" }),
      mcpServers: () => [{ name: "pdf", command: "uvx", args: ["pdf-mcp"], env: [] }],
      guide: () => "Use the t3lab command.",
    });
    const runner = new Runner(store, new EventBus(store), new ProviderRegistry(), undefined, new PermissionEngine(), { agents: new AgentRegistry().add(agent) });
    runners.push(runner);
    const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-env-")));
    const conv = store.createConversation("C", project.id);
    await runner.send({ conversationId: conv.id, agentId: "fake", text: "what do you have" }).done;
    const first = JSON.parse((last(store.events(conv.id), "message.created")!.payload as MessageCreatedPayload).text);
    expect(first).toEqual({ port: "4321", token: "set", mcp: ["pdf"], guide: true });
    await runner.send({ conversationId: conv.id, agentId: "fake", text: "what do you have now" }).done;
    expect(JSON.parse((last(store.events(conv.id), "message.created")!.payload as MessageCreatedPayload).text).guide).toBe(false); // once per session
  }, 20_000);

  it("the kill switch stops a running turn and ends the session", async () => {
    const { store, bus, conv, runner } = setup();
    const r = runner.send({ conversationId: conv.id, agentId: "fake", text: "wait" });
    await nextEvent(bus, r.runId, saidWorking); // the turn is running, not still starting
    await runner.closeSessions("fake");
    await r.done;
    expect(ofRun(store.events(conv.id), r.runId).at(-1)!.type).toBe("run.cancelled");
  }, 20_000);
});

describe("run guards for external agents (5.6)", () => {
  const failure = (events: BusEvent[], runId: string) => {
    const e = ofRun(events, runId).at(-1)!;
    expect(e.type).toBe("run.failed");
    return e.payload as RunFailedPayload;
  };

  it("idle before anything arrives: cancels the turn with session/cancel; the session keeps working", async () => {
    // The limits of a model stream (idleFirstMs, idleNextMs) are not an external agent's.
    const { store, conv, send } = setup(cfg(), {}, { agentIdleMs: 300, idleFirstMs: 20, idleNextMs: 20 });
    const r = await send("silent");
    expect(failure(store.events(conv.id), r.runId)).toMatchObject({ code: "stream_idle", retryable: true, message: expect.stringMatching(/Fake ACP sent nothing for 300 ms/) });
    // The agent answered the cancel, so the same session takes the next prompt.
    const again = await send("hello");
    expect(ofRun(store.events(conv.id), again.runId).at(-1)!.type).toBe("run.finished");
  }, 20_000);

  it("an agent that goes quiet with no action open is stopped, and the chat hears it is still working first", async () => {
    const { store, bus, conv, send } = setup(cfg(), { statusEveryMs: 100 }, { agentIdleMs: 500 });
    const status: AgentStatusPayload[] = [];
    bus.subscribeAll((e) => e.type === "agent.status" && (e.payload as AgentStatusPayload).state === "working" && status.push(e.payload as AgentStatusPayload));
    const r = await send("wait");
    expect(failure(store.events(conv.id), r.runId).code).toBe("stream_idle");
    expect((last(ofRun(store.events(conv.id), r.runId), "message.created")!.payload as MessageCreatedPayload).text).toBe("Working");
    // Quiet, no action: "working" with the time since the last update and no tool.
    expect(status.length).toBeGreaterThan(0);
    expect(status.every((s) => s.state === "working" && !s.tool && s.elapsedMs! >= 100)).toBe(true);
    expect(store.events(conv.id).some((e) => e.type === "agent.status")).toBe(false); // ephemeral
  }, 20_000);

  it("an action that runs longer than the idle limit does not stop the run, and reports that it still runs", async () => {
    const { store, bus, conv, send } = setup(cfg(), { statusEveryMs: 100 }, { agentIdleMs: 200, toolTimeoutMs: 100, revitToolTimeoutMs: 100 });
    const status: AgentStatusPayload[] = [];
    bus.subscribeAll((e) => e.type === "agent.status" && (e.payload as AgentStatusPayload).state === "working" && status.push(e.payload as AgentStatusPayload));
    const r = await send("longtool 900");
    const events = ofRun(store.events(conv.id), r.runId);
    expect(events.at(-1)!.type).toBe("run.finished");
    expect(last(events, "tool.result")!.payload).toMatchObject({ text: "Successfully installed ezdxf", isError: false });
    expect((last(events, "tool.result")!.payload as ToolResultPayload).durationMs).toBeGreaterThanOrEqual(850);
    const callId = (last(events, "tool.call")!.payload as ToolCallPayload).callId;
    expect(status.length).toBeGreaterThanOrEqual(3);
    expect(status[0]).toMatchObject({ agentId: "fake", state: "working", tool: { callId, name: "pip install ezdxf" } });
    expect(status.at(-1)!.elapsedMs!).toBeGreaterThan(status[0]!.elapsedMs!);
  }, 20_000);

  it("the idle clock starts when the last open action ends", async () => {
    const { store, conv, send } = setup(cfg(), {}, { agentIdleMs: 400 });
    const r = await send("longtool 600 quiet");
    const events = ofRun(store.events(conv.id), r.runId);
    expect(failure(store.events(conv.id), r.runId)).toMatchObject({ code: "stream_idle", message: expect.stringMatching(/sent nothing for 400 ms, with no action running/) });
    const done = last(events, "tool.result")!; // the action ended by itself, not with the turn
    expect(Date.parse(events.at(-1)!.ts) - Date.parse(done.ts)).toBeGreaterThanOrEqual(350);
  }, 20_000);

  it("an action open longer than the action limit fails with tool_timeout (idle waits while it runs) and its row is closed", async () => {
    const { store, conv, send } = setup(cfg(), {}, { agentIdleMs: 100, agentToolTimeoutMs: 500, toolTimeoutMs: 50 });
    const r = await send("slowtool");
    const events = ofRun(store.events(conv.id), r.runId);
    expect(failure(store.events(conv.id), r.runId)).toMatchObject({ code: "tool_timeout", message: expect.stringMatching(/"Run the full model check" ran longer than 500 ms/) });
    expect(last(events, "tool.error")).toBeTruthy();
  }, 20_000);

  it("waiting for the user's approval pauses the idle clock and the action's limit", async () => {
    // Two approvals (the agent's request, then the write), each answered after 1 s: longer than both limits.
    const { store, conv, send, root } = setup(cfg(), { answerAfterMs: 1000 }, { agentIdleMs: 500, agentToolTimeoutMs: 600 });
    const r = await send("write");
    const events = ofRun(store.events(conv.id), r.runId);
    expect(events.at(-1)).toMatchObject({ type: "run.finished" });
    expect(events.filter((e) => e.type === "permission.resolved")).toHaveLength(2);
    expect(readFileSync(join(root, "report.md"), "utf8")).toContain("14 clashes");
  }, 20_000);

  it("the wall clock stops a long turn with run_timeout", async () => {
    const { store, conv, send } = setup(cfg(), {}, { agentIdleMs: 0, runTimeoutMs: 400 });
    const r = await send("wait");
    expect(failure(store.events(conv.id), r.runId).code).toBe("run_timeout");
  }, 20_000);

  it("can turn the idle guard off for one agent", async () => {
    const { store, conv, runner } = setup(cfg(), {}, { agentIdleMs: 100, disabledAccounts: ["fake"] });
    const r = runner.send({ conversationId: conv.id, agentId: "fake", text: "silent" });
    await new Promise((res) => setTimeout(res, 1500));
    runner.cancel(r.runId);
    await r.done;
    expect(ofRun(store.events(conv.id), r.runId).at(-1)!.type).toBe("run.cancelled");
  }, 20_000);
});
