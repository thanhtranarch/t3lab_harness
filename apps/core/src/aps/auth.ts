import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname } from "node:path";
import { APS_CALLBACK_PATH, APS_DEFAULT_CALLBACK_PORT, APS_SCOPES, APS_VIEWER_VERSION, apsCallbackUrl, type ApsCallRecord, type ApsStatus, type RpcError } from "@t3lab/protocol";
import { PolicyError, POLICY_APP_ID_MESSAGE } from "../policy/policy.js";
import { challengeFor, makeState, makeVerifier, sameState } from "./pkce.js";
import { APS_REFRESH_SECRET, memorySink, type SecretSink } from "./secretSink.js";

/** Autodesk's API host. Tests and the browser check point it at a fake server. */
export const APS_BASE_URL = "https://developer.api.autodesk.com";
/** How long the loopback callback waits for the browser. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
/** The access token counts as expired this long before its real end. */
const EXPIRY_MARGIN_MS = 60_000;
const MAX_CALLS = 100;

export class ApsError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface ApsAuthOptions {
  /** aps.json (Client ID and callback port, no secrets); null keeps them in memory (tests). */
  file: string | null;
  /** The IT policy's apsClientId, read each time. It wins over the user's own, which stays saved. */
  managedClientId?: () => string | undefined;
  /** The APS app this T3Lab build ships with: used when neither the policy nor the user set one. */
  builtInClientId?: string;
  baseUrl?: string;
  secrets?: SecretSink;
  /** Opens the system browser. Default: `start` / `open` / `xdg-open`. */
  openUrl?: (url: string) => boolean;
  fetch?: typeof fetch;
  /** Called when the state changes (signed in, signed out, error). */
  onChange?: () => void;
  timeoutMs?: number;
}

interface Tokens {
  access?: string;
  expiresAt?: number;
  refresh?: string;
  /** The Client ID these tokens were issued to: they are never used with another one. */
  issuer?: string;
}

interface Flow {
  verifier: string;
  state: string;
  server: Server;
  timer: NodeJS.Timeout;
  port: number;
  clientId: string;
}

const SIGN_IN_AGAIN = "The APS app for this PC changed. Sign in again in Connections → Apps & MCP → Autodesk Docs.";

/** Opens a URL in the user's default browser without a shell. */
export function openInBrowser(url: string, platform = process.platform): boolean {
  if (!/^https?:\/\//.test(url)) return false;
  try {
    const [cmd, args] = platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{background:#0E0E10;color:#ECECEF;font:13px/1.45 Inter,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}main{max-width:420px}h1{font:600 20px 'Barlow Condensed',sans-serif}p{color:#A1A1AA}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

/**
 * APS sign-in: OAuth 2.0 authorization code with PKCE for a public client (APS "Desktop, Mobile,
 * Single-Page App" type, no client secret). The redirect is a loopback listener the Core opens
 * only while a sign-in waits (RFC 8252 7.3). Tokens are kept in memory; the refresh token is
 * also saved through the Shell's keychain when the app runs in the Shell.
 */
export class ApsAuth {
  readonly baseUrl: string;
  /** What the user typed (aps.json). */
  private ownClientId?: string;
  private port = APS_DEFAULT_CALLBACK_PORT;
  private tokens: Tokens = {};
  private flow?: Flow;
  private refreshing?: Promise<string>;
  private lastError?: string;
  private readonly calls: ApsCallRecord[] = [];
  private readonly secrets: SecretSink;
  private readonly doFetch: typeof fetch;

  constructor(private readonly o: ApsAuthOptions) {
    this.baseUrl = (o.baseUrl ?? APS_BASE_URL).replace(/\/+$/, "");
    this.secrets = o.secrets ?? memorySink();
    this.doFetch = o.fetch ?? ((...a) => fetch(...a));
    const saved = this.secrets.initial(APS_REFRESH_SECRET);
    if (saved) this.tokens.refresh = saved;
    this.load();
  }

  private load(): void {
    if (!this.o.file || !existsSync(this.o.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.o.file, "utf8")) as { clientId?: unknown; callbackPort?: unknown; signedInWith?: unknown };
      if (typeof j.clientId === "string") this.ownClientId = j.clientId;
      // Files from before the policy could set an id: the sign-in was made with the saved one.
      if (this.tokens.refresh) this.tokens.issuer = typeof j.signedInWith === "string" ? j.signedInWith : this.ownClientId;
      if (typeof j.callbackPort === "number") this.port = j.callbackPort;
    } catch (err) {
      this.lastError = `aps.json was not read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private persist(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    writeFileSync(this.o.file, JSON.stringify({ clientId: this.ownClientId, callbackPort: this.port, ...(this.tokens.refresh && this.tokens.issuer ? { signedInWith: this.tokens.issuer } : {}) }, null, 2));
  }

  /** The Client ID in use: the IT policy's, else the user's own, else this build's. */
  private get clientId(): string | undefined {
    return this.o.managedClientId?.() ?? this.ownClientId ?? this.o.builtInClientId;
  }

  private get holdsTokens(): boolean {
    return !!(this.tokens.access || this.tokens.refresh);
  }

  /** True when the tokens belong to the app in use. Tokens of an unknown app are not used with the policy's. */
  private get usable(): boolean {
    return this.tokens.issuer === undefined ? !this.o.managedClientId?.() : this.tokens.issuer === this.clientId;
  }

  get signedIn(): boolean {
    return this.holdsTokens && this.usable;
  }

  /**
   * The IT policy changed. A sign-in waiting in the browser for another app ends. Tokens are never
   * deleted here: when they belong to another app they are kept unused until the user signs in again
   * (or the policy goes back).
   */
  policyChanged(): void {
    if (!this.flow || this.flow.clientId === this.clientId) return;
    this.endFlow();
    this.lastError = SIGN_IN_AGAIN;
    this.o.onChange?.();
  }

  status(): ApsStatus {
    const state = !this.clientId ? "no-client" : this.flow ? "signing-in" : this.signedIn ? "signed-in" : "signed-out";
    return {
      ...(this.clientId ? { clientId: this.clientId } : {}),
      ...(this.o.managedClientId?.() ? { managed: true } : {}),
      ...(this.holdsTokens && !this.usable ? { signInAgain: true } : {}),
      callbackPort: this.port,
      callbackUrl: apsCallbackUrl(this.port),
      scopes: [...APS_SCOPES],
      state,
      ...(this.signedIn && this.tokens.access && this.tokens.expiresAt ? { expiresAt: new Date(this.tokens.expiresAt).toISOString() } : {}),
      persistence: this.secrets.persistence,
      ...(this.signedIn && !this.tokens.access ? { savedSignIn: true } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
      calls: [...this.calls].reverse(),
      viewerVersion: APS_VIEWER_VERSION,
    };
  }

  setClient(clientId: string, callbackPort?: number): ApsStatus {
    const managed = this.o.managedClientId?.();
    if (managed && clientId !== managed) throw new PolicyError(POLICY_APP_ID_MESSAGE);
    if (this.flow) this.endFlow();
    // With an id from the policy only the port is the user's; their own id stays as it was saved.
    if (!managed) {
      // Tokens belong to the app that asked for them.
      if (this.ownClientId && clientId !== this.ownClientId) this.forget();
      this.ownClientId = clientId;
    }
    if (callbackPort) this.port = callbackPort;
    this.lastError = undefined;
    this.persist();
    return this.status();
  }

  /** Every APS request goes through here, so Settings → Network calls can list it. */
  async request(method: string, url: string, purpose: string, init: { body?: URLSearchParams; token?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    const u = new URL(url);
    const rec: ApsCallRecord = { at: new Date().toISOString(), method, host: u.host, path: u.pathname, status: "error", purpose };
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
        redirect: "follow",
      });
      rec.status = res.status;
      return res;
    } catch (err) {
      throw new ApsError("internal", `Autodesk could not be reached (${u.host}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Starts a sign-in. Opens the loopback callback first, so the redirect cannot arrive before it listens. */
  async signIn(open: boolean): Promise<{ authorizeUrl: string; callbackUrl: string; opened: boolean }> {
    const clientId = this.clientId;
    if (!clientId) throw new ApsError("bad_request", "Enter your APS app's Client ID first.");
    this.endFlow();
    const verifier = makeVerifier();
    const state = makeState();
    const port = this.port;
    const redirectUri = apsCallbackUrl(port);
    const server = createServer((req, res) => void this.onCallback(req.url ?? "/", req.headers.host ?? "", res).catch(() => res.writeHead(500).end()));
    await new Promise<void>((resolve, reject) => {
      server.once("error", (err: NodeJS.ErrnoException) =>
        reject(new ApsError("bad_request", err.code === "EADDRINUSE" ? `Port ${port} on this PC is in use, so the sign-in cannot receive Autodesk's answer. Pick another callback port and add the new callback URL to your APS app.` : err.message)),
      );
      server.listen(port, "127.0.0.1", () => resolve());
    });
    const timer = setTimeout(() => {
      this.lastError = "The sign-in timed out. Press Sign in again.";
      this.endFlow();
      this.o.onChange?.();
    }, this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    timer.unref();
    this.flow = { verifier, state, server, timer, port, clientId };
    this.lastError = undefined;
    const q = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: APS_SCOPES.join(" "),
      state,
      code_challenge: challengeFor(verifier),
      code_challenge_method: "S256",
    });
    const authorizeUrl = `${this.baseUrl}/authentication/v2/authorize?${q.toString()}`;
    const opened = open ? (this.o.openUrl ?? openInBrowser)(authorizeUrl) : false;
    this.o.onChange?.();
    return { authorizeUrl, callbackUrl: redirectUri, opened };
  }

  cancelSignIn(): ApsStatus {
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

  private async onCallback(rawUrl: string, host: string, res: import("node:http").ServerResponse): Promise<void> {
    const f = this.flow;
    const send = (code: number, title: string, text: string) =>
      void res.writeHead(code, { connection: "close", "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" }).end(page(title, text));
    const url = new URL(rawUrl, "http://127.0.0.1");
    if (!f || url.pathname !== APS_CALLBACK_PATH) return send(404, "Not found", "No sign-in is waiting.");
    // Only the browser coming back to the exact callback address (stops DNS rebinding).
    if (host !== `127.0.0.1:${f.port}` && host !== `localhost:${f.port}`) return send(421, "Wrong address", "This address is not the callback.");
    const state = url.searchParams.get("state") ?? "";
    // A request without the right state is not from our sign-in: refuse it and keep waiting.
    if (!sameState(state, f.state)) return send(400, "Sign-in not accepted", "The answer did not match the sign-in this app started. Close this tab and press Sign in again in T3Lab Harness.");
    const error = url.searchParams.get("error");
    if (error) {
      this.lastError = `Autodesk did not sign you in: ${url.searchParams.get("error_description") ?? error}`;
      this.endFlowKeepingResponse(f);
      this.o.onChange?.();
      return send(400, "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    }
    const code = url.searchParams.get("code");
    if (!code) return send(400, "Sign-in not accepted", "Autodesk sent no code.");
    const redirectUri = apsCallbackUrl(f.port);
    this.endFlowKeepingResponse(f);
    const { clientId } = f;
    try {
      await this.tokenRequest(new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: f.verifier, redirect_uri: redirectUri }), "sign-in", clientId);
      send(200, "Signed in to Autodesk", "You can close this tab and go back to T3Lab Harness.");
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      send(400, "Not signed in", this.lastError.replace(/[<>&]/g, ""));
    } finally {
      this.o.onChange?.();
    }
  }

  /** Stops waiting for callbacks; the open response still gets its answer. */
  private endFlowKeepingResponse(f: Flow): void {
    if (this.flow !== f) return;
    this.flow = undefined;
    clearTimeout(f.timer);
    f.server.close();
  }

  /** `clientId`: the app the request is for. `refresh`: the refresh token used, when it is not a new sign-in. */
  private async tokenRequest(body: URLSearchParams, purpose: string, clientId: string, refresh?: string): Promise<string> {
    const res = await this.request("POST", `${this.baseUrl}/authentication/v2/token`, purpose, { body });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string; developerMessage?: string };
    if (!res.ok || !j.access_token) {
      const why = j.error_description ?? j.developerMessage ?? j.error ?? `HTTP ${res.status}`;
      throw new ApsError(res.status === 400 || res.status === 401 ? "unauthorized" : "internal", `Autodesk refused the token request: ${why}`);
    }
    if (refresh === undefined ? clientId !== this.clientId : refresh !== this.tokens.refresh) throw new ApsError("unauthorized", SIGN_IN_AGAIN);
    // A new sign-in never keeps the refresh token of another app.
    const kept = this.usable || refresh !== undefined ? this.tokens.refresh : undefined;
    if (this.tokens.refresh && !kept && !j.refresh_token) this.secrets.save(APS_REFRESH_SECRET, null);
    this.tokens = { access: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000, refresh: j.refresh_token ?? kept, issuer: clientId };
    // APS returns a new refresh token on every exchange; the old one stops working, so save the new one.
    if (j.refresh_token) this.secrets.save(APS_REFRESH_SECRET, j.refresh_token);
    this.persist();
    this.lastError = undefined;
    return j.access_token;
  }

  /** A valid access token, refreshed when needed. Only called from a user action or an agent tool the user started. */
  async accessToken(): Promise<string> {
    if (this.holdsTokens && !this.usable) throw new ApsError("unauthorized", SIGN_IN_AGAIN);
    const t = this.tokens;
    if (t.access && t.expiresAt && t.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return t.access;
    if (!t.refresh) throw new ApsError("unauthorized", "Not signed in to Autodesk. Sign in in Connections → Apps & MCP → Autodesk Docs.");
    return this.refresh();
  }

  /** Uses the refresh token once; parallel callers share the same request. */
  refresh(): Promise<string> {
    this.refreshing ??= (async () => {
      const refresh = this.tokens.refresh;
      if (refresh && !this.usable) throw new ApsError("unauthorized", SIGN_IN_AGAIN);
      const clientId = this.clientId;
      if (!refresh || !clientId) throw new ApsError("unauthorized", "Not signed in to Autodesk. Sign in in Connections → Apps & MCP → Autodesk Docs.");
      try {
        const access = await this.tokenRequest(new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: refresh, scope: APS_SCOPES.join(" ") }), "refresh", clientId, refresh);
        // The policy may have changed while Autodesk answered: the new tokens are kept for their own app, not used.
        if (this.usable) return access;
      } catch (err) {
        if (err instanceof ApsError && err.code === "unauthorized" && this.tokens.refresh === refresh) {
          // The refresh token was revoked or has expired: sign in again.
          this.forget();
          this.lastError = "Your Autodesk sign-in has expired. Sign in again.";
          this.o.onChange?.();
        }
        throw err;
      }
      throw new ApsError("unauthorized", SIGN_IN_AGAIN);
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
    if (had) this.secrets.save(APS_REFRESH_SECRET, null);
  }

  /** Revokes both tokens at Autodesk (public client: client_id and token_type_hint in the body), then forgets them. */
  async signOut(): Promise<ApsStatus & { revoked: boolean }> {
    this.endFlow();
    const { access, refresh } = this.tokens;
    let revoked = true;
    // Revoked with the app they were issued to, which may not be the one in use now.
    const clientId = this.tokens.issuer ?? this.clientId;
    if (clientId) {
      for (const [token, hint] of [[refresh, "refresh_token"], [access, "access_token"]] as const) {
        if (!token) continue;
        try {
          const res = await this.request("POST", `${this.baseUrl}/authentication/v2/revoke`, "sign-out", { body: new URLSearchParams({ token, token_type_hint: hint, client_id: clientId }) });
          if (!res.ok) revoked = false;
        } catch {
          revoked = false;
        }
      }
    }
    this.forget();
    this.secrets.save(APS_REFRESH_SECRET, null);
    this.lastError = revoked ? undefined : "Signed out here. Autodesk did not confirm that the tokens were revoked.";
    this.o.onChange?.();
    return { ...this.status(), revoked };
  }

  close(): void {
    this.endFlow();
  }
}
