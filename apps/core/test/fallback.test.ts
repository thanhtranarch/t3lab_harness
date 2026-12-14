/**
 * Fallback server (docs/architecture.md 4.5): a request moves to the next account only before it
 * starts (unreachable, retryable error, queue wait too long); local → cloud asks the user once per
 * chat or "always for this project"; local → local and cloud → cloud do not ask.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  summarizeRun,
  type BusEvent,
  type ChatRequest,
  type ConsentRequestedPayload,
  type ConsentResolvedPayload,
  type Device,
  type MessageCreatedPayload,
  type ModelFallbackPayload,
  type ProviderAdapter,
  type RunFailedPayload,
  type ServerMessage,
  type StreamEvent,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { FallbackStore } from "../src/providers/fallback.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A local server that fails before any output: unreachable, or with an error code. */
function failing(code: string, retryable: boolean): ProviderAdapter & { calls: number } {
  const a = {
    kind: "openai-compatible" as const,
    calls: 0,
    listModels: async () => [],
    healthCheck: async () => ({ ok: false }),
    async *chat(): AsyncIterable<StreamEvent> {
      a.calls++;
      yield { type: "start" };
      yield { type: "error", code, message: code === "network" ? "connect ECONNREFUSED 127.0.0.1:11434" : `${code} from the server`, retryable };
    },
  };
  return a;
}

/** A local server that holds its slot for `ms`, then answers. */
function slow(ms: number): ProviderAdapter {
  return {
    kind: "openai-compatible",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      await new Promise<void>((r) => {
        const t = setTimeout(r, ms);
        req.signal?.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
      });
      yield { type: "text_delta", text: "slow answer" };
      yield { type: "finish", reason: "stop" };
    },
  };
}

/** Starts answering, then fails: already started, so it must not move. */
const halfway: ProviderAdapter = {
  kind: "openai-compatible",
  listModels: async () => [],
  healthCheck: async () => ({ ok: true }),
  async *chat() {
    yield { type: "text_delta", text: "Partial " };
    yield { type: "error", code: "stream", message: "connection reset", retryable: true };
  },
};

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number, token: string, query = `token=${token}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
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
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<string>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve(b));
    });
    req.on("error", reject);
    req.end(data);
  });
}

/** A phone paired with the default scopes (read + approve + send), connected with a ticket. */
async function pairPhone(c: Core, ui: ReturnType<typeof connect>, scopes?: string[]) {
  const { code } = (await ui.call("devices.pairStart")) as { code: string };
  const paired = JSON.parse(await post(c.port, "/api/pair", { code, name: "Site phone" })) as { token: string; device: Device };
  if (scopes) await ui.call("devices.update", { id: paired.device.id, scopes });
  const { ticket } = JSON.parse(await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${paired.token}` })) as { ticket: string };
  const phone = connect(c.port, "", `ticket=${ticket}`);
  await phone.open;
  return { phone, device: paired.device };
}

async function boot(primary: ProviderAdapter) {
  const providers = new ProviderRegistry();
  providers.add({ id: "local", kind: "openai-compatible", label: "Ollama (this PC)", credential: "local", baseUrl: "http://127.0.0.1:11434/v1", where: "this-pc" }, primary);
  providers.add({ id: "office", kind: "openai-compatible", label: "Office GPU", credential: "local", baseUrl: "http://192.168.1.20:8000/v1", where: "lan" }, new MockAdapter());
  providers.add({ id: "cloud", kind: "openai-compatible", label: "Cloud gateway", credential: "env", baseUrl: "https://api.example.com/v1", where: "cloud" }, new MockAdapter());
  providers.add({ id: "cloud2", kind: "openai-compatible", label: "Cloud two", credential: "env", baseUrl: "https://api2.example.com/v1", where: "cloud" }, failing("network", true));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools: new ToolHost() });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const project = (await ui.call("project.create", { name: "Fallback" })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  return { c: core, ui, project, conv };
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
const answer = (c: Core, runId: string) => of<MessageCreatedPayload>(c, runId, "message.created").filter((e) => e.payload.role === "assistant").map((e) => e.payload).at(-1);

async function send(ui: ReturnType<typeof connect>, conversationId: string, text = "hello", accountId = "local") {
  return ((await ui.call("chat.send", { conversationId, text, accountId, model: "primary-model" })) as { runId: string }).runId;
}

describe("fallback server (4.5)", () => {
  it("unreachable local primary → local fallback, no consent; model.fallback in the events and the run summary", async () => {
    const primary = failing("network", true);
    const { c, ui, conv } = await boot(primary);
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "office", model: "office-model" }], queueWaitMs: null } });
    const runId = await send(ui, conv.id);
    expect((await until(() => ended(c, runId))).type).toBe("run.finished");
    const [fb] = of<ModelFallbackPayload>(c, runId, "model.fallback");
    expect(fb!.payload).toMatchObject({ reason: "unreachable", consent: "not_needed", from: { accountId: "local", label: "Ollama (this PC)", where: "this-pc" }, to: { accountId: "office", model: "office-model", where: "lan" } });
    expect(fb!.payload.detail).toMatch(/ECONNREFUSED/);
    expect(of(c, runId, "consent.requested")).toHaveLength(0);
    expect(answer(c, runId)).toMatchObject({ accountId: "office", model: "office-model" });
    expect(answer(c, runId)!.text).toMatch(/You said: "hello"/);
    const sum = summarizeRun(c.store.runEvents(runId))!;
    expect(sum.fallbacks).toEqual([expect.objectContaining({ fromLabel: "Ollama (this PC)", toLabel: "Office GPU", reason: "unreachable", consent: "not_needed" })]);
    expect(sum.timeline.some((t) => t.label === "Fallback: Ollama (this PC) to Office GPU")).toBe(true);
    // The rest of the turn stays on the fallback: one attempt at the primary.
    expect(primary.calls).toBe(1);
  });

  it("a retryable error moves on; a non-retryable one does not; a request that started is never moved", async () => {
    const { c, ui, conv } = await boot(failing("http_503", true));
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "office", model: "m" }], queueWaitMs: null } });
    const r1 = await send(ui, conv.id);
    await until(() => ended(c, r1));
    expect(of<ModelFallbackPayload>(c, r1, "model.fallback")[0]!.payload.reason).toBe("error");
    await core!.close();

    const b = await boot(failing("auth", false));
    await b.ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "office", model: "m" }], queueWaitMs: null } });
    const r2 = await send(b.ui, b.conv.id);
    expect((await until(() => ended(b.c, r2))).type).toBe("run.failed");
    expect(of(b.c, r2, "model.fallback")).toHaveLength(0);
    await core!.close();

    const h = await boot(halfway);
    await h.ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "office", model: "m" }], queueWaitMs: null } });
    const r3 = await send(h.ui, h.conv.id);
    expect((await until(() => ended(h.c, r3))).type).toBe("run.failed");
    expect(of(h.c, r3, "model.fallback")).toHaveLength(0);
    expect(answer(h.c, r3)!.text).toBe("Partial ");
  });

  it("moves a request that waits in the queue longer than the set time", async () => {
    const { c, ui, project, conv } = await boot(slow(6000));
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "office", model: "m" }], queueWaitMs: 1000 } });
    const busy = await send(ui, conv.id, "first");
    const conv2 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    await until(() => of(c, busy, "model.request").length > 0 || undefined);
    const t0 = Date.now();
    const r = await send(ui, conv2.id, "second");
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(of(c, r, "model.queued").length).toBeGreaterThan(0);
    expect(of<ModelFallbackPayload>(c, r, "model.fallback")[0]!.payload).toMatchObject({ reason: "queue_wait", to: { accountId: "office" } });
    await ui.call("run.cancel", { runId: busy });
  });

  it("asks again when a cloud account has a new configuration under the same provider ID", async () => {
    const { c, ui, project, conv } = await boot(failing("network", true));
    const setAzure = (resource: string) => c.providers.add({
      id: "azure", kind: "azure", label: "Azure OpenAI", credential: "keychain",
      baseUrl: `https://${resource}.openai.azure.com`, where: "cloud",
    }, new MockAdapter(), `cloud:${resource}`);
    setAzure("first");
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "azure", model: "deployment" }], queueWaitMs: null } });
    const first = await send(ui, conv.id);
    const request = await until(() => of<ConsentRequestedPayload>(c, first, "consent.requested")[0]);
    expect(request.payload.to.host).toBe("first.openai.azure.com");
    await ui.call("consent.respond", { consentId: request.payload.consentId, decision: "allow_project" });
    expect((await until(() => ended(c, first))).type).toBe("run.finished");
    expect(await ui.call("fallback.get")).toMatchObject({ projectConsents: { [project.id]: ["azure"] } });

    setAzure("second");
    expect(await ui.call("fallback.get")).toMatchObject({ projectConsents: { [project.id]: [] } });
    const second = await send(ui, conv.id);
    const changed = await until(() => of<ConsentRequestedPayload>(c, second, "consent.requested")[0]);
    expect(changed.payload.to.host).toBe("second.openai.azure.com");
    await ui.call("consent.respond", { consentId: changed.payload.consentId, decision: "deny" });
    expect((await until(() => ended(c, second))).type).toBe("run.failed");
    expect(of(c, second, "model.fallback")).toHaveLength(0);
  });

  it("local → cloud asks once per chat; 'always for this project' is stored; Deny fails with a clear message", async () => {
    const { c, ui, project, conv } = await boot(failing("network", true));
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "cloud", model: "cloud-model" }], queueWaitMs: null } });

    // 1. The card; allowed for this chat.
    const r1 = await send(ui, conv.id);
    const card = await until(() => of<ConsentRequestedPayload>(c, r1, "consent.requested")[0]);
    expect(card.conversationId).toBe(conv.id);
    expect(card.payload).toMatchObject({ kind: "cloud_fallback", from: { where: "this-pc" }, to: { accountId: "cloud", host: "api.example.com", where: "cloud" }, reason: "unreachable", projectId: project.id, projectName: "Fallback" });
    expect(((await ui.call("consent.pending")) as unknown[]).length).toBe(1);
    // Only the desktop answers it: not the CLI token.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("consent.respond", { consentId: card.payload.consentId, decision: "allow_project" })).rejects.toThrow(/forbidden/);
    await expect(cli.call("fallback.set", { accountId: "local", entry: { list: [], queueWaitMs: null } })).rejects.toThrow(/forbidden/);
    expect(await ui.call("consent.respond", { consentId: card.payload.consentId, decision: "allow_chat" })).toEqual({ ok: true });
    expect((await until(() => ended(c, r1))).type).toBe("run.finished");
    expect(of<ModelFallbackPayload>(c, r1, "model.fallback")[0]!.payload.consent).toBe("chat");
    expect(answer(c, r1)).toMatchObject({ accountId: "cloud" });

    // 2. Same chat: no card again.
    const r2 = await send(ui, conv.id);
    await until(() => ended(c, r2));
    expect(of(c, r2, "consent.requested")).toHaveLength(0);
    expect(of<ModelFallbackPayload>(c, r2, "model.fallback")[0]!.payload.consent).toBe("chat");

    // 3. Another chat: asked again; "always for this project".
    const conv2 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r3 = await send(ui, conv2.id);
    const card3 = await until(() => of<ConsentRequestedPayload>(c, r3, "consent.requested")[0]);
    await ui.call("consent.respond", { consentId: card3.payload.consentId, decision: "allow_project" });
    await until(() => ended(c, r3));
    expect((await ui.call("fallback.get")) as { projectConsents: Record<string, string[]> }).toMatchObject({ projectConsents: { [project.id]: ["cloud"] } });

    // 4. A third chat of the project: no card, consent "project".
    const conv3 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r4 = await send(ui, conv3.id);
    await until(() => ended(c, r4));
    expect(of(c, r4, "consent.requested")).toHaveLength(0);
    expect(of<ModelFallbackPayload>(c, r4, "model.fallback")[0]!.payload.consent).toBe("project");

    // 5. Forgotten, and denied: the request fails with a clear message, nothing leaves the PC.
    await ui.call("fallback.forget", { projectId: project.id });
    const conv4 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r5 = await send(ui, conv4.id);
    const card5 = await until(() => of<ConsentRequestedPayload>(c, r5, "consent.requested")[0]);
    await ui.call("consent.respond", { consentId: card5.payload.consentId, decision: "deny" });
    const end = await until(() => ended(c, r5));
    expect(end.type).toBe("run.failed");
    expect(end.payload as RunFailedPayload).toMatchObject({ code: "fallback_refused", retryable: false });
    expect((end.payload as RunFailedPayload).message).toMatch(/^Ollama \(this PC\) is not available, and the fallback to Cloud gateway \(api\.example\.com\) was not allowed: it would send this chat off this PC/);
    expect(of(c, r5, "model.fallback")).toHaveLength(0);
    expect(of(c, r5, "consent.resolved")[0]!.payload).toMatchObject({ decision: "deny" });
  });

  it("a paired phone answers the consent card (9.7): audited, 'always for this project' stored, the CLI and a read-only phone refused", async () => {
    const { c, ui, project, conv } = await boot(failing("network", true));
    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "cloud", model: "cloud-model" }], queueWaitMs: null } });
    const { phone, device } = await pairPhone(c, ui);
    // The Approvals tab: open cards come with approvals.subscribe, new ones are pushed.
    const sub = (await phone.call("approvals.subscribe")) as { consents?: unknown[] };
    expect(sub.consents).toEqual([]);

    const r1 = await send(ui, conv.id);
    const card = await until(() => of<ConsentRequestedPayload>(c, r1, "consent.requested")[0]);
    await until(() => phone.inbox.some((m) => "type" in m && m.type === "approval" && m.event.type === "consent.requested") || undefined);
    expect(((await phone.call("consent.pending")) as BusEvent<ConsentRequestedPayload>[]).map((e) => e.payload.consentId)).toEqual([card.payload.consentId]);
    expect(((await phone.call("approvals.subscribe")) as { consents: BusEvent<ConsentRequestedPayload>[] }).consents.map((e) => e.payload.consentId)).toEqual([card.payload.consentId]);

    // The CLI token still answers nothing, and a phone without approve neither.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("consent.respond", { consentId: card.payload.consentId, decision: "allow_project" })).rejects.toThrow(/forbidden/);
    await expect(cli.call("consent.pending")).rejects.toThrow(/forbidden/);
    const { phone: reader } = await pairPhone(c, ui, ["read"]);
    await expect(reader.call("consent.respond", { consentId: card.payload.consentId, decision: "allow_chat" })).rejects.toThrow(/forbidden/);
    // Fallback lists and stored consents stay at the PC.
    await expect(phone.call("fallback.get")).rejects.toThrow(/forbidden/);
    await expect(phone.call("fallback.forget", { projectId: project.id })).rejects.toThrow(/forbidden/);

    // The phone: "Always for this project".
    expect(await phone.call("consent.respond", { consentId: card.payload.consentId, decision: "allow_project" })).toEqual({ ok: true });
    expect((await until(() => ended(c, r1))).type).toBe("run.finished");
    expect(of<ConsentResolvedPayload>(c, r1, "consent.resolved")[0]!.payload).toEqual({ consentId: card.payload.consentId, decision: "allow_project", byDevice: "Site phone" });
    expect(of<ModelFallbackPayload>(c, r1, "model.fallback")[0]!.payload.consent).toBe("project");
    expect(answer(c, r1)).toMatchObject({ accountId: "cloud" });
    expect((await ui.call("fallback.get")) as { projectConsents: Record<string, string[]> }).toMatchObject({ projectConsents: { [project.id]: ["cloud"] } });
    // Answered once: a second answer does nothing.
    expect(await phone.call("consent.respond", { consentId: card.payload.consentId, decision: "deny" })).toEqual({ ok: false });

    // The audit names the device, the card and the answer.
    const audit = (await ui.call("devices.audit")) as { deviceId: string; action: string; detail?: Record<string, unknown> }[];
    expect(audit.filter((a) => a.detail?.method === "consent.respond")).toEqual(expect.arrayContaining([
      expect.objectContaining({ deviceId: device.id, action: "device.action", detail: { method: "consent.respond", consentId: card.payload.consentId, decision: "allow_project" } }),
      expect.objectContaining({ deviceId: device.id, detail: { method: "consent.respond", consentId: card.payload.consentId, decision: "deny" } }),
    ]));
    expect(audit.filter((a) => a.detail?.method === "consent.respond")).toHaveLength(2);

    // Another chat of the project: no card, the stored consent is used.
    const conv2 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r2 = await send(ui, conv2.id);
    await until(() => ended(c, r2));
    expect(of(c, r2, "consent.requested")).toHaveLength(0);
    expect(of<ModelFallbackPayload>(c, r2, "model.fallback")[0]!.payload.consent).toBe("project");

    // A phone's "Don't send" fails the run like the PC's.
    await ui.call("fallback.forget", { projectId: project.id });
    const conv3 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r3 = await send(ui, conv3.id);
    const card3 = await until(() => of<ConsentRequestedPayload>(c, r3, "consent.requested")[0]);
    await phone.call("consent.respond", { consentId: card3.payload.consentId, decision: "deny" });
    expect((await until(() => ended(c, r3))).payload as RunFailedPayload).toMatchObject({ code: "fallback_refused" });
    // The PC's answer carries no device name.
    const conv4 = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const r4 = await send(ui, conv4.id);
    const card4 = await until(() => of<ConsentRequestedPayload>(c, r4, "consent.requested")[0]);
    await ui.call("consent.respond", { consentId: card4.payload.consentId, decision: "allow_chat" });
    await until(() => ended(c, r4));
    expect(of<ConsentResolvedPayload>(c, r4, "consent.resolved")[0]!.payload).toEqual({ consentId: card4.payload.consentId, decision: "allow_chat" });
  });

  it("cloud → cloud needs no consent; an account cannot be its own fallback; Stop while asking ends the run", async () => {
    const { c, ui, conv } = await boot(failing("network", true));
    await ui.call("fallback.set", { accountId: "cloud2", entry: { list: [{ accountId: "cloud", model: "m" }], queueWaitMs: null } });
    const r = await send(ui, conv.id, "hello", "cloud2");
    await until(() => ended(c, r));
    expect(of<ModelFallbackPayload>(c, r, "model.fallback")[0]!.payload).toMatchObject({ consent: "not_needed", from: { where: "cloud" }, to: { where: "cloud" } });
    await expect(ui.call("fallback.set", { accountId: "cloud", entry: { list: [{ accountId: "cloud", model: "m" }], queueWaitMs: null } })).rejects.toThrow(/own fallback/);
    await expect(ui.call("fallback.set", { accountId: "cloud", entry: { list: [{ accountId: "nobody", model: "m" }], queueWaitMs: null } })).rejects.toThrow(/Unknown provider account/);

    await ui.call("fallback.set", { accountId: "local", entry: { list: [{ accountId: "cloud", model: "m" }], queueWaitMs: null } });
    const s = await send(ui, conv.id);
    await until(() => of(c, s, "consent.requested")[0]);
    await ui.call("run.cancel", { runId: s });
    expect((await until(() => ended(c, s))).type).toBe("run.cancelled");
    expect(of(c, s, "consent.resolved")[0]!.payload).toMatchObject({ decision: "deny" });
  });

  it("keeps the lists and project consents in fallback.json", () => {
    const file = join(mkdtempSync(join(tmpdir(), "t3-fb-")), "fallback.json");
    const s = new FallbackStore(file);
    s.set("local", { list: [{ accountId: "office", model: "m" }], queueWaitMs: 30_000 });
    s.allowProject("p1", "cloud");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ accounts: { local: { queueWaitMs: 30_000 } }, projectConsents: { p1: ["cloud"] } });
    const again = new FallbackStore(file);
    expect(again.entry("local")!.list).toEqual([{ accountId: "office", model: "m" }]);
    expect(again.projectAllows("p1", "cloud")).toBe(true);
    expect(again.projectAllows(null, "cloud")).toBe(false);
  });
});
