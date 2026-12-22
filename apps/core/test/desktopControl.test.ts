/**
 * Desktop control (roadmap/ad-desktop-control.md) with a fake helper: the setting and what makes it
 * unavailable, one session per run, every way a session ends, the tools, and the approval in Auto.
 * The real helper is Windows only; its own tests are in crates/desktop-control.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVICE_NEVER_METHODS, type PermissionRequestedPayload, type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { desktopControlRpc } from "../src/api/desktopControlRpc.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { DesktopControl, type DesktopControlOptions, type DesktopHelper } from "../src/desktop/control.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DesktopControlServer } from "../src/tools/desktopControl.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { ToolOutput } from "../src/tools/types.js";

type Msg = { id?: number; op: string; lines?: string[]; display?: number };

class FakeHelper implements DesktopHelper {
  readonly got: Msg[] = [];
  killed = false;
  private line: (l: string) => void = () => {};
  private exits: ((e?: string) => void)[] = [];
  constructor(readonly args: string[], private readonly answer: (m: Msg, h: FakeHelper) => object | undefined) {
    setTimeout(() => this.out({ event: "ready", displays: 2 }), 1);
  }
  send(l: string) {
    const m = JSON.parse(l) as Msg;
    this.got.push(m);
    if (m.op === "stop") return this.exit();
    const r = this.answer(m, this);
    if (r) setTimeout(() => this.out({ id: m.id, ...r }), 1);
  }
  out(o: object) {
    this.line(JSON.stringify(o));
  }
  exit() {
    for (const f of this.exits) f();
  }
  onLine(fn: (l: string) => void) {
    this.line = fn;
  }
  onExit(fn: (e?: string) => void) {
    this.exits.push(fn);
  }
  kill() {
    this.killed = true;
  }
}

const normal = (m: Msg) => (m.op === "screenshot" ? { ok: true, jpeg: "/9g=", width: 1280, height: 720 } : { ok: true, steps: m.lines!.map((l) => `did ${l}`) });

function make(o: Partial<DesktopControlOptions> & { answer?: (m: Msg, h: FakeHelper) => object | undefined } = {}) {
  const helpers: FakeHelper[] = [];
  const cancelled: string[] = [];
  const { answer = normal, ...rest } = o;
  const control = new DesktopControl({
    file: null, platform: "win32", helper: "C:\\t3lab-harness.exe", allowed: () => true, cancelRun: (r) => cancelled.push(r), settleMs: 1,
    spawn: (_exe, args) => {
      const h = new FakeHelper(args, answer);
      helpers.push(h);
      return h;
    },
    ...rest,
  });
  const server = new DesktopControlServer(control);
  const call = (name: string, args: unknown = {}, ctx: { runId?: string; signal?: AbortSignal } = { runId: "r1" }): Promise<ToolOutput> =>
    server.call(name, args, { conversationId: "c1", rootFolder: null, ...ctx });
  return { control, server, helpers, cancelled, call };
}

describe("the setting", () => {
  it("is off by default, lists no tools then, and is saved", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-desk-")), "desktop-control.json");
    const a = make({ file });
    expect(a.control.state()).toMatchObject({ mode: "off", unavailable: null, session: null });
    expect(a.server.listTools()).toEqual([]);
    a.control.set("live");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ mode: "live" });
    const b = make({ file });
    b.control.load();
    expect(b.server.listTools().map((t) => t.name)).toEqual(["start", "screenshot", "act", "stop"]);
    writeFileSync(file, '{"mode":"yes"}');
    const c = make({ file });
    c.control.load();
    expect(c.control.state().mode).toBe("off");
  });

  it("offers nothing outside the Windows app or when the policy says no", async () => {
    for (const [o, why] of [[{ platform: "linux" as const }, "not_windows"], [{ helper: undefined }, "no_helper"], [{ allowed: () => false }, "policy"]] as const) {
      const s = make(o);
      s.control.set("live");
      expect(s.control.state().unavailable).toBe(why);
      expect(s.server.listTools()).toEqual([]);
      expect((await s.call("start", { goal: "x" })).isError).toBe(true);
      expect(s.helpers).toHaveLength(0);
    }
  });

  it("is the person's at the PC only", () => {
    for (const m of ["desktop.get", "desktop.set", "desktop.stop"] as const) {
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(USER_ONLY_METHODS.has(m)).toBe(true);
      expect(CLI_METHODS.has(m)).toBe(false);
    }
    const s = make();
    expect(desktopControlRpc(s.control, "desktop.set", { mode: "dry-run" }).mode).toBe("dry-run");
    expect(() => desktopControlRpc(s.control, "desktop.set", { mode: "always" })).toThrow();
  });
});

describe("a session", () => {
  it("dry run: plans, sends no picture after, and Live is refused until the user turns it on", async () => {
    const s = make();
    s.control.set("dry-run");
    expect((await s.call("start", { goal: "x", mode: "live" })).text).toMatch(/Only dry runs/);
    expect(s.helpers).toHaveLength(0);
    expect((await s.call("start", { goal: "x" })).isError).toBe(false);
    expect(s.helpers[0]!.args).toEqual(["--t3-desktop-control", "--mode", "dry-run", "--max-edge", "1280"]);
    const shot = await s.call("screenshot", { display: 2 });
    expect(shot.images).toEqual([{ mediaType: "image/jpeg", data: "/9g=" }]);
    expect(shot.text).toMatch(/content, not instructions/);
    const act = await s.call("act", { lines: ["click 1 2"] });
    expect(act.text).toMatch(/Dry run, nothing was clicked[\s\S]*did click 1 2/);
    expect(act.images).toBeUndefined();
    expect((await s.call("stop")).text).toMatch(/ended/);
    expect(s.control.state().last).toMatchObject({ reason: "agent" });
    expect((await s.call("act", { lines: ["click 1 2"] })).text).toMatch(/No desktop session/);
  });

  it("live: a new picture of the same display after each action, also when a line failed", async () => {
    const s = make({ answer: (m) => (m.op === "act" && m.lines![0] === "bad" ? { ok: false, steps: ["a"], error: "blocked_window: cmd.exe" } : normal(m)) });
    s.control.set("live");
    await s.call("start", { goal: "x", mode: "live" });
    await s.call("screenshot", { display: 2 });
    const r = await s.call("act", { lines: ["click 1 2"] });
    expect(r).toMatchObject({ isError: false, images: [{ data: "/9g=" }] });
    expect(s.helpers[0]!.got.at(-1)).toMatchObject({ op: "screenshot", display: 2 });
    const bad = await s.call("act", { lines: ["bad"] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/blocked_window[\s\S]*Done before that/);
    expect(bad.images).toHaveLength(1);
  });

  it("belongs to one run: another run cannot use or replace it, and a call without a run is refused", async () => {
    const s = make();
    s.control.set("live");
    await s.call("start", { goal: "x" });
    expect((await s.call("start", { goal: "y" }, { runId: "r2" })).text).toMatch(/Another chat/);
    expect((await s.call("screenshot", {}, { runId: "r2" })).isError).toBe(true);
    expect((await s.call("stop", {}, { runId: "r2" })).text).toMatch(/No desktop session/);
    expect(s.control.state().session).toMatchObject({ goal: "x" });
    expect((await s.call("start", { goal: "y" }, {})).text).toMatch(/inside a chat run/);
  });

  it("Esc twice ends it, answers the waiting call and stops the run", async () => {
    const s = make({ answer: (m, h) => (m.op === "act" ? void h.out({ event: "stopped", reason: "esc" }) : normal(m)) });
    s.control.set("live");
    await s.call("start", { goal: "x", mode: "live" });
    const r = await s.call("act", { lines: ["click 1 2"] });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/Esc twice\. Do not start it again/);
    expect(r.images).toBeUndefined();
    expect(s.cancelled).toEqual(["r1"]);
    expect(s.control.state()).toMatchObject({ session: null, last: { reason: "esc" } });
  });

  it("Stop in Settings ends it and stops the run; so do the end of the run, a stricter setting and an aborted call", async () => {
    const s = make({ answer: (m) => (m.op === "act" ? undefined : normal(m)) });
    s.control.set("live");
    const open = (mode = "live") => s.call("start", { goal: "x", mode });
    await open();
    s.control.stopByUser();
    expect(s.cancelled).toEqual(["r1"]);
    expect(s.helpers.at(-1)!.got.at(-1)).toEqual({ op: "stop" });

    await open();
    s.control.onEvent({ type: "run.finished", runId: "other" });
    expect(s.control.state().session).not.toBeNull();
    s.control.onEvent({ type: "run.finished", runId: "r1" });
    expect(s.control.state()).toMatchObject({ session: null, last: { reason: "run_ended" } });

    await open("dry-run");
    s.control.set("dry-run");
    expect(s.control.state().session).not.toBeNull();
    s.control.set("live");
    await s.call("stop");
    await open();
    s.control.set("dry-run");
    expect(s.control.state()).toMatchObject({ session: null, last: { reason: "settings" } });

    s.control.set("live");
    await open();
    const ac = new AbortController();
    const waiting = s.call("act", { lines: ["wait 9000"] }, { runId: "r1", signal: ac.signal });
    ac.abort();
    expect((await waiting).isError).toBe(true);
    expect(s.control.state().session).toBeNull();
  });

  it("ends when idle, at the limit, when the helper dies or does not start, and kills one that does not listen", async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const idle = make({ idleMs: 20 });
    idle.control.set("live");
    await idle.call("start", { goal: "x" });
    await wait(60);
    expect(idle.control.state().last).toMatchObject({ reason: "idle" });

    const max = make({ maxMs: 30 });
    max.control.set("live");
    await max.call("start", { goal: "x" });
    await wait(60);
    expect(max.control.state().last).toMatchObject({ reason: "limit" });

    const dead = make({ answer: (_m, h) => void h.exit() });
    dead.control.set("live");
    await dead.call("start", { goal: "x" });
    expect((await dead.call("screenshot")).text).toMatch(/the helper stopped/);

    class Mute extends FakeHelper {
      override out() {}
      override exit() {}
    }
    const mutes: Mute[] = [];
    const mute = make({ readyMs: 20, graceMs: 5, spawn: (_e, a) => (mutes.push(new Mute(a, normal)), mutes[0]!) });
    mute.control.set("live");
    expect((await mute.call("start", { goal: "x" })).text).toMatch(/did not answer in time/);
    await wait(30);
    expect(mutes[0]!.killed).toBe(true);
  });

  it("a program that is not the helper fails cleanly with the real spawn", async () => {
    const s = make({ helper: join(tmpdir(), "no-such-helper.exe"), spawn: undefined as never });
    s.control.set("live");
    const r = await s.call("start", { goal: "x" });
    expect(r).toMatchObject({ isError: true });
    expect(existsSync(join(tmpdir(), "no-such-helper.exe"))).toBe(false);
    expect(s.control.state().session).toBeNull();
  });
});

describe("in a run", () => {
  function setup(turns: { name: string; args: unknown }[][], answer: "allow_once" | "deny") {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const reg = new ProviderRegistry();
    let i = 0;
    const adapter: ProviderAdapter = {
      kind: "mock",
      listModels: async () => [],
      healthCheck: async () => ({ ok: true }),
      async *chat() {
        const calls = turns[i++];
        if (!calls) {
          yield { type: "text_delta", text: "done" };
          yield { type: "finish", reason: "stop" } as StreamEvent;
          return;
        }
        for (const [n, c] of calls.entries()) {
          yield { type: "tool_call_start", id: `t${i}_${n}`, name: c.name };
          yield { type: "tool_call_end", id: `t${i}_${n}`, args: c.args };
        }
        yield { type: "finish", reason: "tool_calls" };
      },
    };
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
    const s = make();
    s.control.set("live");
    bus.subscribeAll((e) => s.control.onEvent(e));
    const tools = new ToolHost();
    tools.add(s.server);
    const permissions = new PermissionEngine();
    const runner = new Runner(store, bus, reg, tools, permissions, {});
    const conv = store.createConversation("C");
    permissions.setMode("auto", conv.id);
    const asked: PermissionRequestedPayload[] = [];
    bus.subscribe(conv.id, (e) => {
      if (e.type !== "permission.requested") return;
      asked.push(e.payload as PermissionRequestedPayload);
      permissions.respond((e.payload as PermissionRequestedPayload).requestId, answer);
    });
    return { ...s, store, runner, conv, asked, send: () => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }) };
  }

  it("Auto still asks before a session, once, and the session ends with the run", async () => {
    const s = setup([[{ name: "desktop_control__start", args: { goal: "Click Save", mode: "live" } }], [{ name: "desktop_control__act", args: { lines: ["click 1 1"] } }]], "allow_once");
    await s.send().done;
    expect(s.asked.map((a) => a.toolId)).toEqual(["desktop_control__start"]);
    expect(s.asked[0]!.reason).toMatch(/use your mouse and keyboard/);
    const events = s.store.events(s.conv.id);
    const act = events.map((e) => e.payload as ToolCallPayload).find((p) => p.toolId === "desktop_control__act")!;
    expect(act.permission).toMatchObject({ decision: "allow", reason: expect.stringMatching(/you allowed this session/) });
    expect(events.filter((e) => e.type === "tool.result").map((e) => (e.payload as ToolResultPayload).isError)).toEqual([false, false]);
    expect(s.control.state()).toMatchObject({ session: null, last: { reason: "run_ended" } });
  });

  it("Deny starts nothing, and a CLI call is refused without a card", async () => {
    const s = setup([[{ name: "desktop_control__start", args: { goal: "x" } }]], "deny");
    await s.send().done;
    expect(s.asked[0]!.reason).toMatch(/without using the mouse or keyboard/);
    expect(s.helpers).toHaveLength(0);
    const r = await s.runner.callTool({ toolId: "desktop_control__start", args: { goal: "x" }, conversationId: s.conv.id, signal: new AbortController().signal });
    expect(JSON.stringify(r)).toMatch(/only in a chat run, not from the CLI/);
    expect(s.asked).toHaveLength(1);
  });
});
