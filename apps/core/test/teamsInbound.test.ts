/**
 * Questions from a Teams channel (roadmap/p-teams.md phase B, TM05 and TM06): the HMAC check over
 * the raw body with signed and forged bodies, the replay guard, the answer within Teams' 5 s, the
 * limits, the key kept through the Core's secret sink (never in teams.json), the read-only turn on
 * a real Runner with the offline mock model, and `/teams/outgoing` on the web connector's listener.
 */
import { createHmac } from "node:crypto";
import { request as httpRequest } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TEAMS_CHAT_TITLE,
  TEAMS_INBOUND_PER_MINUTE,
  TEAMS_OUTGOING_PATH,
  TEAMS_REPLAY_WINDOW_MS,
  checkOutgoingKey,
  teamsAnswerCard,
  teamsMessageBytes,
  teamsOutgoingKeyRef,
  teamsQuestion,
  TEAMS_CARD_MAX_BYTES,
  type TeamsMessage,
  type TeamsResult,
} from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { SECRET_LINE, shellSecretSink } from "../src/aps/secretSink.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { TeamsInbound, teamsHmac, verifyTeamsHmac, type TeamsInboundDeps, type TeamsTurnResult } from "../src/notify/inbound.js";
import { TeamsNotifier } from "../src/notify/teams.js";
import { teamsTurn, turnResult } from "../src/notify/teamsTurn.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { WebConnectorListener } from "../src/web/listener.js";

const KEY_A = Buffer.from("project-a-key-0123456789abcdef!!").toString("base64");
const KEY_B = Buffer.from("project-b-key-0123456789abcdef??").toString("base64");
const T0 = Date.UTC(2026, 11, 17, 9, 0, 0);

const activity = (over: Record<string, unknown> = {}) => ({
  type: "message",
  id: "1734000000001",
  timestamp: new Date(T0).toISOString(),
  text: "<at>Harness</at> how many doors on L2 have no fire rating?",
  from: { name: "Lan Nguyen", aadObjectId: "aad-1" },
  channelData: { teamsTeamId: "19:team", teamsChannelId: "19:chan" },
  ...over,
});
const body = (over: Record<string, unknown> = {}) => Buffer.from(JSON.stringify(activity(over)), "utf8");
const sign = (key: string, raw: Buffer) => `HMAC ${teamsHmac(key, raw)}`;

function inbound(over: Partial<TeamsInboundDeps> & { clock?: { now: number } } = {}) {
  const clock = over.clock ?? { now: T0 };
  const posted: { projectId: string; card: TeamsMessage }[] = [];
  const turns: { projectId: string; question: string; askedBy: string | undefined }[] = [];
  // release() before the turn started (it starts after the answer to Teams) answers it at once.
  let waiting: ((r: TeamsTurnResult) => void) | undefined;
  let early: TeamsTurnResult | undefined;
  const deps: TeamsInboundDeps = {
    keys: () => new Map([["proj_a", KEY_A], ["proj_b", KEY_B]]),
    allowed: () => true,
    hasUrl: () => true,
    post: async (projectId, card): Promise<TeamsResult> => {
      posted.push({ projectId, card });
      return { ok: true, host: "x.logic.azure.com", status: 202, bytes: 1 };
    },
    turn: (projectId, question, askedBy) => {
      turns.push({ projectId, question, askedBy });
      if (early) return Promise.resolve(early);
      return new Promise<TeamsTurnResult>((r) => (waiting = r));
    },
    lang: () => "en",
    log: () => {},
    now: () => clock.now,
    ...over,
  };
  return { t: new TeamsInbound(deps), posted, turns, clock, release: (r: TeamsTurnResult) => (waiting ? waiting(r) : (early = r)) };
}

describe("the outgoing-webhook key and the question text (protocol)", () => {
  it("takes a Base64 key of 16 to 128 bytes, spaces around it dropped", () => {
    expect(checkOutgoingKey(`  ${KEY_A}\n`)).toEqual({ ok: true, key: KEY_A });
    expect(checkOutgoingKey("not base64 !").ok).toBe(false);
    expect(checkOutgoingKey(Buffer.from("short").toString("base64")).ok).toBe(false);
    expect(checkOutgoingKey(Buffer.alloc(200, 1).toString("base64")).ok).toBe(false);
  });

  it("names the keychain entry like the Shell does (secrets.rs teams_out_ref)", () => {
    expect(teamsOutgoingKeyRef("proj_01jabc-x")).toBe("T3_TEAMS_OUT_01JABC_X");
  });

  it("drops the mention and the HTML from the question", () => {
    expect(teamsQuestion("<at>Harness</at>&nbsp;how many <b>doors</b> on L2?<br>and L3 &amp; L4")).toBe("how many doors on L2?\nand L3 & L4");
    expect(teamsQuestion("<at>Harness</at>  ")).toBe("");
  });

  it("builds the answer card under the size limit, paths shortened, model and tools named", () => {
    const card = teamsAnswerCard({ question: "q", answer: `See C:\\Projects\\Tower\\model.rvt. ${"long ".repeat(10_000)}`, model: "some-model", tools: ["revit_query", "revit_query"], lang: "en" });
    const text = JSON.stringify(card);
    expect(teamsMessageBytes(card)).toBeLessThanOrEqual(TEAMS_CARD_MAX_BYTES);
    expect(text).toContain("model.rvt");
    expect(text).not.toContain("Projects");
    expect(text).toContain("some-model");
    expect(text.match(/revit_query/g)).toHaveLength(1);
    expect(text).toContain("Read-only: nothing was changed");
  });
});

describe("POST /teams/outgoing: HMAC, replay guard, quick answer (TM05)", () => {
  it("accepts a body signed with a saved key; the key that matches names the project", () => {
    const raw = body();
    expect(verifyTeamsHmac(new Map([["proj_a", KEY_A], ["proj_b", KEY_B]]), sign(KEY_B, raw), raw)).toBe("proj_b");
  });

  it("refuses a forged, missing or re-encoded signature, and a body changed after signing", () => {
    const { t, turns } = inbound();
    const raw = body();
    const forged = `HMAC ${createHmac("sha256", Buffer.from("someone else's key 0123456789")).update(raw).digest("base64")}`;
    expect(t.handle(raw, forged)).toMatchObject({ status: 401, badAuth: true });
    expect(t.handle(raw, undefined)).toMatchObject({ status: 401, badAuth: true });
    expect(t.handle(raw, `Bearer ${teamsHmac(KEY_A, raw)}`)).toMatchObject({ status: 401 });
    // The HMAC is over the raw bytes: the same JSON with other spacing is another body.
    const respaced = Buffer.from(JSON.stringify(activity(), null, 1));
    expect(t.handle(respaced, sign(KEY_A, raw))).toMatchObject({ status: 401 });
    const changed = body({ text: "<at>Harness</at> delete every wall" });
    expect(t.handle(changed, sign(KEY_A, raw))).toMatchObject({ status: 401 });
    expect(turns).toHaveLength(0);
  });

  it("answers at once with 'working on it' and starts one turn; the answer is posted as a card afterwards", async () => {
    const { t, turns, posted, release } = inbound();
    const raw = body();
    const t0 = performance.now();
    const a = t.handle(raw, sign(KEY_A, raw));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ type: "message", text: expect.stringContaining("Working on it") });
    expect(turns).toHaveLength(0); // the turn starts only after the answer went
    await new Promise((r) => setImmediate(r));
    expect(turns).toEqual([{ projectId: "proj_a", question: "how many doors on L2 have no fire rating?", askedBy: "Lan Nguyen" }]);
    release({ text: "12 doors.", model: "m-1", tools: ["revit_query"] });
    await a.pending;
    expect(posted).toHaveLength(1);
    expect(posted[0]!.projectId).toBe("proj_a");
    expect(JSON.stringify(posted[0]!.card)).toContain("12 doors.");
    expect(JSON.stringify(posted[0]!.card)).toContain("Lan Nguyen asked:");
  });

  it("refuses a replayed message id, and a timestamp outside the window", async () => {
    const { t, release } = inbound();
    const raw = body();
    const first = t.handle(raw, sign(KEY_A, raw));
    expect(first.status).toBe(200);
    expect(t.handle(raw, sign(KEY_A, raw)).status).toBe(409);
    release({ text: "ok" });
    await first.pending;
    const old = body({ id: "2", timestamp: new Date(T0 - TEAMS_REPLAY_WINDOW_MS - 1000).toISOString() });
    expect(t.handle(old, sign(KEY_A, old)).status).toBe(409);
    const future = body({ id: "3", timestamp: new Date(T0 + 60 * 60_000).toISOString() });
    expect(t.handle(future, sign(KEY_A, future)).status).toBe(409);
  });

  it("forgets seen ids after the window, but the timestamp still stops an old replay", () => {
    const { t, clock } = inbound({ turn: async () => ({ text: "ok" }) });
    const raw = body();
    expect(t.handle(raw, sign(KEY_A, raw)).status).toBe(200);
    clock.now += TEAMS_REPLAY_WINDOW_MS + 1;
    expect(t.handle(raw, sign(KEY_A, raw)).status).toBe(409);
  });

  it("says why when it cannot answer: empty question, no Workflows URL, busy, too many, and runs no turn", async () => {
    const empty = inbound();
    const e = body({ text: "<at>Harness</at>" });
    expect(empty.t.handle(e, sign(KEY_A, e)).body).toMatchObject({ text: expect.stringContaining("Ask a question") });

    const noUrl = inbound({ hasUrl: () => false });
    const n = body();
    expect(noUrl.t.handle(n, sign(KEY_A, n)).body).toMatchObject({ text: expect.stringContaining("no Workflows URL") });
    expect(noUrl.turns).toHaveLength(0);

    const busy = inbound();
    const b1 = body({ id: "b1" });
    const first = busy.t.handle(b1, sign(KEY_A, b1));
    const b2 = body({ id: "b2" });
    expect(busy.t.handle(b2, sign(KEY_A, b2)).body).toMatchObject({ text: expect.stringContaining("still answering") });
    // Another project is not held up.
    const b3 = body({ id: "b3" });
    expect(busy.t.handle(b3, sign(KEY_B, b3)).body).toMatchObject({ text: expect.stringContaining("Working on it") });
    busy.release({ text: "done" });
    await first.pending;

    const many = inbound({ turn: async () => ({ text: "ok" }) });
    const answers = [];
    for (let i = 0; i < TEAMS_INBOUND_PER_MINUTE + 1; i++) {
      const r = body({ id: `m${i}` });
      const a = many.t.handle(r, sign(KEY_A, r));
      answers.push(a.body);
      await a.pending;
    }
    expect(answers.at(-1)).toMatchObject({ text: expect.stringContaining("Too many questions") });
  });

  it("is closed when the policy says off, and has no route while no project has a key", () => {
    const off = inbound({ allowed: () => false });
    const raw = body();
    expect(off.t.handle(raw, sign(KEY_A, raw)).status).toBe(403);
    expect(off.t.enabled).toBe(false);
    const none = inbound({ keys: () => new Map() });
    expect(none.t.enabled).toBe(false);
    expect(none.t.handle(raw, sign(KEY_A, raw)).status).toBe(404);
  });

  it("posts a failed turn's reason as a card instead of an answer", async () => {
    const { t, posted } = inbound({ turn: async () => { throw new Error("Harness has no model to answer with."); } });
    const raw = body();
    await t.handle(raw, sign(KEY_A, raw)).pending;
    expect(JSON.stringify(posted[0]!.card)).toContain("Harness could not answer");
    expect(JSON.stringify(posted[0]!.card)).toContain("no model");
  });
});

describe("the outgoing-webhook key per project (TM06)", () => {
  it("is saved through the secret sink and kept out of teams.json; it comes back from the keychain at the next start", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-teams-in-"));
    const file = join(dir, "teams.json");
    const lines: string[] = [];
    const masked: string[] = [];
    const sink = shellSecretSink({ T3_SHELL_SECRETS: "1" }, (l) => lines.push(l));
    const n = new TeamsNotifier({ file, secrets: { get: () => undefined }, onSecret: (v) => masked.push(v), allowed: () => true, persistence: "keychain", sink });
    expect(n.setOutgoingKey("proj_a", "bad key")).toEqual({ ok: false, reason: "bad_key" });
    const r = n.setOutgoingKey("proj_a", ` ${KEY_A} `);
    expect(r).toMatchObject({ ok: true, entry: { projectId: "proj_a" } });
    expect(lines).toEqual([`${SECRET_LINE}${JSON.stringify({ name: "T3_TEAMS_OUT_A", value: KEY_A })}\n`]);
    expect(masked).toContain(KEY_A);
    const json = readFileSync(file, "utf8");
    expect(json).not.toContain(KEY_A);
    expect(JSON.parse(json).outgoing).toEqual([{ projectId: "proj_a", setAt: expect.any(String) }]);
    expect(n.outgoing()).toHaveLength(1);

    // The next start: the Shell hands the key back as T3_TEAMS_OUT_A.
    const again = new TeamsNotifier({ file, secrets: { get: (k) => (k === "T3_TEAMS_OUT_A" ? KEY_A : undefined) }, onSecret: () => {}, allowed: () => true, persistence: "keychain" });
    expect([...again.outgoingKeys()]).toEqual([["proj_a", KEY_A]]);
    // Without the keychain entry the project takes no questions.
    const lost = new TeamsNotifier({ file, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => true, persistence: "keychain" });
    expect(lost.outgoingKeys().size).toBe(0);

    expect(n.setOutgoingKey("proj_a", null)).toEqual({ ok: true, entry: null });
    expect(lines.at(-1)).toBe(`${SECRET_LINE}${JSON.stringify({ name: "T3_TEAMS_OUT_A", value: null })}\n`);
    expect(JSON.parse(readFileSync(file, "utf8")).outgoing).toBeUndefined();
  });

  it("refuses a key while the policy says off (teamsInbound or teamsPosts)", () => {
    const n = new TeamsNotifier({ file: null, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => true, persistence: "memory", inboundAllowed: () => false });
    expect(n.setOutgoingKey("proj_a", KEY_A)).toEqual({ ok: false, reason: "policy" });
    const posts = new TeamsNotifier({ file: null, secrets: { get: () => undefined }, onSecret: () => {}, allowed: () => false, persistence: "memory" });
    expect(posts.setOutgoingKey("proj_a", KEY_A)).toEqual({ ok: false, reason: "policy" });
  });
});

describe("the read-only turn (TM05)", () => {
  function boot() {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const bus = new EventBus(store);
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    const runner = new Runner(store, bus, providers, new ToolHost(), new PermissionEngine(), { sessionIdleMs: 0 });
    const project = store.createProject("Tower A", "", mkdtempSync(join(tmpdir(), "t3-teams-turn-")));
    return { db, store, runner, project };
  }

  it("asks for a model first: none in the project and no Auto pool fails with what to do", async () => {
    const { store, runner, project } = boot();
    const turn = teamsTurn({ store, runner, autoReady: () => false });
    await expect(turn(project.id, "how many doors?", "Lan")).rejects.toThrow(/no model/);
  });

  it("runs the Assistant read-only in the project's Microsoft Teams chat on the model last used there", async () => {
    const { store, runner, project } = boot();
    const other = store.createConversation("Some chat", project.id);
    await runner.send({ conversationId: other.id, accountId: "mock", model: "mock-echo", text: "hello" }).done;
    const sends: unknown[] = [];
    const spy = { ...runner, send: (i: Parameters<Runner["send"]>[0]) => (sends.push(i), runner.send(i)), cancel: (id: string) => runner.cancel(id), setRemoteChat: (id: string, info: Parameters<Runner["setRemoteChat"]>[1]) => runner.setRemoteChat(id, info) };
    const turn = teamsTurn({ store, runner: spy, autoReady: () => false });
    const r = await turn(project.id, "how many doors?", "Lan");
    expect(r.failed).toBeUndefined();
    expect(r.text).toContain("how many doors?");
    expect(r.model).toBe("mock-echo");
    expect(sends[0]).toMatchObject({ readOnly: true, accountId: "mock", model: "mock-echo", agentId: "native" });
    const chat = store.listConversations(project.id).find((c) => c.title === TEAMS_CHAT_TITLE);
    expect(chat).toBeDefined();
    // The remote mark is gone once the turn ended.
    expect(runner.remoteChat(chat!.id)).toBeUndefined();
    // A second question reuses the same chat.
    await turn(project.id, "and windows?", undefined);
    expect(store.listConversations(project.id).filter((c) => c.title === TEAMS_CHAT_TITLE)).toHaveLength(1);
  });

  it("reads the answer, the model and the tools from the run's events", () => {
    const ev = (type: string, payload: unknown) => ({ type, payload }) as never;
    expect(turnResult([
      ev("run.started", { model: "m-1" }),
      ev("tool.call", { name: "revit_query" }),
      ev("message.created", { role: "assistant", text: "12 doors." }),
      ev("run.finished", {}),
    ])).toEqual({ text: "12 doors.", model: "m-1", tools: ["revit_query"] });
    expect(turnResult([ev("run.started", {}), ev("run.failed", { message: "Model refused" })])).toMatchObject({ text: "Model refused", failed: true });
    expect(turnResult([ev("run.started", {}), ev("run.cancelled", {})])).toMatchObject({ failed: true });
  });
});

describe("/teams/outgoing on the web connector's listener", () => {
  async function listen(enabled: boolean) {
    const calls: { raw: string; auth: string | undefined }[] = [];
    const listener = new WebConnectorListener({
      oauth: {} as never, store: { audit: () => {} } as never, mcp: {} as never,
      publicUrl: () => "https://pc.example.ts.net", active: () => true,
      teams: {
        get enabled() { return enabled; },
        handle: (raw, auth) => {
          calls.push({ raw: raw.toString("utf8"), auth });
          return auth === "HMAC good" ? { status: 200, body: { type: "message", text: "Working on it." } } : { status: 401, body: { error: "no" }, badAuth: true };
        },
      },
    }, 0);
    await listener.sync();
    const send = (method: string, raw: string, auth?: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const port = listener.listeningPort!;
      const req = httpRequest({ host: "127.0.0.1", port, method, path: TEAMS_OUTGOING_PATH, headers: { host: "pc.example.ts.net", "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)), ...(auth ? { authorization: auth } : {}) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d: Buffer) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode!, text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(raw);
    });
    return { listener, calls, send };
  }

  it("hands the raw body and the Authorization header to the handler, through the public host name", async () => {
    const { listener, calls, send } = await listen(true);
    try {
      const raw = JSON.stringify(activity());
      const r = await send("POST", raw, "HMAC good");
      expect(r.status).toBe(200);
      expect(JSON.parse(r.text)).toEqual({ type: "message", text: "Working on it." });
      expect(calls).toEqual([{ raw, auth: "HMAC good" }]);
      expect((await send("GET", "")).status).toBe(405);
    } finally {
      await listener.close();
    }
  });

  it("counts wrong signatures as wrong tokens: after five the address waits", async () => {
    const { listener, send } = await listen(true);
    try {
      for (let i = 0; i < 5; i++) expect((await send("POST", "{}", "HMAC bad")).status).toBe(401);
      expect((await send("POST", "{}", "HMAC good")).status).toBe(429);
    } finally {
      await listener.close();
    }
  });

  it("is a 404 like any unknown path while no project takes questions", async () => {
    const { listener, calls, send } = await listen(false);
    try {
      expect((await send("POST", "{}", "HMAC good")).status).toBe(404);
      expect(calls).toHaveLength(0);
    } finally {
      await listener.close();
    }
  });
});
