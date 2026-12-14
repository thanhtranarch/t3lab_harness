/**
 * Local → cloud fallback in an Auto-approve chat (plan E.1, the owner's decision): the mode grants it
 * for that chat with no card, and the trace says so (consent.resolved byMode). A chat in Ask still asks.
 */
import type { BusEvent, ConsentRequestedPayload, ConsentResolvedPayload, ModelFallbackPayload, ProviderAdapter, ServerMessage, StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const unreachable: ProviderAdapter = {
  kind: "openai-compatible",
  listModels: async () => [],
  healthCheck: async () => ({ ok: false }),
  async *chat(): AsyncIterable<StreamEvent> {
    yield { type: "start" };
    yield { type: "error", code: "network", message: "connect ECONNREFUSED 127.0.0.1:11434", retryable: true };
  },
};

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=ui-token`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  return { ws, call, open: new Promise<void>((r) => ws.once("open", () => r())) };
}

async function until<T>(f: () => T | undefined, ms = 15_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const of = <P>(c: Core, runId: string, type: string) => c.store.runEvents(runId).filter((e) => e.type === type) as BusEvent<P>[];

describe("cloud fallback consent in Auto", () => {
  it("is granted by the mode for that chat, recorded; a chat in Accept edits still gets the card", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "local", kind: "openai-compatible", label: "Ollama (this PC)", credential: "local", baseUrl: "http://127.0.0.1:11434/v1", where: "this-pc" }, unreachable);
    providers.add({ id: "cloud", kind: "openai-compatible", label: "Cloud gateway", credential: "env", baseUrl: "https://api.example.com/v1", where: "cloud" }, new MockAdapter());
    const c = (core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() }));
    const ui = connect(c.port);
    await ui.open;
    const project = (await ui.call("project.create", { name: "Auto" })) as { id: string };
    const auto = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const ask = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "cloud", model: "cloud-model" }], queueWaitMs: null } });
    // The default for chats is Accept edits; this chat is in Auto.
    await ui.call("permissions.setMode", { mode: "accept-edits" });
    await ui.call("permissions.setMode", { mode: "auto", conversationId: auto.id });
    const send = async (conversationId: string) => ((await ui.call("chat.send", { conversationId, text: "hello", accountId: "local", model: "primary-model" })) as { runId: string }).runId;

    const r1 = await send(auto.id);
    expect((await until(() => ended(c, r1))).type).toBe("run.finished");
    expect(of<ConsentRequestedPayload>(c, r1, "consent.requested")).toHaveLength(1);
    expect(of<ConsentResolvedPayload>(c, r1, "consent.resolved")[0]!.payload).toMatchObject({ decision: "allow_chat", byMode: "auto" });
    expect(of<ModelFallbackPayload>(c, r1, "model.fallback")[0]!.payload.consent).toBe("chat");
    expect((await ui.call("consent.pending")) as unknown[]).toHaveLength(0);
    // Nothing stored for the project.
    expect((await ui.call("fallback.get")) as { projectConsents: Record<string, string[]> }).not.toMatchObject({ projectConsents: { [project.id]: ["cloud"] } });

    // The other chat of the project is in Accept edits: the card is shown and waits.
    const r2 = await send(ask.id);
    const card = await until(() => of<ConsentRequestedPayload>(c, r2, "consent.requested")[0]);
    expect(((await ui.call("consent.pending")) as unknown[]).length).toBe(1);
    await ui.call("consent.respond", { consentId: card.payload.consentId, decision: "deny" });
    expect((await until(() => ended(c, r2))).type).toBe("run.failed");
    ui.ws.close();
  });
});
