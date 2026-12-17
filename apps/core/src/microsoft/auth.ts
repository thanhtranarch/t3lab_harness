import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import {
  MS_AUTHORITY, MS_BASE_SCOPES, MS_DEFAULT_TENANT, MS_OUTLOOK_SCOPES, MS_REFRESH_SECRET, shortScope,
  type MicrosoftAccount, type MicrosoftCallRecord, type MicrosoftStatus, type MsExtraScope, type RpcError,
} from "@t3lab/protocol";
import { openInBrowser } from "../aps/auth.js";
import { challengeFor, makeState, makeVerifier, sameState } from "../aps/pkce.js";
import { memorySink, type SecretSink } from "../aps/secretSink.js";

/** How long the loopback redirect waits for the browser. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
/** The access token counts as expired this long before its real end. */
const EXPIRY_MARGIN_MS = 60_000;
const MAX_CALLS = 100;
/** The registered redirect URI: Entra's "Mobile and desktop applications" platform ignores the port of http://localhost. */
export const MS_REDIRECT_BASE = "http://localhost";

export class MicrosoftError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface MicrosoftAuthOptions {
  /** microsoft.json (client id, tenant, the account's name and ids, granted scopes; no secrets); null keeps them in memory (tests). */
  file: string | null;
  /** login.microsoftonline.com; tests point it at a fake authority. */
  authority?: string;
  secrets?: SecretSink;
  openUrl?: (url: string) => boolean;
  fetch?: typeof fetch;
  onChange?: () => void;
  timeoutMs?: number;
  now?: () => number;
}

interface Tokens {
  access?: string;
  expiresAt?: number;
  refresh?: string;
}

interface Flow {
  verifier: string;
  state: string;
  server: Server;
  timer: NodeJS.Timeout;
  port: number;
  scopes: string[];
}

interface Saved {
  clientId?: string;
  tenant?: string;
  phonePairing?: boolean;
  account?: MicrosoftAccount;
  grantedScopes?: string[];
}

/** What a device-code poll found (BA45). The phone's tokens are never returned: only who signed in. */
export type DeviceCodePoll = { status: "pending" } | { status: "slow_down" } | { status: "ok"; account: MicrosoftAccount } | { status: "refused"; error: string };

export interface DeviceCodeStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{background:#0E0E10;color:#ECECEF;font:13px/1.45 Inter,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}main{max-width:420px}h1{font:600 20px 'Barlow Condensed',sans-serif}p{color:#A1A1AA}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

/**
 * The claims of an id_token, read WITHOUT checking its signature. This is acceptable here only
 * because every id_token this class reads comes straight from Microsoft's token endpoint over TLS,
 * in the answer to a request the Core made itself (OpenID Connect Core 3.1.3.7: the TLS server
 * validation may be used instead of the signature for tokens from the token endpoint). Never call
 * it on a token that came from a browser, a phone or any other party.
 */
export function idTokenClaims(idToken: string | undefined): Record<string, unknown> | undefined {
  const part = idToken?.split(".")[1];
  if (!part) return undefined;
  try {
    const v = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The account in an id_token from the token endpoint (see idTokenClaims), or undefined without tid and oid. */
export function accountFrom(idToken: string | undefined): MicrosoftAccount | undefined {
  const c = idTokenClaims(idToken);
  const str = (k: string) => (typeof c?.[k] === "string" && (c[k] as string).trim() ? (c[k] as string).trim().slice(0, 200) : undefined);
  const tenantId = str("tid");
  const objectId = str("oid");
  if (!tenantId || !objectId) return undefined;
  const name = str("name");
  const username = str("preferred_username");
  return { tenantId, objectId, ...(name ? { name } : {}), ...(username ? { username } : {}) };
}

/** Entra's error_description is several lines with trace ids: the first line is enough. */
const firstLine = (s: string) => s.split(/\r?\n/)[0]!.replace(/\s*Trace ID:.*$/i, "").slice(0, 300);

const ORDER = [...MS_BASE_SCOPES, ...MS_OUTLOOK_SCOPES] as readonly string[];
const sortScopes = (list: Iterable<string>) => [...new Set(list)].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

/**
 * Microsoft 365 sign-in (card BA12): OAuth 2.0 authorization code with PKCE for a public client (an
 * Entra app registered by the user's IT with the "Mobile and desktop applications" platform and the
 * redirect URI http://localhost; no client secret). The redirect is a loopback listener on 127.0.0.1
 * on a free port, open only while a sign-in waits (RFC 8252 7.3). The refresh token is kept through
 * the Shell's keychain (T3_MS_REFRESH_TOKEN); the access token in memory only.
 *
 * Scopes are asked for step by step: openid profile offline_access User.Read first; Mail.Read and
 * Calendars.Read only when the user turns the Outlook source on (a new sign-in with the extra scopes).
 */
export class MicrosoftAuth {
  readonly authority: string;
  private clientId?: string;
  private tenant = MS_DEFAULT_TENANT;
  private phonePairing = false;
  private account?: MicrosoftAccount;
  private granted: string[] = [];
  private tokens: Tokens = {};
  private flow?: Flow;
  private refreshing?: Promise<string>;
  private lastError?: string;
  private notice?: string;
  private readonly calls: MicrosoftCallRecord[] = [];
  private readonly secrets: SecretSink;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly o: MicrosoftAuthOptions) {
    this.authority = (o.authority ?? MS_AUTHORITY).replace(/\/+$/, "");
    this.secrets = o.secrets ?? memorySink();
    this.doFetch = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
    const saved = this.secrets.initial(MS_REFRESH_SECRET);
    if (saved) this.tokens.refresh = saved;
    this.load();
  }

  private load(): void {
    if (!this.o.file || !existsSync(this.o.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.o.file, "utf8")) as Saved;
      if (typeof j.clientId === "string") this.clientId = j.clientId;
      if (typeof j.tenant === "string" && j.tenant) this.tenant = j.tenant;
      this.phonePairing = j.phonePairing === true;
      // Who signed in is kept only while the sign-in itself is (the refresh token in the keychain).
      if (this.tokens.refresh && j.account && typeof j.account.tenantId === "string" && typeof j.account.objectId === "string") {
        this.account = j.account;
        this.granted = Array.isArray(j.grantedScopes) ? j.grantedScopes.filter((s): s is string => typeof s === "string") : [];
      }
    } catch (err) {
      this.lastError = `microsoft.json was not read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private persist(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const saved: Saved = { clientId: this.clientId, tenant: this.tenant, phonePairing: this.phonePairing, ...(this.account ? { account: this.account, grantedScopes: this.granted } : {}) };
    writeFileSync(this.o.file, JSON.stringify(saved, null, 2));
  }

  private changed(): void {
    this.o.onChange?.();
    for (const l of this.listeners) l();
  }

  /** Called when the sign-in state changes (signed in, out, refused). */
  watch(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  get signedIn(): boolean {
    return !!(this.tokens.access || this.tokens.refresh);
  }

  /** The account of this PC's sign-in, when signed in. */
  signedInAccount(): MicrosoftAccount | undefined {
    return this.signedIn ? this.account : undefined;
  }

  get pairingAllowed(): boolean {
    return this.phonePairing;
  }

  get applicationId(): string | undefined {
    return this.clientId;
  }

  /** True when Microsoft granted every one of these scopes. */
  hasScopes(scopes: readonly string[]): boolean {
    return scopes.every((s) => this.granted.includes(s));
  }

  status(): MicrosoftStatus {
    const state = !this.clientId ? "no-client" : this.flow ? "signing-in" : this.signedIn ? "signed-in" : "signed-out";
    return {
      ...(this.clientId ? { clientId: this.clientId } : {}),
      tenant: this.tenant,
      redirectUri: MS_REDIRECT_BASE,
      state,
      ...(this.signedIn && this.account ? { account: { ...this.account } } : {}),
      grantedScopes: this.signedIn ? [...this.granted] : [],
      persistence: this.secrets.persistence,
      ...(this.tokens.refresh && !this.tokens.access ? { savedSignIn: true } : {}),
      phonePairing: this.phonePairing,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(this.notice ? { notice: this.notice } : {}),
      calls: [...this.calls].reverse(),
    };
  }

  setClient(clientId: string, tenant?: string): MicrosoftStatus {
    if (this.flow) this.endFlow();
    const nextTenant = tenant?.trim() || MS_DEFAULT_TENANT;
    // Tokens belong to the app (and the tenant) that asked for them.
    if ((this.clientId && clientId !== this.clientId) || nextTenant !== this.tenant) this.forget();
    this.clientId = clientId;
    this.tenant = nextTenant;
    this.lastError = undefined;
    this.notice = undefined;
    this.persist();
    this.changed();
    return this.status();
  }

  setPhonePairing(enabled: boolean): MicrosoftStatus {
    this.phonePairing = enabled;
    this.persist();
    this.changed();
    return this.status();
  }

  /** Every Microsoft request goes through here, so Settings → Network calls can list it. */
  async request(method: string, url: string, purpose: string, init: { body?: URLSearchParams; token?: string; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
    const u = new URL(url);
    const rec: MicrosoftCallRecord = { at: new Date(this.now()).toISOString(), method, host: u.host, path: u.pathname, status: "error", purpose };
    this.calls.push(rec);
    if (this.calls.length > MAX_CALLS) this.calls.shift();
    try {
      const res = await this.doFetch(url, {
        method,
        headers: {
          ...(init.body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
          accept: "application/json",
          ...init.headers,
        },
        ...(init.body ? { body: init.body.toString() } : {}),
        ...(init.signal ? { signal: init.signal } : {}),
        redirect: "error",
      });
      rec.status = res.status;
      return res;
    } catch (err) {
      throw new MicrosoftError("internal", `Microsoft could not be reached (${u.host}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private endpoint(kind: "authorize" | "token" | "devicecode", tenant = this.tenant): string {
    return `${this.authority}/${encodeURIComponent(tenant)}/oauth2/v2.0/${kind}`;
  }

  /** The scopes of a sign-in: the base set, what is granted already, and the extra ones asked for now. */
  private scopesFor(extra: readonly MsExtraScope[] = []): string[] {
    const keep = this.signedIn ? this.granted.filter((s) => (MS_OUTLOOK_SCOPES as readonly string[]).includes(s)) : [];
    return sortScopes([...MS_BASE_SCOPES, ...keep, ...extra]);
  }

  /** Starts a sign-in. Opens the loopback redirect first, so Microsoft's answer cannot arrive before it listens. */
  async signIn(open: boolean, extra: readonly MsExtraScope[] = []): Promise<{ authorizeUrl: string; redirectUri: string; opened: boolean; scopes: string[] }> {
    if (!this.clientId) throw new MicrosoftError("bad_request", "Enter the Application (client) ID of your company's Entra app first.");
    this.endFlow();
    const verifier = makeVerifier();
    const state = makeState();
    const scopes = this.scopesFor(extra);
    const server = createServer((req, res) => void this.onCallback(req.url ?? "/", req.headers.host ?? "", res).catch(() => res.writeHead(500).end()));
    // Port 0: a free port. The redirect URI registered on the Entra app is http://localhost without a port.
    const port = await new Promise<number>((resolve, reject) => {
      server.once("error", (err) => reject(new MicrosoftError("internal", err.message)));
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
    const redirectUri = `${MS_REDIRECT_BASE}:${port}`;
    const timer = setTimeout(() => {
      this.lastError = "The sign-in timed out. Press Sign in again.";
      this.endFlow();
      this.changed();
    }, this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    timer.unref();
    this.flow = { verifier, state, server, timer, port, scopes };
    this.lastError = undefined;
    this.notice = undefined;
    const q = new URLSearchParams({
      client_id: this.clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      response_mode: "query",
      scope: scopes.join(" "),
      state,
      code_challenge: challengeFor(verifier),
      code_challenge_method: "S256",
      // Adding scopes: the same account (it is asked to consent to the new ones only).
      ...(this.signedIn && this.account?.username ? { login_hint: this.account.username } : { prompt: "select_account" }),
    });
    const authorizeUrl = `${this.endpoint("authorize")}?${q.toString()}`;
    const opened = open ? (this.o.openUrl ?? openInBrowser)(authorizeUrl) : false;
    this.changed();
    return { authorizeUrl, redirectUri, opened, scopes };
  }

  cancelSignIn(): MicrosoftStatus {
    this.endFlow();
    this.changed();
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

  /** Stops waiting for redirects; the open response still gets its answer. */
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
    if (!f || url.pathname !== "/") return send(404, "Not found", "No sign-in is waiting.");
    // Only the browser coming back to the exact redirect address (stops DNS rebinding).
    if (host !== `localhost:${f.port}` && host !== `127.0.0.1:${f.port}`) return send(421, "Wrong address", "This address is not the sign-in redirect.");
    // A request without the right state is not from our sign-in: refuse it and keep waiting.
    if (!sameState(url.searchParams.get("state") ?? "", f.state)) return send(400, "Sign-in not accepted", "The answer did not match the sign-in this app started. Close this tab and press Sign in again in T3Lab Harness.");
    const error = url.searchParams.get("error");
    if (error) {
      this.lastError = `Microsoft did not sign you in: ${firstLine(url.searchParams.get("error_description") ?? error)}`;
      this.endFlowKeepingResponse(f);
      this.changed();
      return send(400, "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    }
    const code = url.searchParams.get("code");
    if (!code) return send(400, "Sign-in not accepted", "Microsoft sent no code.");
    this.endFlowKeepingResponse(f);
    try {
      await this.tokenRequest(new URLSearchParams({ grant_type: "authorization_code", client_id: this.clientId!, code, code_verifier: f.verifier, redirect_uri: `${MS_REDIRECT_BASE}:${f.port}`, scope: f.scopes.join(" ") }), "sign-in", true);
      send(200, "Signed in to Microsoft 365", "You can close this tab and go back to T3Lab Harness.");
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      send(400, "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    } finally {
      this.changed();
    }
  }

  private async tokenRequest(body: URLSearchParams, purpose: string, newSignIn: boolean): Promise<string> {
    const tenant = this.account?.tenantId && !newSignIn ? this.account.tenantId : this.tenant;
    const res = await this.request("POST", this.endpoint("token", tenant), purpose, { body });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; id_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) {
      const why = j.error_description ? firstLine(j.error_description) : (j.error ?? `HTTP ${res.status}`);
      throw new MicrosoftError(res.status === 400 || res.status === 401 ? "unauthorized" : "internal", `Microsoft refused the token request: ${why}`);
    }
    const account = accountFrom(j.id_token);
    if (newSignIn) {
      if (!account) throw new MicrosoftError("internal", "Microsoft's answer had no account (id_token). Check that the app may use openid and profile.");
      this.account = account;
    } else if (account) {
      // A refresh never changes who is signed in.
      if (this.account && (account.tenantId !== this.account.tenantId || account.objectId !== this.account.objectId)) throw new MicrosoftError("unauthorized", "Microsoft answered for another account. Sign in again.");
      this.account = { ...this.account, ...account };
    }
    this.tokens = { access: j.access_token, expiresAt: this.now() + (j.expires_in ?? 3600) * 1000, refresh: j.refresh_token ?? this.tokens.refresh };
    if (j.scope) {
      const given = j.scope.split(/\s+/).filter(Boolean).map(shortScope);
      this.granted = sortScopes([...given, ...(this.tokens.refresh ? ["offline_access"] : []), ...(account ? ["openid", "profile"] : [])].filter((s) => s !== "email"));
    }
    // Entra may send a new refresh token on every exchange: keep the newest.
    if (j.refresh_token) this.secrets.save(MS_REFRESH_SECRET, j.refresh_token);
    this.lastError = undefined;
    this.notice = undefined;
    this.persist();
    return j.access_token;
  }

  /** A valid Graph access token, refreshed when needed. Called from a user action or the assistant's timer (only while the user turned Outlook on). */
  async accessToken(): Promise<string> {
    const t = this.tokens;
    if (t.access && t.expiresAt && t.expiresAt - EXPIRY_MARGIN_MS > this.now()) return t.access;
    if (!t.refresh) throw new MicrosoftError("unauthorized", "Not signed in to Microsoft 365. Sign in in Connections → Microsoft 365.");
    return this.refresh();
  }

  /** Uses the refresh token once; parallel callers share the same request. */
  refresh(): Promise<string> {
    this.refreshing ??= (async () => {
      const refresh = this.tokens.refresh;
      if (!refresh || !this.clientId) throw new MicrosoftError("unauthorized", "Not signed in to Microsoft 365. Sign in in Connections → Microsoft 365.");
      const scope = sortScopes([...MS_BASE_SCOPES, ...this.granted.filter((s) => (MS_OUTLOOK_SCOPES as readonly string[]).includes(s))]).join(" ");
      try {
        return await this.tokenRequest(new URLSearchParams({ grant_type: "refresh_token", client_id: this.clientId, refresh_token: refresh, scope }), "refresh", false);
      } catch (err) {
        if (err instanceof MicrosoftError && err.code === "unauthorized") {
          // Revoked, expired, or a policy (Conditional Access) wants a new sign-in.
          this.forget();
          this.lastError = `Your Microsoft 365 sign-in has ended (${err.message.replace(/^Microsoft refused the token request: /, "")}). Sign in again.`;
          this.persist();
          this.changed();
        }
        throw err;
      }
    })().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /** The access token is no longer accepted (HTTP 401): drop it so the next call refreshes. */
  expire(): void {
    this.tokens.access = undefined;
    this.tokens.expiresAt = undefined;
  }

  private forget(): void {
    const had = !!this.tokens.refresh;
    this.tokens = {};
    this.account = undefined;
    this.granted = [];
    if (had) this.secrets.save(MS_REFRESH_SECRET, null);
  }

  /**
   * Forgets the tokens here and in the keychain. Entra has no token revocation endpoint a public
   * client can call, so the refresh token stays valid at Microsoft until it expires or the user (or
   * IT) ends the sessions; the status says so.
   */
  signOut(): MicrosoftStatus {
    this.endFlow();
    this.forget();
    this.secrets.save(MS_REFRESH_SECRET, null);
    this.lastError = undefined;
    this.notice = "Signed out on this PC and the saved sign-in was deleted. Microsoft offers no way for an app like this to revoke it: to end it everywhere, sign out of all sessions at myaccount.microsoft.com or ask IT.";
    // Pairing with the account needs a signed-in PC: it ends with the sign-in.
    this.persist();
    this.changed();
    return this.status();
  }

  // ------------------------------------------------------------------ Device code (BA45)

  /** The tenant a phone must sign in to: the PC account's own tenant. */
  private pairingTenant(): string {
    return this.account?.tenantId ?? this.tenant;
  }

  /** Starts a device authorization grant (RFC 8628) for `openid profile` with the same app. */
  async startDeviceCode(): Promise<DeviceCodeStart> {
    if (!this.clientId) throw new MicrosoftError("bad_request", "Microsoft 365 is not set up on the PC.");
    const res = await this.request("POST", this.endpoint("devicecode", this.pairingTenant()), "pair", { body: new URLSearchParams({ client_id: this.clientId, scope: "openid profile" }) });
    const j = (await res.json().catch(() => ({}))) as { device_code?: string; user_code?: string; verification_uri?: string; expires_in?: number; interval?: number; error?: string; error_description?: string };
    if (!res.ok || !j.device_code || !j.user_code || !j.verification_uri) {
      const why = j.error_description ? firstLine(j.error_description) : (j.error ?? `HTTP ${res.status}`);
      throw new MicrosoftError("bad_request", `Microsoft refused to start the pairing sign-in: ${why}. Your company may block this kind of sign-in (device code); use the pairing code instead.`);
    }
    return { deviceCode: j.device_code, userCode: j.user_code, verificationUri: j.verification_uri, expiresIn: j.expires_in ?? 900, interval: j.interval ?? 5 };
  }

  /** Asks once whether the phone's user finished the device-code sign-in. The tokens Microsoft returns are read for who signed in, then dropped. */
  async pollDeviceCode(deviceCode: string): Promise<DeviceCodePoll> {
    if (!this.clientId) return { status: "refused", error: "Microsoft 365 is not set up on the PC." };
    const res = await this.request("POST", this.endpoint("token", this.pairingTenant()), "pair", {
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: this.clientId, device_code: deviceCode }),
    });
    const j = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
    if (res.ok) {
      const account = accountFrom(j.id_token);
      return account ? { status: "ok", account } : { status: "refused", error: "Microsoft's answer had no account." };
    }
    switch (j.error) {
      case "authorization_pending":
        return { status: "pending" };
      case "slow_down":
        return { status: "slow_down" };
      case "authorization_declined":
        return { status: "refused", error: "The sign-in on the phone was cancelled." };
      case "expired_token":
        return { status: "refused", error: "The code expired. Start again." };
      default:
        return { status: "refused", error: `Microsoft refused the sign-in: ${j.error_description ? firstLine(j.error_description) : (j.error ?? `HTTP ${res.status}`)}` };
    }
  }

  close(): void {
    this.endFlow();
  }
}
