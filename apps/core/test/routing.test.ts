import type { EvalCaseResult, RouteTarget } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { EVAL_CASES } from "../src/improve/cases.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { RouterService } from "../src/routing/service.js";
import { ToolHost } from "../src/tools/host.js";

function registry() {
  const providers = new ProviderRegistry();
  providers.add({ id: "local", kind: "mock", label: "Local", credential: "none", where: "this-pc" }, new MockAdapter());
  providers.add({ id: "cloud", kind: "mock", label: "Cloud", credential: "none", where: "cloud" }, new MockAdapter());
  return providers;
}

/** The local model passes everything but naming; the cloud model passes everything. */
const fakeRun = async (c: (typeof EVAL_CASES)[number], profile: { accountId: string }): Promise<EvalCaseResult> => {
  const ok = profile.accountId === "cloud" || !c.tags.includes("naming");
  return { caseId: c.id, score: ok ? 1 : 0, checks: [], durationMs: 10, tokensIn: 100, tokensOut: 50, toolCalls: 1, steps: 1, answer: "" };
};

const local: RouteTarget = { kind: "native", accountId: "local", model: "m-local" };
const cloud: RouteTarget = { kind: "native", accountId: "cloud", model: "m-cloud" };

describe("RouterService (P1)", () => {
  it("measures targets per tag and proposes the local model where it is as good", async () => {
    const r = new RouterService({ providers: registry(), runCase: fakeRun as never });
    const ev = r.evaluate([local, cloud]);
    await r.idle();
    const done = r.eval(ev.id);
    expect(done.status).toBe("done");
    expect(done.done).toBe(done.total);
    expect(done.targets[0]).toMatchObject({ local: true });
    expect(done.proposal?.routes.sheets).toMatchObject({ accountId: "local" });
    expect(done.proposal?.routes.naming).toMatchObject({ accountId: "cloud" });
    expect(done.proposal?.fallback).toMatchObject({ accountId: "cloud" });
    // Nothing changes until the user applies the proposal.
    expect(r.get().table.routes).toEqual({});
    r.apply(done.proposal!);
    expect(r.route("Which numbers break the naming rule?")?.target).toMatchObject({ accountId: "cloud" });
    expect(r.route("What is the title of sheet A-102?")?.target).toMatchObject({ accountId: "local" });
  });

  it("refuses unknown targets", () => {
    const r = new RouterService({ providers: registry() });
    expect(() => r.evaluate([{ kind: "native", accountId: "nope", model: "x" }])).toThrow(/Unknown provider/);
    expect(() => r.evaluate([{ kind: "agent", agentId: "ghost" }])).toThrow(/Unknown agent/);
    expect(() => r.apply({ routes: { sheets: { kind: "agent", agentId: "auto" } } })).toThrow();
  });
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

describe("chat.send with agentId auto", () => {
  it("routes by the table and says where it went; without a table the chat's model answers", async () => {
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers: registry(), tools: new ToolHost() });
    core.router.apply({ routes: { naming: cloud }, fallback: local });
    const conv = core.store.createConversation("t");
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = (method: string, params: unknown) => new Promise<{ result?: { route?: { tag: string; target: RouteTarget; source: string } }; error?: { message: string } }>((resolve) => {
      const my = ++id;
      const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === my) { ws.off("message", on); resolve(m); } };
      ws.on("message", on);
      ws.send(JSON.stringify({ id: my, method, params }));
    });
    const a = await call("chat.send", { conversationId: conv.id, agentId: "auto", text: "check the naming rule of these sheets" });
    expect(a.result?.route).toMatchObject({ tag: "naming", source: "table", target: { accountId: "cloud" } });
    await new Promise((r) => setTimeout(r, 100));
    const b = await call("chat.send", { conversationId: conv.id, agentId: "auto", text: "hello" });
    expect(b.result?.route).toMatchObject({ tag: "other", source: "fallback", target: { accountId: "local" } });
    await new Promise((r) => setTimeout(r, 100));
    const started = core.store.events(conv.id, 0, ["run.started"]).map((e) => (e.payload as { accountId?: string; model?: string }));
    expect(started.map((p) => [p.accountId, p.model])).toEqual([["cloud", "m-cloud"], ["local", "m-local"]]);
    // The router switched off (Settings → Features): the table stays and is not asked; on again, it routes.
    await call("features.set", { id: "router", on: false });
    const c = await call("chat.send", { conversationId: conv.id, agentId: "auto", accountId: "local", model: "m-own", text: "check the naming rule of these sheets" });
    expect(c.error).toBeUndefined();
    expect(c.result?.route).toBeUndefined();
    expect(core.router.get().table.routes.naming).toMatchObject({ accountId: "cloud" });
    await new Promise((r) => setTimeout(r, 100));
    await call("features.set", { id: "router", on: true });
    const d = await call("chat.send", { conversationId: conv.id, agentId: "auto", text: "check the naming rule of these sheets" });
    expect(d.result?.route).toMatchObject({ tag: "naming", source: "table" });
    await new Promise((r) => setTimeout(r, 100));
    ws.close();
  });
});
