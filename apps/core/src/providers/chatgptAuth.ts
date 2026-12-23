/**
 * "Sign in with ChatGPT" (roadmap T50, F.12): OpenAI's official OAuth flow with PKCE for an
 * open-source client, run by the Core. This is the one documented exception to rule 1 of
 * docs/architecture.md 4.3 B, for this vendor only. Rules 4 (remote kill switch), 5 (the notice)
 * and 6 (no unattended runs) apply; the IT policy's `cloudProviders` list covers the account.
 *
 * SWITCHED OFF until a client id is configured (QX4). Without one: no listener, no call to OpenAI,
 * no account, and every RPC except status is refused.
 *
 * Tokens: the access token lives in memory only. The rotating refresh token goes to the OS
 * keychain through the Shell (T3_SECRET_SET, secrets.rs CORE_WRITABLE), like the APS one. The
 * non-secret record (host id, issued client id, e-mail, when the notice was accepted) is
 * chatgpt-plan.json in the data folder.
 */
import { createPublicKey, randomBytes, randomUUID, verify as verifySignature, type JsonWebKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import {
  CHATGPT_API_BASE,
  CHATGPT_CALLBACK_PATH,
  CHATGPT_DEFAULT_EXPIRES_IN,
  CHATGPT_DISCOVERY_PATH,
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_ID_TOKEN_ALGS,
  CHATGPT_ISSUER,
  CHATGPT_PLAN_SCOPE,
  CHATGPT_REFRESH_SECRET,
  CHATGPT_TOKEN_PATH,
  CHATGPT_USAGE_URL,
  chatgptAuthorizeUrl,
  chatgptAvailability,
  chatgptCallbackUrl,
  classifyChatgptTokenError,
  type ChatgptAvailability,
  type ChatgptPlanStatus,
  type RpcError,
} from "@t3lab/protocol";
import { challengeFor, makeState, makeVerifier, sameState } from "../aps/pkce.js";
import { openInBrowser } from "../aps/auth.js";
import { memorySink, type SecretSink } from "../aps/secretSink.js";

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
/** The access token counts as expired this long before its real end. */
const EXPIRY_MARGIN_MS = 60_000;

export class ChatgptError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface ChatgptAuthOptions {
  /** The configured client id (env or chatgpt-client.json); undefined keeps the feature off. */
  clientId: string | undefined;
  /** chatgpt-plan.json; null keeps the record in memory (tests). */
  file: string | null;
  secrets?: SecretSink;
  /** The remote kill switch (a signed catalogue file names CHATGPT_PLAN_KILL_ID). */
  killed?: () => boolean;
  /** The IT policy's cloudProviders check for this account. */
  policyAllows?: () => boolean;
  /** Tests point these at a fake server. */
  issuer?: string;
  fetch?: typeof fetch;
  openUrl?: (url: string) => boolean;
  /** Called after each change (signed in, out, error, kill switch). */
  onChange?: () => void;
  timeoutMs?: number;
  now?: () => number;
}

/** The record kept in chatgpt-plan.json. No secret in it. */
interface Saved {
  /** Docs: a stable, opaque `ext_agent_host_id` per host, chosen before the first sign-in (UUIDv4 with `urn:uuid:`). */
  hostId?: string;
  /** The `client_id` OpenAI issued at registration (bound to the user and workspace), reused on later sign-ins. */
  issuedClientId?: string;
  email?: string;
  subject?: string;
  scopes?: string[];
  noticeAcceptedAt?: string;
}

interface Flow {
  verifier: string;
  state: string;
  nonce: string;
  clientId: string;
  server: Server;
  timer: NodeJS.Timeout;
  port: number;
}

interface Tokens {
  access?: string;
  expiresAt?: number;
  refresh?: string;
}

interface Discovery {
  jwks_uri?: string;
  revocation_endpoint?: string;
}

/** Splits a compact JWT; undefined when it is not one. */
function jwtParts(token: string): { header: Record<string, unknown>; payload: Record<string, unknown>; signed: Buffer; signature: Buffer } | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    return {
      header: JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")) as Record<string, unknown>,
      payload: JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Record<string, unknown>,
      signed: Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"),
      signature: Buffer.from(parts[2]!, "base64url"),
    };
  } catch {
    return undefined;
  }
}

/**
 * Checks an ID token as the sign-in page says: the signature against OpenAI's JWKS, the issuer,
 * the audience (the issued client id), the expiry and the saved nonce. Returns the claims, or a
 * reason. Pure apart from the crypto.
 */
export function verifyIdToken(token: string, o: { jwks: { keys?: unknown[] }; issuer: string; audience: string; nonce: string; now: number }): { ok: true; claims: Record<string, unknown> } | { ok: false; reason: string } {
  const jwt = jwtParts(token);
  if (!jwt) return { ok: false, reason: "the ID token is not a JWT" };
  const alg = jwt.header.alg;
  if (typeof alg !== "string" || !(CHATGPT_ID_TOKEN_ALGS as readonly string[]).includes(alg)) return { ok: false, reason: `the ID token is signed with ${String(alg)}, which is not accepted` };
  const kid = jwt.header.kid;
  const keys = (o.jwks.keys ?? []).filter((k): k is JsonWebKey & { kid?: string } => !!k && typeof k === "object" && (k as { kty?: unknown }).kty === "RSA");
  const candidates = typeof kid === "string" ? keys.filter((k) => k.kid === kid) : keys;
  const good = candidates.some((k) => {
    try {
      return verifySignature("RSA-SHA256", jwt.signed, createPublicKey({ key: k, format: "jwk" }), jwt.signature);
    } catch {
      return false;
    }
  });
  if (!good) return { ok: false, reason: "the ID token's signature does not match OpenAI's published keys" };
  const c = jwt.payload;
  if (c.iss !== o.issuer) return { ok: false, reason: "the ID token is from another issuer" };
  const aud = c.aud;
  if (!(aud === o.audience || (Array.isArray(aud) && aud.includes(o.audience)))) return { ok: false, reason: "the ID token is for another client" };
  if (typeof c.exp !== "number" || c.exp * 1000 <= o.now) return { ok: false, reason: "the ID token has expired" };
  if (typeof c.nonce !== "string" || !sameState(c.nonce, o.nonce)) return { ok: false, reason: "the ID token's nonce does not match this sign-in" };
  return { ok: true, claims: c };
}

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{background:#0E0E10;color:#ECECEF;font:13px/1.45 Inter,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}main{max-width:420px}h1{font:600 20px 'Barlow Condensed',sans-serif}p{color:#A1A1AA}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

const esc = (s: string) => s.replace(/[<>&"]/g, "");

/** The plan's sign-in, tokens and switches. One per Core. */
export class ChatgptAuth {
  private readonly issuer: string;
  private readonly secrets: SecretSink;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;
  private saved: Saved = {};
  private tokens: Tokens = {};
  private flow?: Flow;
  private refreshing?: Promise<string>;
  private discovery?: Discovery;
  private lastError?: string;
  private usageLimited = false;

  constructor(private readonly o: ChatgptAuthOptions) {
    this.issuer = (o.issuer ?? CHATGPT_ISSUER).replace(/\/+$/, "");
    this.secrets = o.secrets ?? memorySink();
    this.doFetch = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
    this.load();
    // A saved refresh token is only read while the feature is configured: off means off.
    if (o.clientId) {
      const refresh = this.secrets.initial(CHATGPT_REFRESH_SECRET);
      if (refresh) this.tokens.refresh = refresh;
    }
  }

  private load(): void {
    if (!this.o.file || !existsSync(this.o.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.o.file, "utf8")) as Saved;
      this.saved = {
        ...(typeof j.hostId === "string" ? { hostId: j.hostId } : {}),
        ...(typeof j.issuedClientId === "string" ? { issuedClientId: j.issuedClientId } : {}),
        ...(typeof j.email === "string" ? { email: j.email } : {}),
        ...(typeof j.subject === "string" ? { subject: j.subject } : {}),
        ...(Array.isArray(j.scopes) ? { scopes: j.scopes.filter((x): x is string => typeof x === "string") } : {}),
        ...(typeof j.noticeAcceptedAt === "string" ? { noticeAcceptedAt: j.noticeAcceptedAt } : {}),
      };
    } catch (err) {
      this.lastError = `chatgpt-plan.json was not read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private persist(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    writeFileSync(this.o.file, JSON.stringify(this.saved, null, 2));
  }

  availability(): ChatgptAvailability {
    return chatgptAvailability({ clientId: this.o.clientId, killed: this.o.killed?.() ?? false, policyAllows: this.o.policyAllows?.() ?? true });
  }

  /** On, configured, allowed and signed in: the provider account exists. */
  get usable(): boolean {
    return this.availability() === "ok" && !!(this.tokens.access || this.tokens.refresh);
  }

  status(): ChatgptPlanStatus {
    const availability = this.availability();
    const signedIn = !!(this.tokens.access || this.tokens.refresh);
    const state: ChatgptPlanStatus["state"] = availability === "no-client" ? "off" : this.flow ? "signing-in" : signedIn ? "signed-in" : "signed-out";
    // With no client id, nothing about an earlier sign-in is shown either.
    if (availability === "no-client") return { availability, state, noticeAccepted: false, persistence: this.secrets.persistence, usageUrl: CHATGPT_USAGE_URL };
    return {
      availability,
      state,
      ...(signedIn && this.saved.email ? { email: this.saved.email } : {}),
      noticeAccepted: !!this.saved.noticeAcceptedAt,
      persistence: this.secrets.persistence,
      ...(this.tokens.access && this.tokens.expiresAt ? { expiresAt: new Date(this.tokens.expiresAt).toISOString() } : {}),
      ...(this.usageLimited ? { usageLimited: true } : {}),
      usageUrl: CHATGPT_USAGE_URL,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  /** Throws the reason the plan cannot be used now. */
  private assertAvailable(): void {
    const a = this.availability();
    if (a === "no-client") throw new ChatgptError("bad_request", "Sign in with ChatGPT is off in this build: no OpenAI client id is configured.");
    if (a === "killed") throw new ChatgptError("forbidden", "Sign in with ChatGPT is turned off for now by T3Lab (remote switch). Use an API key account.");
    if (a === "policy") throw new ChatgptError("forbidden", "Turned off by your organization's policy.");
  }

  /** The host id, made once and kept (docs: choose and persist it before the first sign-in). */
  private hostId(): string {
    if (!this.saved.hostId) {
      this.saved.hostId = `urn:uuid:${randomUUID()}`;
      this.persist();
    }
    return this.saved.hostId;
  }

  private async fetchJson(url: string, init?: RequestInit): Promise<{ status: number | "network"; body: unknown; ok: boolean }> {
    try {
      const res = await this.doFetch(url, init);
      const text = await res.text();
      let body: unknown = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        body = { error: text.slice(0, 300) };
      }
      return { status: res.status, body, ok: res.ok };
    } catch {
      return { status: "network", body: {}, ok: false };
    }
  }

  private async getDiscovery(): Promise<Discovery> {
    if (this.discovery) return this.discovery;
    const r = await this.fetchJson(`${this.issuer}${CHATGPT_DISCOVERY_PATH}`, { headers: { accept: "application/json" } });
    if (!r.ok) throw new ChatgptError("internal", `OpenAI's sign-in configuration could not be read (${r.status === "network" ? "network" : `HTTP ${r.status}`}).`);
    this.discovery = r.body as Discovery;
    return this.discovery;
  }

  /**
   * Starts a sign-in. The loopback listener on 127.0.0.1 opens first, on a free port (docs: only
   * the port may vary), so the redirect cannot arrive before it listens.
   */
  async signIn(o: { open: boolean; acceptNotice: boolean; newAccount?: boolean }): Promise<{ authorizeUrl: string; callbackUrl: string; opened: boolean }> {
    this.assertAvailable();
    if (!this.saved.noticeAcceptedAt && !o.acceptNotice) throw new ChatgptError("bad_request", "Read the notice and accept it before you sign in with ChatGPT.");
    if (o.acceptNotice && !this.saved.noticeAcceptedAt) {
      this.saved.noticeAcceptedAt = new Date(this.now()).toISOString();
      this.persist();
    }
    this.endFlow();
    const hostId = this.hostId();
    const register = o.newAccount || !this.saved.issuedClientId;
    // A first registration sends the configured id (for an open-source client that is dynamic_agent_client); later ones the issued id.
    const clientId = register ? this.o.clientId! : this.saved.issuedClientId!;
    const verifier = makeVerifier();
    const state = makeState();
    const nonce = randomBytes(24).toString("base64url");
    const server = createServer((req, res) => void this.onCallback(req.url ?? "/", req.headers.host ?? "", res).catch(() => res.writeHead(500).end()));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    const timer = setTimeout(() => {
      this.lastError = "The sign-in timed out. Press Sign in with ChatGPT again.";
      this.endFlow();
      this.o.onChange?.();
    }, this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    timer.unref();
    this.flow = { verifier, state, nonce, clientId, server, timer, port };
    this.lastError = undefined;
    const redirectUri = chatgptCallbackUrl(port);
    const authorizeUrl = chatgptAuthorizeUrl({ clientId, register, hostId, redirectUri, state, nonce, codeChallenge: challengeFor(verifier) }, this.issuer);
    const opened = o.open ? (this.o.openUrl ?? openInBrowser)(authorizeUrl) : false;
    this.o.onChange?.();
    return { authorizeUrl, callbackUrl: redirectUri, opened };
  }

  cancelSignIn(): ChatgptPlanStatus {
    this.endFlow();
    return this.status();
  }

  private endFlow(): void {
    const f = this.flow;
    if (!f) return;
    this.flow = undefined;
    clearTimeout(f.timer);
    f.server.close();
    f.server.closeAllConnections?.();
  }

  private endFlowKeepingResponse(f: Flow): void {
    if (this.flow !== f) return;
    this.flow = undefined;
    clearTimeout(f.timer);
    f.server.close();
  }

  private async onCallback(rawUrl: string, host: string, res: ServerResponse): Promise<void> {
    const f = this.flow;
    const send = (code: number, title: string, text: string) =>
      void res.writeHead(code, { connection: "close", "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" }).end(page(title, text));
    const url = new URL(rawUrl, "http://127.0.0.1");
    if (!f || url.pathname !== CHATGPT_CALLBACK_PATH) return send(404, "Not found", "No sign-in is waiting.");
    // Only the browser coming back to the exact callback address (stops DNS rebinding).
    if (host !== `127.0.0.1:${f.port}`) return send(421, "Wrong address", "This address is not the callback.");
    // Docs: validate state on return. A wrong one is not our sign-in: refuse it and keep waiting.
    if (!sameState(url.searchParams.get("state") ?? "", f.state)) return send(400, "Sign-in not accepted", "The answer did not match the sign-in this app started. Close this tab and press Sign in with ChatGPT again in T3Lab Harness.");
    const error = url.searchParams.get("error");
    if (error) {
      this.lastError = `ChatGPT did not sign you in: ${url.searchParams.get("error_description") ?? error}`;
      this.endFlowKeepingResponse(f);
      this.o.onChange?.();
      return send(400, "Not signed in", esc(this.lastError));
    }
    const code = url.searchParams.get("code");
    if (!code) return send(400, "Sign-in not accepted", "OpenAI sent no code.");
    // Docs: a new registration comes back with the issued client_id; a re-authorization keeps the one sent.
    const issued = url.searchParams.get("client_id") || f.clientId;
    this.endFlowKeepingResponse(f);
    try {
      if (issued === CHATGPT_DYNAMIC_CLIENT_ID) throw new ChatgptError("internal", "OpenAI did not issue a client id for this registration.");
      await this.exchangeCode({ code, verifier: f.verifier, nonce: f.nonce, redirectUri: chatgptCallbackUrl(f.port), clientId: issued });
      send(200, "Signed in with ChatGPT", "You can close this tab and go back to T3Lab Harness.");
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      send(400, "Not signed in", esc(this.lastError));
    } finally {
      this.o.onChange?.();
    }
  }

  private async exchangeCode(p: { code: string; verifier: string; nonce: string; redirectUri: string; clientId: string }): Promise<void> {
    // Docs: form-encoded authorization_code grant with the issued client id, the verifier, the same redirect_uri and resource. No client secret.
    const body = new URLSearchParams({ grant_type: "authorization_code", client_id: p.clientId, code: p.code, code_verifier: p.verifier, redirect_uri: p.redirectUri, resource: CHATGPT_API_BASE });
    const r = await this.fetchJson(`${this.issuer}${CHATGPT_TOKEN_PATH}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString() });
    const j = r.body as { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
    // Docs: on invalid_grant discard the code and start a fresh authorization.
    if (!r.ok || !j.access_token) throw new ChatgptError("unauthorized", `OpenAI refused the sign-in: ${j.error_description ?? j.error ?? (r.status === "network" ? "network error" : `HTTP ${r.status}`)}. Press Sign in with ChatGPT again.`);
    if (!j.id_token) throw new ChatgptError("unauthorized", "OpenAI sent no ID token, so the account could not be checked.");
    const scopes = (j.scope ?? "").split(/\s+/).filter(Boolean);
    if (!scopes.includes(CHATGPT_PLAN_SCOPE)) throw new ChatgptError("unauthorized", "The plan-usage permission was not granted, so this account cannot use its ChatGPT plan here. Sign in again and allow it.");
    const d = await this.getDiscovery();
    if (!d.jwks_uri) throw new ChatgptError("internal", "OpenAI's sign-in configuration names no signing keys.");
    const keys = await this.fetchJson(d.jwks_uri, { headers: { accept: "application/json" } });
    if (!keys.ok) throw new ChatgptError("internal", "OpenAI's signing keys could not be read.");
    const v = verifyIdToken(j.id_token, { jwks: keys.body as { keys?: unknown[] }, issuer: this.issuer, audience: p.clientId, nonce: p.nonce, now: this.now() });
    if (!v.ok) throw new ChatgptError("unauthorized", `The sign-in was not accepted: ${v.reason}.`);
    this.saved = {
      ...this.saved,
      issuedClientId: p.clientId,
      ...(typeof v.claims.email === "string" ? { email: v.claims.email } : {}),
      ...(typeof v.claims.sub === "string" ? { subject: v.claims.sub } : {}),
      scopes,
    };
    this.persist();
    this.setTokens(j.access_token, j.expires_in, j.refresh_token);
    this.usageLimited = false;
    this.lastError = undefined;
  }

  /** Docs: replace the access token, expiry, scopes and the rotating refresh token together. */
  private setTokens(access: string, expiresIn: number | undefined, refresh: string | undefined): void {
    this.tokens = { access, expiresAt: this.now() + (expiresIn ?? CHATGPT_DEFAULT_EXPIRES_IN) * 1000, refresh: refresh ?? this.tokens.refresh };
    if (refresh) this.secrets.save(CHATGPT_REFRESH_SECRET, refresh);
  }

  /**
   * A valid access token for one inference request, refreshed when needed. Refused while the
   * feature is off, killed or not allowed by policy, even with tokens in memory.
   */
  async accessToken(): Promise<string> {
    this.assertAvailable();
    const t = this.tokens;
    if (t.access && t.expiresAt && t.expiresAt - EXPIRY_MARGIN_MS > this.now()) return t.access;
    if (!t.refresh) throw new ChatgptError("unauthorized", "Not signed in with ChatGPT. Sign in in Connections → AI services → Providers and apps.");
    return this.refresh();
  }

  /** One refresh at a time (docs: serialize refreshes so a rotating token is not raced). */
  refresh(): Promise<string> {
    this.refreshing ??= (async () => {
      this.assertAvailable();
      const refresh = this.tokens.refresh;
      const clientId = this.saved.issuedClientId;
      if (!refresh || !clientId) throw new ChatgptError("unauthorized", "Not signed in with ChatGPT. Sign in in Connections → AI services → Providers and apps.");
      // Docs: grant_type=refresh_token, the issued client id, the refresh token and resource; omit scope to keep the grant.
      const body = new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: refresh, resource: CHATGPT_API_BASE });
      const r = await this.fetchJson(`${this.issuer}${CHATGPT_TOKEN_PATH}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString() });
      const j = r.body as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (r.ok && j.access_token) {
        this.setTokens(j.access_token, j.expires_in, j.refresh_token);
        this.lastError = undefined;
        return j.access_token;
      }
      const kind = classifyChatgptTokenError(r.status, r.body);
      if (kind === "reauth") {
        this.forgetTokens();
        this.lastError = "Your ChatGPT sign-in has ended. Sign in again.";
        this.o.onChange?.();
        throw new ChatgptError("unauthorized", this.lastError);
      }
      if (kind === "client") {
        this.lastError = "OpenAI does not accept this app's client id. The owner must check the configured client id.";
        this.o.onChange?.();
        throw new ChatgptError("unauthorized", this.lastError);
      }
      // A network failure or a server error: keep the credentials and try again later.
      throw new ChatgptError("internal", `OpenAI could not renew the sign-in (${r.status === "network" ? "network error" : `HTTP ${r.status}`}). Try again.`);
    })().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /** The access token was refused (HTTP 401): the next call refreshes. */
  expire(): void {
    this.tokens.access = undefined;
    this.tokens.expiresAt = undefined;
  }

  /** A usage-limit answer came back (the UI shows "Manage usage"); cleared by the next success. */
  setUsageLimited(on: boolean): void {
    if (this.usageLimited === on) return;
    this.usageLimited = on;
    this.o.onChange?.();
  }

  /** The inference request was refused as a terminal identity failure (subscription_sharing_invalid_user): sign in again. */
  signedOutByServer(reason: string): void {
    this.forgetTokens();
    this.lastError = reason;
    this.o.onChange?.();
  }

  private forgetTokens(): void {
    const had = !!this.tokens.refresh;
    this.tokens = {};
    if (had) this.secrets.save(CHATGPT_REFRESH_SECRET, null);
  }

  /**
   * Docs (profiles-and-sessions): POST the refresh token to the discovery's revocation_endpoint with
   * token_type_hint=refresh_token and the issued client id; an empty 200 is success. If revocation is
   * not confirmed, the tokens are still cleared here and the person is told.
   */
  async signOut(): Promise<ChatgptPlanStatus & { revoked: boolean }> {
    this.endFlow();
    const refresh = this.tokens.refresh;
    const clientId = this.saved.issuedClientId;
    let revoked = !refresh;
    // With the feature off (or killed), nothing is sent to OpenAI: the tokens are only forgotten.
    if (refresh && clientId && this.availability() !== "no-client") {
      try {
        const d = await this.getDiscovery();
        if (d.revocation_endpoint) {
          for (let i = 0; i < 2 && !revoked; i++) {
            const r = await this.fetchJson(d.revocation_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refresh, token_type_hint: "refresh_token", client_id: clientId }).toString() });
            revoked = r.status === 200;
            if (typeof r.status === "number" && r.status < 500) break;
          }
        }
      } catch {
        revoked = false;
      }
    }
    this.forgetTokens();
    this.secrets.save(CHATGPT_REFRESH_SECRET, null);
    this.usageLimited = false;
    this.lastError = revoked ? undefined : "Signed out here. OpenAI did not confirm the sign-out: you can disconnect T3Lab Harness in ChatGPT Settings.";
    this.o.onChange?.();
    return { ...this.status(), revoked };
  }

  close(): void {
    this.endFlow();
  }
}
