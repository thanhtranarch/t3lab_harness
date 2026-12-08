/**
 * "Sign in with ChatGPT" (T50): switched off without a client id, PKCE and state, the ID token
 * check, token refresh, the kill switch, the IT policy, no unattended runs, and the Responses
 * adapter. OpenAI is a fake `fetch`; the browser is a real request to the loopback callback.
 */
import { generateKeyPairSync, createSign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHATGPT_DYNAMIC_CLIENT_ID, CHATGPT_PLAN_KILL_ID, CHATGPT_REFRESH_SECRET, CHATGPT_UNATTENDED_MESSAGE, type ServerMessage, type StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import type { SecretSink } from "../src/aps/secretSink.js";
import { challengeFor } from "../src/aps/pkce.js";
import { chatgptClientId, loadConfig } from "../src/config.js";
import { ChatgptAuth, ChatgptError, verifyIdToken } from "../src/providers/chatgptAuth.js";
import { ChatgptPlanAdapter, responsesBody, toResponsesInput, type ChatgptTokens } from "../src/providers/chatgptPlan.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { McpCatalog } from "../src/tools/mcpCatalog.js";
import { newCatalogKeyPair, signCatalog } from "../src/tools/catalogSign.js";

const ISSUER = "https://auth.openai.com";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const JWK = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };

function jwt(payload: Record<string, unknown>, key: KeyObject = privateKey, header: Record<string, unknown> = { alg: "RS256", kid: "k1", typ: "JWT" }): string {
  const h = Buffer.from(JSON.stringify(header)).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const s = createSign("RSA-SHA256").update(`${h}.${p}`).sign(key).toString("base64url");
  return `${h}.${p}.${s}`;
}

class RecordingSink implements SecretSink {
  readonly persistence = "keychain" as const;
  saves: { name: string; value: string | null }[] = [];
  constructor(private readonly saved?: string) {}
  initial(name: string): string | undefined {
    return name === CHATGPT_REFRESH_SECRET ? this.saved : undefined;
  }
  save(name: string, value: string | null): void {
    this.saves.push({ name, value });
  }
}

interface Call {
  url: string;
  method: string;
  body: string;
  headers: Record<string, string>;
}

/** A fake OpenAI: discovery, JWKS, token, revoke, models and responses. */
function fakeOpenAI(o: { nonce?: () => string; tokenStatus?: (form: URLSearchParams) => number; tokenBody?: (form: URLSearchParams) => Record<string, unknown> | undefined; responses?: (n: number) => Response; models?: unknown; revokeStatus?: number } = {}) {
  const calls: Call[] = [];
  let refreshN = 0;
  let responsesN = 0;
  const f: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, method: init?.method ?? "GET", body, headers });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (url === `${ISSUER}/.well-known/openid-configuration`) return json(200, { issuer: ISSUER, jwks_uri: `${ISSUER}/jwks`, revocation_endpoint: `${ISSUER}/oauth/revoke` });
    if (url === `${ISSUER}/jwks`) return json(200, { keys: [JWK] });
    if (url === `${ISSUER}/oauth/revoke`) return new Response("", { status: o.revokeStatus ?? 200 });
    if (url === `${ISSUER}/api/accounts/oauth/token`) {
      const form = new URLSearchParams(body);
      const status = o.tokenStatus?.(form) ?? 200;
      if (status !== 200) return json(status, o.tokenBody?.(form) ?? { error: "server_error" });
      if (form.get("grant_type") === "refresh_token") {
        refreshN++;
        return json(200, { access_token: `access-r${refreshN}`, refresh_token: `refresh-r${refreshN}`, expires_in: 3600, scope: "openid chatgpt.tokens.use.direct" });
      }
      return json(200, o.tokenBody?.(form) ?? {
        access_token: "access-1",
        refresh_token: "refresh-1",
        expires_in: 3600,
        scope: "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke",
        id_token: jwt({ iss: ISSUER, aud: form.get("client_id"), sub: "user-1", email: "a@example.com", exp: Math.floor(Date.now() / 1000) + 600, nonce: o.nonce?.() }),
      });
    }
    if (url === "https://api.openai.com/v1/models") return json(200, o.models ?? { models: [{ slug: "plan-model", display_name: "Plan model", visibility: "list" }] });
    if (url === "https://api.openai.com/v1/responses") return o.responses?.(++responsesN) ?? json(500, {});
    return json(404, {});
  };
  return { fetch: f, calls };
}

/** Plays the browser: goes to the loopback callback with the given query. */
const callback = (callbackUrl: string, q: Record<string, string>) => fetch(`${callbackUrl}?${new URLSearchParams(q).toString()}`);

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};

function sse(events: unknown[]): Response {
  return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
}

const collect = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
};

async function signedIn(o: Parameters<typeof fakeOpenAI>[0] & { sink?: RecordingSink; killed?: () => boolean; policyAllows?: () => boolean; now?: () => number } = {}) {
  let nonce = "";
  const fake = fakeOpenAI({ nonce: () => nonce, ...o });
  const sink = o.sink ?? new RecordingSink();
  const auth = new ChatgptAuth({ clientId: CHATGPT_DYNAMIC_CLIENT_ID, file: null, secrets: sink, fetch: fake.fetch, ...(o.killed ? { killed: o.killed } : {}), ...(o.policyAllows ? { policyAllows: o.policyAllows } : {}), ...(o.now ? { now: o.now } : {}) });
  const r = await auth.signIn({ open: false, acceptNotice: true });
  const u = new URL(r.authorizeUrl);
  nonce = u.searchParams.get("nonce")!;
  const res = await callback(r.callbackUrl, { code: "code-1", state: u.searchParams.get("state")!, client_id: "issued-1" });
  expect(res.status).toBe(200);
  return { auth, fake, sink, authorize: u, callbackUrl: r.callbackUrl };
}

describe("switched off without a client id (QX4)", () => {
  it("does nothing: no listener, no call, no saved token read", async () => {
    const fake = fakeOpenAI();
    const sink = new RecordingSink("saved-refresh");
    const auth = new ChatgptAuth({ clientId: undefined, file: null, secrets: sink, fetch: fake.fetch });
    expect(auth.status()).toMatchObject({ availability: "no-client", state: "off" });
    expect(auth.usable).toBe(false);
    await expect(auth.signIn({ open: true, acceptNotice: true })).rejects.toMatchObject({ code: "bad_request" });
    await expect(auth.accessToken()).rejects.toBeInstanceOf(ChatgptError);
    await auth.signOut();
    expect(fake.calls).toEqual([]);
    expect(auth.status().state).toBe("off");
  });

  it("reads the client id from the shipped file, and the variable only outside the installed app", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-cgpt-"));
    const file = join(dir, "chatgpt-client.json");
    expect(chatgptClientId({}, file)).toBeUndefined();
    expect(chatgptClientId({ T3_CHATGPT_CLIENT_ID: "dev-id" }, file)).toBe("dev-id");
    expect(chatgptClientId({ T3_CHATGPT_CLIENT_ID: "dev-id", T3_PACKAGED: "1" }, file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ clientId: "owner-id" }));
    expect(chatgptClientId({ T3_PACKAGED: "1" }, file)).toBe("owner-id");
    expect(loadConfig({ T3_PACKAGED: "1" }).chatgptClientId).toBeUndefined();
  });

  it("is off in a Core started without one: status only, no account, sign-in refused", async () => {
    const core: Core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:", chatgptClientId: undefined }, { db: ":memory:", tools: new ToolHost() });
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
      const inbox: ServerMessage[] = [];
      ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
      await new Promise((r) => ws.once("open", r));
      const call = async (id: number, method: string, params: unknown = {}) => {
        ws.send(JSON.stringify({ id, method, params }));
        await until(() => inbox.some((m) => "id" in m && m.id === id));
        return inbox.find((m) => "id" in m && m.id === id) as { result?: unknown; error?: { code: string } };
      };
      expect((await call(1, "chatgpt.status")).result).toMatchObject({ availability: "no-client", state: "off" });
      expect((await call(2, "chatgpt.signIn", { acceptNotice: true })).error?.code).toBe("bad_request");
      const accounts = (await call(3, "providers.list")).result as { id: string }[];
      expect(accounts.some((a) => a.id === "chatgpt-plan")).toBe(false);
      ws.close();
    } finally {
      await core.close();
    }
  });
});

describe("the sign-in", () => {
  it("needs the notice accepted once (rule 5)", async () => {
    const auth = new ChatgptAuth({ clientId: "x_client", file: null, fetch: fakeOpenAI().fetch });
    await expect(auth.signIn({ open: false, acceptNotice: false })).rejects.toThrow(/notice/);
    expect(auth.status().noticeAccepted).toBe(false);
    await auth.signIn({ open: false, acceptNotice: true });
    expect(auth.status()).toMatchObject({ noticeAccepted: true, state: "signing-in" });
    // The second time the notice is not asked again.
    await auth.signIn({ open: false, acceptNotice: false });
    auth.close();
  });

  it("runs PKCE S256 with state and nonce, refuses a wrong state, then exchanges the code with the issued client id", async () => {
    let nonce = "";
    const fake = fakeOpenAI({ nonce: () => nonce });
    const sink = new RecordingSink();
    const dir = mkdtempSync(join(tmpdir(), "t3-cgpt-"));
    const file = join(dir, "chatgpt-plan.json");
    const auth = new ChatgptAuth({ clientId: CHATGPT_DYNAMIC_CLIENT_ID, file, secrets: sink, fetch: fake.fetch });
    const r = await auth.signIn({ open: false, acceptNotice: true });
    const u = new URL(r.authorizeUrl);
    nonce = u.searchParams.get("nonce")!;
    expect(r.callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(u.searchParams.get("redirect_uri")).toBe(r.callbackUrl);
    expect(u.searchParams.get("client_id")).toBe(CHATGPT_DYNAMIC_CLIENT_ID);
    expect(u.searchParams.get("ext_agent_host_id")).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);

    // Another page (or an attacker) sends a code with the wrong state: refused, the sign-in keeps waiting.
    const bad = await callback(r.callbackUrl, { code: "evil", state: "wrong", client_id: "issued-1" });
    expect(bad.status).toBe(400);
    expect(fake.calls.some((c) => c.url.endsWith("/oauth/token"))).toBe(false);
    expect(auth.status().state).toBe("signing-in");

    const ok = await callback(r.callbackUrl, { code: "code-1", state: u.searchParams.get("state")!, client_id: "issued-1" });
    expect(ok.status).toBe(200);
    const tokenCall = fake.calls.find((c) => c.url.endsWith("/oauth/token"))!;
    const form = new URLSearchParams(tokenCall.body);
    expect(tokenCall.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("client_id")).toBe("issued-1");
    expect(form.get("redirect_uri")).toBe(r.callbackUrl);
    expect(form.get("resource")).toBe("https://api.openai.com/v1");
    expect(form.has("client_secret")).toBe(false);
    // The verifier matches the challenge sent to the browser.
    expect(challengeFor(form.get("code_verifier")!)).toBe(u.searchParams.get("code_challenge"));

    expect(auth.status()).toMatchObject({ state: "signed-in", email: "a@example.com", availability: "ok" });
    expect(auth.usable).toBe(true);
    expect(sink.saves).toEqual([{ name: CHATGPT_REFRESH_SECRET, value: "refresh-1" }]);
    // The record keeps the host id and the issued client id; never a token.
    const saved = readFileSync(file, "utf8");
    expect(JSON.parse(saved)).toMatchObject({ issuedClientId: "issued-1", email: "a@example.com" });
    expect(saved).not.toContain("refresh-1");
    expect(saved).not.toContain("access-1");

    // A later sign-in re-uses the issued client id, without agent_name_hint, and the same host id.
    const again = new URL((await auth.signIn({ open: false, acceptNotice: false })).authorizeUrl);
    expect(again.searchParams.get("client_id")).toBe("issued-1");
    expect(again.searchParams.has("agent_name_hint")).toBe(false);
    expect(again.searchParams.get("ext_agent_host_id")).toBe(u.searchParams.get("ext_agent_host_id"));
    auth.close();
  });

  it("refuses an ID token with another nonce, and an answer without the plan scope", async () => {
    const fake = fakeOpenAI({ nonce: () => "not-the-nonce" });
    const auth = new ChatgptAuth({ clientId: "x_client", file: null, fetch: fake.fetch });
    const r = await auth.signIn({ open: false, acceptNotice: true });
    const state = new URL(r.authorizeUrl).searchParams.get("state")!;
    expect((await callback(r.callbackUrl, { code: "c", state, client_id: "issued-1" })).status).toBe(400);
    expect(auth.status()).toMatchObject({ state: "signed-out" });
    expect(auth.status().lastError).toMatch(/nonce/);

    const noScope = fakeOpenAI({ tokenBody: () => ({ access_token: "a", refresh_token: "r", scope: "openid email", id_token: "x.y.z" }) });
    const auth2 = new ChatgptAuth({ clientId: "x_client", file: null, fetch: noScope.fetch });
    const r2 = await auth2.signIn({ open: false, acceptNotice: true });
    await callback(r2.callbackUrl, { code: "c", state: new URL(r2.authorizeUrl).searchParams.get("state")!, client_id: "issued-1" });
    expect(auth2.status().lastError).toMatch(/plan-usage permission/);
  });
});

describe("verifyIdToken", () => {
  const now = Date.now();
  const good = { iss: ISSUER, aud: "c1", exp: Math.floor(now / 1000) + 60, nonce: "n1", email: "a@b.c" };
  const check = (t: string, aud = "c1") => verifyIdToken(t, { jwks: { keys: [JWK] }, issuer: ISSUER, audience: aud, nonce: "n1", now });

  it("accepts a token signed by a published key", () => {
    expect(check(jwt(good))).toMatchObject({ ok: true });
  });

  it("refuses another key, issuer, audience, an expired token and another algorithm", () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    expect(check(jwt(good, other))).toMatchObject({ ok: false });
    expect(check(jwt({ ...good, iss: "https://evil.example" }))).toMatchObject({ ok: false });
    expect(check(jwt(good), "c2")).toMatchObject({ ok: false });
    expect(check(jwt({ ...good, exp: Math.floor(now / 1000) - 1 }))).toMatchObject({ ok: false });
    expect(check(jwt(good, privateKey, { alg: "none", kid: "k1" }))).toMatchObject({ ok: false });
    expect(check("not-a-jwt")).toMatchObject({ ok: false });
  });
});

describe("tokens", () => {
  it("refreshes near expiry with the issued client id, rotates the refresh token, one request for parallel callers", async () => {
    let t = Date.now();
    const { auth, fake, sink } = await signedIn({ now: () => t });
    expect(await auth.accessToken()).toBe("access-1");
    t += 3600_000;
    const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()]);
    expect(a).toBe("access-r1");
    expect(b).toBe("access-r1");
    const refreshes = fake.calls.filter((c) => c.body.includes("grant_type=refresh_token"));
    expect(refreshes).toHaveLength(1);
    const form = new URLSearchParams(refreshes[0]!.body);
    expect(form.get("client_id")).toBe("issued-1");
    expect(form.get("refresh_token")).toBe("refresh-1");
    expect(form.get("resource")).toBe("https://api.openai.com/v1");
    expect(form.has("scope")).toBe(false);
    expect(sink.saves.at(-1)).toEqual({ name: CHATGPT_REFRESH_SECRET, value: "refresh-r1" });
  });

  it("forgets the tokens on a terminal refresh error, keeps them on a server error", async () => {
    let status = 503;
    const { auth, sink } = await signedIn({ tokenStatus: (f) => (f.get("grant_type") === "refresh_token" ? status : 200), tokenBody: (f) => (f.get("grant_type") === "refresh_token" ? { error: "refresh_token_reused" } : undefined) });
    // The sign-in went through before the failures start: only refreshes fail now.
    auth.expire();
    await expect(auth.accessToken()).rejects.toMatchObject({ code: "internal" });
    expect(auth.status().state).toBe("signed-in");
    expect(sink.saves.some((s) => s.value === null)).toBe(false);
    status = 400;
    await expect(auth.accessToken()).rejects.toMatchObject({ code: "unauthorized" });
    expect(auth.status().state).toBe("signed-out");
    expect(sink.saves.at(-1)).toEqual({ name: CHATGPT_REFRESH_SECRET, value: null });
  });

  it("uses a refresh token saved by an earlier run only while configured", async () => {
    const fake = fakeOpenAI();
    const on = new ChatgptAuth({ clientId: "x_client", file: null, secrets: new RecordingSink("saved"), fetch: fake.fetch });
    expect(on.status().state).toBe("signed-in");
    const off = new ChatgptAuth({ clientId: undefined, file: null, secrets: new RecordingSink("saved"), fetch: fake.fetch });
    expect(off.status().state).toBe("off");
  });

  it("signs out: revokes the refresh token with its hint and forgets it", async () => {
    const { auth, fake, sink } = await signedIn();
    const r = await auth.signOut();
    expect(r.revoked).toBe(true);
    const rev = fake.calls.find((c) => c.url.endsWith("/oauth/revoke"))!;
    expect(Object.fromEntries(new URLSearchParams(rev.body))).toEqual({ token: "refresh-1", token_type_hint: "refresh_token", client_id: "issued-1" });
    expect(r.state).toBe("signed-out");
    expect(sink.saves.at(-1)).toEqual({ name: CHATGPT_REFRESH_SECRET, value: null });
  });

  it("tells the person when OpenAI did not confirm the sign-out", async () => {
    const { auth } = await signedIn({ revokeStatus: 400 });
    const r = await auth.signOut();
    expect(r.revoked).toBe(false);
    expect(r.state).toBe("signed-out");
    expect(r.lastError).toMatch(/did not confirm/);
  });
});

describe("the kill switch and the IT policy", () => {
  it("the remote kill switch stops use at once, even when signed in", async () => {
    let killed = false;
    const { auth } = await signedIn({ killed: () => killed });
    expect(await auth.accessToken()).toBe("access-1");
    killed = true;
    expect(auth.usable).toBe(false);
    expect(auth.status().availability).toBe("killed");
    await expect(auth.accessToken()).rejects.toMatchObject({ code: "forbidden" });
    await expect(auth.signIn({ open: false, acceptNotice: true })).rejects.toMatchObject({ code: "forbidden" });
    killed = false;
    expect(auth.usable).toBe(true);
  });

  it("the IT policy's cloudProviders turns it off", async () => {
    let allowed = true;
    const { auth } = await signedIn({ policyAllows: () => allowed });
    allowed = false;
    expect(auth.status().availability).toBe("policy");
    await expect(auth.accessToken()).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a signed catalogue file's killSwitches entry turns it off; an unsigned one does not (rule 4)", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-cat-"));
    const k = newCatalogKeyPair();
    const keysFile = join(dir, "keys.json");
    writeFileSync(keysFile, JSON.stringify({ keys: [k.publicKey] }));
    const data = Buffer.from(JSON.stringify({ format: "t3lab-mcp-catalog", version: 1, issued: "2026-12-08", entries: [], killSwitches: ["ChatGPT-Plan"] }));
    writeFileSync(join(dir, "kill.json"), data);
    // Without a valid signature the file is refused, so nothing is killed.
    const unsigned = new McpCatalog({ tools: new ToolHost(), file: null, packages: [], catalogDir: dir, keysFile });
    expect(unsigned.killSwitched(CHATGPT_PLAN_KILL_ID)).toBe(false);
    writeFileSync(join(dir, "kill.json.sig"), signCatalog(data, k.privateKeyPem));
    const cat = new McpCatalog({ tools: new ToolHost(), file: null, packages: [], catalogDir: dir, keysFile });
    let reloaded = 0;
    cat.onReload = () => void reloaded++;
    expect(cat.killSwitched(CHATGPT_PLAN_KILL_ID)).toBe(true);
    // Lifting it: a newer file without the entry, read again.
    const lifted = Buffer.from(JSON.stringify({ format: "t3lab-mcp-catalog", version: 1, issued: "2026-12-09", entries: [] }));
    writeFileSync(join(dir, "kill.json"), lifted);
    writeFileSync(join(dir, "kill.json.sig"), signCatalog(lifted, k.privateKeyPem));
    cat.loadCatalogs();
    expect(cat.killSwitched(CHATGPT_PLAN_KILL_ID)).toBe(false);
    expect(reloaded).toBe(1);
  });
});

describe("no unattended runs (rule 6)", () => {
  it("the registry refuses background requests on the plan and lets a person's chat through", async () => {
    const reg = new ProviderRegistry();
    const tokens: ChatgptTokens = { accessToken: async () => "a", expire: () => {}, setUsageLimited: () => {}, signedOutByServer: () => {} };
    const fake = fakeOpenAI({ responses: () => sse([{ type: "response.created", response: { id: "r1" } }, { type: "response.output_text.delta", delta: "hi" }, { type: "response.completed", response: { usage: { input_tokens: 3, output_tokens: 1 } } }]) });
    reg.add({ id: "chatgpt-plan", kind: "chatgpt-plan", label: "Your ChatGPT plan", credential: "keychain", where: "cloud" }, new ChatgptPlanAdapter({ tokens, fetchImpl: fake.fetch }));
    reg.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter({ chunkDelayMs: 0 }));
    const req = { model: "plan-model", messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] }] };
    const bg = await collect(reg.chat("chatgpt-plan", req, "background"));
    expect(bg).toEqual([{ type: "error", code: "unattended_refused", message: CHATGPT_UNATTENDED_MESSAGE, retryable: false }]);
    expect(fake.calls).toEqual([]);
    const chat = await collect(reg.chat("chatgpt-plan", req, "chat"));
    expect(chat.map((e) => e.type)).toEqual(["start", "text_delta", "usage", "finish"]);
    // Other accounts are not touched by the rule.
    expect((await collect(reg.chat("mock", req, "background"))).some((e) => e.type === "error")).toBe(false);
  });
});

describe("the Responses adapter", () => {
  const tokens = (o: Partial<ChatgptTokens> = {}): ChatgptTokens & { limited: boolean[] } => {
    const limited: boolean[] = [];
    return { accessToken: async () => "tok", expire: () => {}, setUsageLimited: (on) => void limited.push(on), signedOutByServer: () => {}, limited, ...o };
  };

  it("sends only what the plan flow allows: store false, stream true, instructions, function tools", () => {
    const body = responsesBody({
      model: "m",
      messages: [
        { role: "system", parts: [{ type: "text", text: "Be brief." }] },
        { role: "user", parts: [{ type: "text", text: "Q" }, { type: "image", mediaType: "image/png", data: "AAA" }] },
        { role: "assistant", parts: [{ type: "text", text: "Calling" }, { type: "reasoning", text: "x" }, { type: "tool_call", id: "c1", name: "t", args: { a: 1 } }] },
        { role: "tool", parts: [{ type: "tool_result", callId: "c1", content: [{ type: "text", text: "42" }] }] },
      ],
      tools: [{ name: "t", description: "d", inputSchema: { type: "object" } }],
      maxOutputTokens: 100,
    });
    expect(body).toMatchObject({ model: "m", instructions: "Be brief.", store: false, stream: true, tool_choice: "auto", max_output_tokens: 100 });
    for (const k of ["temperature", "top_p", "previous_response_id", "metadata", "user", "background", "conversation", "truncation"]) expect(body).not.toHaveProperty(k);
    expect(body.tools).toEqual([{ type: "function", name: "t", description: "d", parameters: { type: "object" }, strict: false }]);
    expect(toResponsesInput([{ role: "system", parts: [{ type: "text", text: "s" }] }]).input).toEqual([]);
    expect(body.input).toEqual([
      { role: "user", content: [{ type: "input_text", text: "Q" }, { type: "input_image", image_url: "data:image/png;base64,AAA" }] },
      { role: "assistant", content: [{ type: "output_text", text: "Calling" }] },
      { type: "function_call", call_id: "c1", name: "t", arguments: '{"a":1}' },
      { type: "function_call_output", call_id: "c1", output: "42" },
    ]);
  });

  it("lists the account's models at run time with the token", async () => {
    const fake = fakeOpenAI({ models: { models: [{ slug: "x1", display_name: "X one", visibility: "list" }, { slug: "x2", visibility: "hide" }] } });
    const models = await new ChatgptPlanAdapter({ tokens: tokens(), fetchImpl: fake.fetch }).listModels();
    expect(models.map((m) => [m.id, m.displayName])).toEqual([["x1", "X one"]]);
    expect(fake.calls[0]!.headers.authorization).toBe("Bearer tok");
  });

  it("streams text and a function call; success only after response.completed", async () => {
    const fake = fakeOpenAI({
      responses: () => sse([
        { type: "response.created", response: { id: "r1" } },
        { type: "response.output_item.added", item: { type: "function_call", id: "fc1", call_id: "call1", name: "look", arguments: "" } },
        { type: "response.function_call_arguments.delta", item_id: "fc1", delta: '{"q":' },
        { type: "response.function_call_arguments.delta", item_id: "fc1", delta: '"x"}' },
        { type: "response.output_item.done", item: { type: "function_call", id: "fc1", call_id: "call1", name: "look", arguments: '{"q":"x"}' } },
        { type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 5, input_tokens_details: { cached_tokens: 2 } } } },
      ]),
    });
    const evs = await collect(new ChatgptPlanAdapter({ tokens: tokens(), fetchImpl: fake.fetch }).chat({ model: "m", messages: [] }));
    expect(evs).toEqual([
      { type: "start", responseId: "r1" },
      { type: "tool_call_start", id: "call1", name: "look" },
      { type: "tool_call_delta", id: "call1", argsJsonDelta: '{"q":' },
      { type: "tool_call_delta", id: "call1", argsJsonDelta: '"x"}' },
      { type: "tool_call_end", id: "call1", args: { q: "x" } },
      { type: "usage", inputTokens: 10, outputTokens: 5, cachedTokens: 2 },
      { type: "finish", reason: "tool_calls" },
    ]);
    const sent = JSON.parse(fake.calls[0]!.body) as Record<string, unknown>;
    expect(sent.store).toBe(false);
    expect(sent.stream).toBe(true);

    const cut = fakeOpenAI({ responses: () => sse([{ type: "response.output_text.delta", delta: "par" }]) });
    const cutEvs = await collect(new ChatgptPlanAdapter({ tokens: tokens(), fetchImpl: cut.fetch }).chat({ model: "m", messages: [] }));
    expect(cutEvs.at(-1)).toMatchObject({ type: "error", code: "stream_cut" });
  });

  it("does not retry a usage limit and marks it for 'Manage usage'", async () => {
    const t = tokens();
    const limit = fakeOpenAI({ responses: () => new Response(JSON.stringify({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } }), { status: 429 }) });
    const evs = await collect(new ChatgptPlanAdapter({ tokens: t, fetchImpl: limit.fetch }).chat({ model: "m", messages: [] }));
    expect(evs).toEqual([expect.objectContaining({ type: "error", code: "usage_limit", retryable: false })]);
    expect(t.limited).toEqual([true]);
    const failed = fakeOpenAI({ responses: () => sse([{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_unavailable", message: "x" } } }]) });
    expect((await collect(new ChatgptPlanAdapter({ tokens: t, fetchImpl: failed.fetch }).chat({ model: "m", messages: [] })))[0]).toMatchObject({ code: "usage_limit" });
  });

  it("refreshes once on a 401 and sends again", async () => {
    let expired = 0;
    let n = 0;
    const t = tokens({ accessToken: async () => `tok${n++}`, expire: () => void expired++ });
    const fake = fakeOpenAI({ responses: (i) => (i === 1 ? new Response("{}", { status: 401 }) : sse([{ type: "response.completed", response: {} }])) });
    const evs = await collect(new ChatgptPlanAdapter({ tokens: t, fetchImpl: fake.fetch }).chat({ model: "m", messages: [] }));
    expect(evs).toEqual([{ type: "finish", reason: "stop" }]);
    expect(expired).toBe(1);
    expect(fake.calls.map((c) => c.headers.authorization)).toEqual(["Bearer tok0", "Bearer tok1"]);
  });
});
