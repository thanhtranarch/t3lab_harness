import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import {
  MS_AUTHORITY, MS_BASE_SCOPES, MS_DEFAULT_TENANT, MS_EXTRA_SCOPES, MS_REFRESH_SECRET, shortScope,
  type MicrosoftAccount, type MicrosoftCallRecord, type MicrosoftStatus, type MsExtraScope, type RpcError,
} from "@t3lab/protocol";
import { openInBrowser } from "../aps/auth.js";
import { PolicyError, POLICY_APP_ID_MESSAGE } from "../policy/policy.js";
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
  /** The IT policy's microsoftClientId and microsoftTenant, read each time. Each wins over the user's own, which stays saved. */
  managed?: () => { clientId?: string | undefined; tenant?: string | undefined };
  /** The app this T3Lab build ships with: used when neither the policy nor the user set one. */
  builtInClientId?: string;
  /** login.microsoftonline.com; tests point it at a fake authority. */
  authority?: string;
  secrets?: SecretSink;
  openUrl?: (url: string) => boolean;
  fetch?: typeof fetch;
  onChange?: () => void;
  timeoutMs?: number;
  now?: () => number;
}

/** The Entra app and tenant a sign-in is made with. */
interface App {
  clientId: string;
  tenant: string;
}

interface Tokens {
  access?: string;
  expiresAt?: number;
  refresh?: string;
  /** The app and tenant these tokens were issued to: they are never used with others. */
  issuer?: App;
}

interface Flow {
  verifier: string;
  state: string;
  server: Server;
  timer: NodeJS.Timeout;
  port: number;
  scopes: string[];
  app: App;
  /** Connect: every read scope is asked for in the same browser tab once this sign-in is through. */
  thenAll: boolean;
}

interface Saved {
  clientId?: string;
  tenant?: string;
  phonePairing?: boolean;
  account?: MicrosoftAccount;
  grantedScopes?: string[];
  /** The app and tenant of the saved sign-in, which the IT policy may have set. */
  signedInWith?: App;
  consentNeeded?: boolean;
}

const SIGN_IN_AGAIN = "The Microsoft app or tenant for this PC changed. Sign in again in Connections → Microsoft 365.";
/** GUIDs and domains: letter case does not matter. */
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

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

/** A refusal that an admin's consent would lift (CN03). Other refusals, e.g. the user said no, are not. */
const needsAdmin = (error: string, description: string) => error === "consent_required" || /\bAADSTS(65001|90094)\b/.test(description);

const ORDER = [...MS_BASE_SCOPES, ...MS_EXTRA_SCOPES] as readonly string[];
const sortScopes = (list: Iterable<string>) => [...new Set(list)].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

/**
 * Microsoft 365 sign-in (card BA12): OAuth 2.0 authorization code with PKCE for a public client (an
 * Entra app registered by the user's IT with the "Mobile and desktop applications" platform and the
 * redirect URI http://localhost; no client secret). The redirect is a loopback listener on 127.0.0.1
 * on a free port, open only while a sign-in waits (RFC 8252 7.3). The refresh token is kept through
 * the Shell's keychain (T3_MS_REFRESH_TOKEN); the access token in memory only.
 *
 * Connect (CN02): openid profile offline_access User.Read first, then every read scope of the sources
 * in one second request, in the same browser tab. When Microsoft refuses the second, the sign-in stays.
 */
export class MicrosoftAuth {
  readonly authority: string;
  /** What the user typed (microsoft.json). */
  private ownClientId?: string;
  private ownTenant = MS_DEFAULT_TENANT;
  private phonePairing = false;
  private account?: MicrosoftAccount;
  private granted: string[] = [];
  /** Microsoft said an admin has to consent to the sources (CN03). */
  private consentNeeded = false;
  private tokens: Tokens = {};
  private flow?: Flow;
  /** The browser came back; its code is being exchanged (or the second request of Connect is being started). */
  private exchanging?: Flow;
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
      if (typeof j.clientId === "string") this.ownClientId = j.clientId;
      if (typeof j.tenant === "string" && j.tenant) this.ownTenant = j.tenant;
      if (this.tokens.refresh) {
        const w = j.signedInWith;
        // Files from before the policy could set the ids: the sign-in was made with the saved ones.
        if (w && typeof w.clientId === "string" && typeof w.tenant === "string") this.tokens.issuer = { clientId: w.clientId, tenant: w.tenant };
        else if (this.ownClientId) this.tokens.issuer = { clientId: this.ownClientId, tenant: this.ownTenant };
      }
      this.phonePairing = j.phonePairing === true;
      // Who signed in is kept only while the sign-in itself is (the refresh token in the keychain).
      if (this.tokens.refresh && j.account && typeof j.account.tenantId === "string" && typeof j.account.objectId === "string") {
        this.account = j.account;
        this.consentNeeded = j.consentNeeded === true;
        this.granted = Array.isArray(j.grantedScopes) ? j.grantedScopes.filter((s): s is string => typeof s === "string") : [];
      }
    } catch (err) {
      this.lastError = `microsoft.json was not read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private persist(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const saved: Saved = { clientId: this.ownClientId, tenant: this.ownTenant, phonePairing: this.phonePairing, ...(this.tokens.refresh && this.tokens.issuer ? { signedInWith: this.tokens.issuer } : {}), ...(this.account ? { account: this.account, grantedScopes: this.granted, ...(this.consentNeeded ? { consentNeeded: true } : {}) } : {}) };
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

  /** The client id and tenant in use: the IT policy's, else the user's own, else (the id) this build's. */
  private get clientId(): string | undefined {
    return this.o.managed?.().clientId ?? this.ownClientId ?? this.o.builtInClientId;
  }
  private get tenant(): string {
    return this.o.managed?.().tenant ?? this.ownTenant;
  }

  /** True when this is the app and tenant in use now. */
  private inUse(app: App): boolean {
    return !!this.clientId && sameId(app.clientId, this.clientId) && sameId(app.tenant, this.tenant);
  }

  private get holdsTokens(): boolean {
    return !!(this.tokens.access || this.tokens.refresh);
  }

  /**
   * True when the tokens belong to the app and tenant in use. Naming the tenant the account is in
   * already, or going back to "organizations", is no change of tenant. Tokens of an unknown app are
   * not used with the policy's.
   */
  private get usable(): boolean {
    const by = this.tokens.issuer;
    const m = this.o.managed?.();
    if (!by) return !m?.clientId && !m?.tenant;
    if (this.inUse(by)) return true;
    return !!this.clientId && sameId(by.clientId, this.clientId) && (sameId(this.tenant, MS_DEFAULT_TENANT) || (!!this.account && sameId(this.tenant, this.account.tenantId)));
  }

  get signedIn(): boolean {
    return this.holdsTokens && this.usable;
  }

  /**
   * The IT policy changed. A sign-in waiting in the browser for another app or tenant ends. Tokens
   * are never deleted here: when they belong to another app or tenant they are kept unused until the
   * user signs in again (or the policy goes back).
   */
  policyChanged(): void {
    if (!this.flow || this.inUse(this.flow.app)) return;
    this.endFlow();
    this.lastError = SIGN_IN_AGAIN;
    this.changed();
  }

  /** The account of this PC's sign-in, when signed in. */
  signedInAccount(): MicrosoftAccount | undefined {
    return this.signedIn ? this.account : undefined;
  }

  get pairingAllowed(): boolean {
    return this.phonePairing;
  }

  /** Which app and account this PC is signed in with, to see that neither changed while a phone pairs. */
  signedInKey(): string | undefined {
    const a = this.signedInAccount();
    return a ? [this.clientId ?? "", a.tenantId, a.objectId].join("|").toLowerCase() : undefined;
  }

  /** True when Microsoft granted every one of these scopes. */
  hasScopes(scopes: readonly string[]): boolean {
    return this.signedIn && scopes.every((s) => this.granted.includes(s));
  }

  status(): MicrosoftStatus {
    const waiting = !!(this.flow ?? this.exchanging);
    const state = !this.clientId ? "no-client" : this.signedIn ? "signed-in" : waiting ? "signing-in" : "signed-out";
    const m = this.o.managed?.();
    return {
      ...(this.clientId ? { clientId: this.clientId } : {}),
      tenant: this.tenant,
      ...(m?.clientId || m?.tenant ? { managed: { ...(m.clientId ? { clientId: true } : {}), ...(m.tenant ? { tenant: true } : {}) } } : {}),
      ...(this.o.builtInClientId && !m?.clientId && !this.ownClientId ? { builtIn: true } : {}),
      ...(this.holdsTokens && !this.usable ? { signInAgain: true } : {}),
      redirectUri: MS_REDIRECT_BASE,
      state,
      ...(this.signedIn && this.account ? { account: { ...this.account } } : {}),
      ...(this.signedIn && waiting ? { waitingForAccess: true } : {}),
      ...(this.signedIn && this.consentNeeded && this.account ? { askIt: { adminConsentUrl: this.adminConsentUrl(this.account.tenantId) } } : {}),
      grantedScopes: this.signedIn ? [...this.granted] : [],
      persistence: this.secrets.persistence,
      ...(this.signedIn && !this.tokens.access ? { savedSignIn: true } : {}),
      phonePairing: this.phonePairing,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(this.notice ? { notice: this.notice } : {}),
      calls: [...this.calls].reverse(),
    };
  }

  /** The link a Global Administrator opens to consent once for the whole company (roadmap AI.3.2). */
  private adminConsentUrl(tenantId: string): string {
    const clientId = this.tokens.issuer?.clientId ?? this.clientId ?? "";
    return `${this.authority}/${encodeURIComponent(tenantId)}/adminconsent?client_id=${encodeURIComponent(clientId)}`;
  }

  setClient(clientId: string, tenant?: string): MicrosoftStatus {
    const m = this.o.managed?.();
    const typed = tenant?.trim();
    if ((m?.clientId && !sameId(clientId, m.clientId)) || (m?.tenant && typed && !sameId(typed, m.tenant))) throw new PolicyError(POLICY_APP_ID_MESSAGE);
    if (this.flow) this.endFlow();
    const before = { clientId: this.clientId, tenant: this.tenant };
    // What the policy sets is not the user's to change; their own value stays as it was saved.
    // The build's own id is not saved as the user's, so a later build can bring another one.
    if (!m?.clientId) this.ownClientId = this.o.builtInClientId && sameId(clientId, this.o.builtInClientId) ? undefined : clientId;
    if (!m?.tenant) this.ownTenant = typed || MS_DEFAULT_TENANT;
    // Tokens belong to the app (and the tenant) that asked for them.
    if ((before.clientId && this.clientId !== before.clientId) || this.tenant !== before.tenant) this.forget();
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

  private endpoint(kind: "authorize" | "token" | "devicecode", tenant: string): string {
    return `${this.authority}/${encodeURIComponent(tenant)}/oauth2/v2.0/${kind}`;
  }

  /** The scopes of a sign-in: the base set, what is granted already, and the extra ones asked for now. */
  private scopesFor(extra: readonly MsExtraScope[] = []): string[] {
    const keep = this.signedIn ? this.granted.filter((s) => (MS_EXTRA_SCOPES as readonly string[]).includes(s)) : [];
    return sortScopes([...MS_BASE_SCOPES, ...keep, ...extra]);
  }

  /**
   * Starts a sign-in. `connect`: signed out, the base scopes first and then every read scope; signed
   * in, every read scope now. Opens the loopback redirect first, so Microsoft's answer cannot arrive
   * before it listens.
   */
  async signIn(open: boolean, extra: readonly MsExtraScope[] = [], connect = false): Promise<{ authorizeUrl: string; redirectUri: string; opened: boolean; scopes: string[] }> {
    if (!this.clientId) throw new MicrosoftError("bad_request", "Enter the Application (client) ID of your company's Entra app first.");
    const app: App = { clientId: this.clientId, tenant: this.tenant };
    this.endFlow();
    const verifier = makeVerifier();
    const state = makeState();
    const thenAll = connect && !this.signedIn;
    const scopes = this.scopesFor(connect ? (thenAll ? [] : MS_EXTRA_SCOPES) : extra);
    const server = createServer((req, res) => void this.onCallback(req.url ?? "/", req.headers.host ?? "", res).catch(() => res.writeHead(500).end()));
    // Port 0: a free port. The redirect URI registered on the Entra app is http://localhost without a port.
    const port = await new Promise<number>((resolve, reject) => {
      server.once("error", (err) => reject(new MicrosoftError("internal", err.message)));
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
    const redirectUri = `${MS_REDIRECT_BASE}:${port}`;
    const timer = setTimeout(() => {
      this.lastError = this.signedIn ? "Microsoft gave no answer about the sources. You are still signed in." : "The sign-in timed out. Press Connect again.";
      this.endFlow();
      this.changed();
    }, this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    timer.unref();
    this.flow = { verifier, state, server, timer, port, scopes, app, thenAll };
    this.lastError = undefined;
    this.notice = undefined;
    const q = new URLSearchParams({
      client_id: app.clientId,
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
    const authorizeUrl = `${this.endpoint("authorize", app.tenant)}?${q.toString()}`;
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
    this.exchanging = undefined;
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
    if (!sameState(url.searchParams.get("state") ?? "", f.state)) return send(400, "Sign-in not accepted", "The answer did not match the sign-in this app started. Close this tab and press Connect again in T3Lab Harness.");
    const error = url.searchParams.get("error");
    if (error) {
      const why = firstLine(url.searchParams.get("error_description") ?? error);
      const still = this.signedIn;
      this.lastError = still ? `You are signed in, but Microsoft did not allow the sources: ${why}` : `Microsoft did not sign you in: ${why}`;
      if (still && needsAdmin(error, url.searchParams.get("error_description") ?? "")) {
        this.consentNeeded = true;
        this.persist();
      }
      this.endFlowKeepingResponse(f);
      this.changed();
      return send(400, still ? "Not allowed yet" : "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    }
    const code = url.searchParams.get("code");
    if (!code) return send(400, "Sign-in not accepted", "Microsoft sent no code.");
    this.endFlowKeepingResponse(f);
    this.exchanging = f;
    try {
      await this.tokenRequest(new URLSearchParams({ grant_type: "authorization_code", client_id: f.app.clientId, code, code_verifier: f.verifier, redirect_uri: `${MS_REDIRECT_BASE}:${f.port}`, scope: f.scopes.join(" ") }), "sign-in", f.app);
      // Not when the user cancelled, or started another sign-in, while Microsoft answered.
      if (f.thenAll && this.exchanging === f && this.signedIn) {
        const next = this.signIn(false, MS_EXTRA_SCOPES);
        this.exchanging = f;
        const { authorizeUrl } = await next;
        return void res.writeHead(302, { location: authorizeUrl, connection: "close", "cache-control": "no-store", "referrer-policy": "no-referrer" }).end();
      }
      send(200, "Signed in to Microsoft 365", "You can close this tab and go back to T3Lab Harness.");
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      send(400, this.signedIn ? "Not allowed yet" : "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    } finally {
      if (this.exchanging === f) this.exchanging = undefined;
      this.changed();
    }
  }

  /** `app`: the app and tenant the request is for. `refresh`: the refresh token used, when it is not a new sign-in. */
  private async tokenRequest(body: URLSearchParams, purpose: string, app: App, refresh?: string): Promise<string> {
    const newSignIn = refresh === undefined;
    const tenant = this.account?.tenantId && !newSignIn ? this.account.tenantId : app.tenant;
    const res = await this.request("POST", this.endpoint("token", tenant), purpose, { body });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; id_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) {
      const why = j.error_description ? firstLine(j.error_description) : (j.error ?? `HTTP ${res.status}`);
      // The code exchange of a request for more scopes can be refused the same way as the redirect.
      if (newSignIn && this.signedIn && needsAdmin(j.error ?? "", j.error_description ?? "")) {
        this.consentNeeded = true;
        this.persist();
      }
      throw new MicrosoftError(res.status === 400 || res.status === 401 ? "unauthorized" : "internal", `Microsoft refused the token request: ${why}`);
    }
    const account = accountFrom(j.id_token);
    // The app in use (or the sign-in) may have changed while Microsoft answered: then this answer is dropped.
    if (newSignIn ? !this.inUse(app) : refresh !== this.tokens.refresh) throw new MicrosoftError("unauthorized", SIGN_IN_AGAIN);
    // A new sign-in never keeps the refresh token of another app or tenant.
    const kept = !newSignIn || this.usable ? this.tokens.refresh : undefined;
    if (newSignIn) {
      if (!account) throw new MicrosoftError("internal", "Microsoft's answer had no account (id_token). Check that the app may use openid and profile.");
      // What IT has to approve is per company.
      if (this.account && account.tenantId !== this.account.tenantId) this.consentNeeded = false;
      this.account = account;
    } else if (account) {
      // A refresh never changes who is signed in.
      if (this.account && (account.tenantId !== this.account.tenantId || account.objectId !== this.account.objectId)) throw new MicrosoftError("unauthorized", "Microsoft answered for another account. Sign in again.");
      this.account = { ...this.account, ...account };
    }
    if (this.tokens.refresh && !kept && !j.refresh_token) this.secrets.save(MS_REFRESH_SECRET, null);
    this.tokens = { access: j.access_token, expiresAt: this.now() + (j.expires_in ?? 3600) * 1000, refresh: j.refresh_token ?? kept, issuer: app };
    if (j.scope) {
      const given = j.scope.split(/\s+/).filter(Boolean).map(shortScope);
      this.granted = sortScopes([...given, ...(this.tokens.refresh ? ["offline_access"] : []), ...(account ? ["openid", "profile"] : [])].filter((s) => s !== "email"));
    }
    if (MS_EXTRA_SCOPES.every((s) => this.granted.includes(s))) this.consentNeeded = false;
    // Entra may send a new refresh token on every exchange: keep the newest.
    if (j.refresh_token) this.secrets.save(MS_REFRESH_SECRET, j.refresh_token);
    this.lastError = undefined;
    this.notice = undefined;
    this.persist();
    return j.access_token;
  }

  /** A valid Graph access token, refreshed when needed. Called from a user action or the assistant's timer (only while the user turned Outlook on). */
  async accessToken(): Promise<string> {
    if (this.holdsTokens && !this.usable) throw new MicrosoftError("unauthorized", SIGN_IN_AGAIN);
    const t = this.tokens;
    if (t.access && t.expiresAt && t.expiresAt - EXPIRY_MARGIN_MS > this.now()) return t.access;
    if (!t.refresh) throw new MicrosoftError("unauthorized", "Not signed in to Microsoft 365. Sign in in Connections → Microsoft 365.");
    return this.refresh();
  }

  /** Uses the refresh token once; parallel callers share the same request. */
  refresh(): Promise<string> {
    this.refreshing ??= (async () => {
      const refresh = this.tokens.refresh;
      if (refresh && !this.usable) throw new MicrosoftError("unauthorized", SIGN_IN_AGAIN);
      if (!refresh || !this.clientId) throw new MicrosoftError("unauthorized", "Not signed in to Microsoft 365. Sign in in Connections → Microsoft 365.");
      const scope = sortScopes([...MS_BASE_SCOPES, ...this.granted.filter((s) => (MS_EXTRA_SCOPES as readonly string[]).includes(s))]).join(" ");
      const app = this.tokens.issuer ?? { clientId: this.clientId, tenant: this.tenant };
      try {
        const access = await this.tokenRequest(new URLSearchParams({ grant_type: "refresh_token", client_id: app.clientId, refresh_token: refresh, scope }), "refresh", app, refresh);
        // The policy may have changed while Microsoft answered: the new tokens are kept for their own app, not used.
        if (this.usable) return access;
      } catch (err) {
        if (err instanceof MicrosoftError && err.code === "unauthorized" && this.tokens.refresh === refresh) {
          // Revoked, expired, or a policy (Conditional Access) wants a new sign-in.
          this.forget();
          this.lastError = `Your Microsoft 365 sign-in has ended (${err.message.replace(/^Microsoft refused the token request: /, "")}). Sign in again.`;
          this.persist();
          this.changed();
        }
        throw err;
      }
      throw new MicrosoftError("unauthorized", SIGN_IN_AGAIN);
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
    this.consentNeeded = false;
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
    return this.signedInAccount()?.tenantId ?? this.tenant;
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
