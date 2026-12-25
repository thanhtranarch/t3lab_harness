/**
 * OAuth sign-in for a remote MCP server (MCP authorization spec: protected resource metadata,
 * authorization server metadata, PKCE). Used by URL extensions that say `oauth: true`, such as the
 * Revizto MCP server, where the user signs in with their own account instead of pasting a key.
 *
 * How the server learns who we are, in order: a Client ID Metadata Document (the client id is the
 * address of a small public file on our site, no secret), dynamic client registration, then a
 * client id typed for that server (`oauthClientId`).
 *
 * The SDK does the protocol (discovery, registration, code exchange, refresh). This file gives it
 * the client side: a loopback redirect the Core opens only while a sign-in waits (RFC 8252 7.3),
 * and a place for the client registration and the tokens. They are one JSON value per server,
 * saved through the Shell's keychain as `T3_MCP_OAUTH_<ID>` when the app runs in the Shell, and
 * kept in memory otherwise (browser / dev mode: sign in again after a restart).
 *
 * A connection that starts without a valid token never opens the browser by itself: the server
 * waits in "Sign in needed" until the user presses Sign in.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { WEB_SHELL_ORIGIN } from "@t3lab/protocol";
import { openInBrowser } from "../aps/auth.js";
import type { SecretSink } from "../aps/secretSink.js";

/** The keychain name of a server's OAuth state: `revizto-eu` → `T3_MCP_OAUTH_REVIZTO_EU`. The Shell computes the same. */
export function mcpOAuthSecretName(id: string): string {
  return `T3_MCP_OAUTH_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export const MCP_OAUTH_CALLBACK_PATH = "/mcp/oauth/callback";
/** Our Client ID Metadata Document: apps/site/oauth/client.json, served by the site. */
export const MCP_OAUTH_CLIENT_ID_URL = `${WEB_SHELL_ORIGIN}/oauth/client.json`;
/**
 * The loopback ports of the sign-in, tried in order. The document lists a redirect URI for each and
 * a server matches them exactly, so a change here needs the same change in client.json (deployed
 * first). 47381-47383 and 47390-47399 belong to other listeners (webShell.ts).
 */
export const MCP_OAUTH_PORTS: readonly number[] = [47384, 47385, 47386, 47387];
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

/** What is kept between runs for one server. */
interface Saved {
  /** The server URL it was made for: another URL starts over (a new registration). */
  serverUrl: string;
  /** The loopback port the client was registered with (its redirect URI). */
  port?: number;
  client?: OAuthClientInformationMixed;
  /** The client id was typed by the user (not our document, not a registration). */
  typed?: boolean;
  tokens?: OAuthTokens;
}

export type McpOAuthState = "signed_in" | "signed_out" | "signing_in";

export interface McpOAuthOptions {
  id: string;
  label: string;
  serverUrl: string;
  /** A client id the server's owner gave, for a server that takes neither our document nor a registration. */
  clientId?: string;
  secrets: SecretSink;
  openUrl?: (url: string) => boolean;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Called when the state changes (signed in, signed out). */
  onChange?: () => void;
}

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{background:#0E0E10;color:#ECECEF;font:13px/1.45 Inter,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}main{max-width:420px}h1{font:600 20px 'Barlow Condensed',sans-serif}p{color:#A1A1AA}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Two issuer addresses, compared as URLs; a slash at the end does not matter. */
function sameIssuer(a: string, b: string): boolean {
  const norm = (s: string) => (URL.canParse(s) ? new URL(s).href : s).replace(/\/$/, "");
  return norm(a) === norm(b);
}

/**
 * Checks the `iss` of a sign-in answer (RFC 9207), so a code from one authorization server is never
 * sent to another. It must be the issuer of the metadata we used, and that metadata must be the
 * issuer's own (RFC 8414 3.3). Missing is fine unless the server says it always sends it.
 */
export function issuerMatches(iss: string | null, used: OAuthDiscoveryState | undefined): boolean {
  const meta = used?.authorizationServerMetadata as (Record<string, unknown> & { issuer: string }) | undefined;
  if (iss === null) return meta?.authorization_response_iss_parameter_supported !== true;
  if (!used) return false;
  if (!meta) return sameIssuer(iss, used.authorizationServerUrl);
  return iss === meta.issuer && sameIssuer(meta.issuer, used.authorizationServerUrl);
}

interface Flow {
  server: Server;
  port: number;
  state: string;
  timer: NodeJS.Timeout;
  done: Promise<string>;
  resolve: (code: string) => void;
  reject: (err: Error) => void;
}

/** One server's sign-in. Give `provider` to the HTTP transport; call signIn() when the user asks. */
export class McpOAuth {
  private saved: Saved;
  private verifier: string | undefined;
  /** Only a sign-in the user started may open the browser. */
  private interactive = false;
  private flow: Flow | undefined;
  /** The authorization server of the waiting sign-in: the code goes back to the one it came from. */
  private discovery: OAuthDiscoveryState | undefined;
  private lastError: string | undefined;
  readonly provider: OAuthClientProvider;

  constructor(private readonly o: McpOAuthOptions) {
    this.saved = this.load();
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.provider = {
      get redirectUrl() {
        return self.redirectUrl();
      },
      get clientMetadataUrl() {
        // Only with a redirect URI the document lists.
        return self.flow && MCP_OAUTH_PORTS.includes(self.flow.port) ? MCP_OAUTH_CLIENT_ID_URL : undefined;
      },
      get clientMetadata(): OAuthClientMetadata {
        return {
          client_name: "T3Lab Harness",
          redirect_uris: [self.redirectUrl() ?? `http://127.0.0.1${MCP_OAUTH_CALLBACK_PATH}`],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        };
      },
      state: () => self.flow?.state ?? randomBytes(16).toString("base64url"),
      clientInformation: () => self.saved.client,
      saveClientInformation: (client) => {
        const { typed: _typed, ...rest } = self.saved;
        self.saved = { ...rest, client, ...(self.flow ? { port: self.flow.port } : {}) };
        self.persist();
      },
      tokens: () => self.saved.tokens,
      saveTokens: (tokens) => {
        // A refresh answer may leave the refresh token out: keep the old one.
        const refresh = tokens.refresh_token ?? self.saved.tokens?.refresh_token;
        self.saved = { ...self.saved, tokens: { ...tokens, ...(refresh ? { refresh_token: refresh } : {}) } };
        self.persist();
      },
      redirectToAuthorization: (url) => {
        if (!self.interactive || !self.flow) return;
        if (!/^https:\/\//i.test(url.href) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url.href)) {
          self.flow.reject(new Error(`The server asked to sign in at a page that is not https: ${url.origin}`));
          return;
        }
        if (!(self.o.openUrl ?? openInBrowser)(url.href)) self.flow.reject(new Error("Could not open the browser for the sign-in."));
      },
      saveCodeVerifier: (v) => {
        self.verifier = v;
      },
      codeVerifier: () => {
        if (!self.verifier) throw new Error("No sign-in is waiting.");
        return self.verifier;
      },
      discoveryState: () => (self.flow ? self.discovery : undefined),
      saveDiscoveryState: (d) => {
        if (self.flow) self.discovery = d;
      },
      invalidateCredentials: (scope) => {
        if (scope === "all" || scope === "client") self.saved = { serverUrl: self.o.serverUrl };
        else if (scope === "tokens") delete self.saved.tokens;
        else if (scope === "verifier") self.verifier = undefined;
        else if (scope === "discovery") self.discovery = undefined;
        if (scope !== "verifier" && scope !== "discovery") self.persist();
      },
    };
  }

  get serverUrl(): string {
    return this.o.serverUrl;
  }

  get clientId(): string | undefined {
    return this.o.clientId;
  }

  get state(): McpOAuthState {
    if (this.flow) return "signing_in";
    return this.saved.tokens?.access_token ? "signed_in" : "signed_out";
  }

  get error(): string | undefined {
    return this.lastError;
  }

  /** The redirect URI: the waiting loopback, else the port the client was registered with. */
  private redirectUrl(): string | undefined {
    const port = this.flow?.port ?? this.saved.port;
    return port ? `http://127.0.0.1:${port}${MCP_OAUTH_CALLBACK_PATH}` : undefined;
  }

  private load(): Saved {
    const raw = this.o.secrets.initial(mcpOAuthSecretName(this.o.id));
    if (raw) {
      try {
        const v = JSON.parse(raw) as Saved;
        if (v && typeof v === "object" && v.serverUrl === this.o.serverUrl && !(v.typed && v.client?.client_id !== this.o.clientId)) return v;
      } catch {
        // A broken value starts over.
      }
    }
    return { serverUrl: this.o.serverUrl };
  }

  private persist(): void {
    const empty = !this.saved.client && !this.saved.tokens;
    this.o.secrets.save(mcpOAuthSecretName(this.o.id), empty ? null : JSON.stringify(this.saved));
    this.o.onChange?.();
  }

  /**
   * Opens the browser at the server's sign-in page and waits for the answer on the loopback.
   * Resolves when tokens are saved; the caller then reconnects. Throws when the user does not
   * finish within the time, the state does not match, or the server refuses.
   */
  async signIn(): Promise<void> {
    if (this.flow) throw new Error(`A sign-in to ${this.o.label} is already waiting in the browser.`);
    this.lastError = undefined;
    const flow = await this.listen(this.saved.port);
    if (this.saved.port !== flow.port && this.saved.client) {
      // Our document and a typed id hold for every port of the list. A client registered for another
      // port cannot use this redirect URI: register again.
      const anyPort = (this.saved.typed || this.saved.client.client_id === MCP_OAUTH_CLIENT_ID_URL) && MCP_OAUTH_PORTS.includes(flow.port);
      this.saved = anyPort ? { ...this.saved, port: flow.port } : { serverUrl: this.o.serverUrl };
    }
    this.flow = flow;
    this.discovery = undefined;
    this.interactive = true;
    this.o.onChange?.();
    try {
      const fetchFn = this.o.fetch;
      const start = () => auth(this.provider, { serverUrl: this.o.serverUrl, ...(fetchFn ? { fetchFn } : {}) });
      const first = await start().catch((err: unknown) => {
        this.useTypedClient(flow, err);
        return start();
      });
      if (first === "REDIRECT") {
        const code = await flow.done;
        await auth(this.provider, { serverUrl: this.o.serverUrl, authorizationCode: code, ...(fetchFn ? { fetchFn } : {}) });
      }
      if (!this.saved.tokens?.access_token) throw new Error(`${this.o.label} did not give a token.`);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.interactive = false;
      this.verifier = undefined;
      this.discovery = undefined;
      this.close(flow);
      this.o.onChange?.();
    }
  }

  /**
   * The server took neither our document nor a registration: takes the typed client id for the next
   * try. Throws when that was not the problem, or when there is no typed id.
   */
  private useTypedClient(flow: Flow, err: unknown): void {
    const used = this.discovery;
    const client = this.saved.client;
    if (!used || (client && (!client.issuer || sameIssuer(client.issuer, used.authorizationServerUrl)))) throw err;
    if (this.o.clientId) {
      this.saved = { serverUrl: this.o.serverUrl, port: flow.port, client: { client_id: this.o.clientId, issuer: used.authorizationServerUrl }, typed: true };
      return;
    }
    const meta = used.authorizationServerMetadata;
    if (!meta || meta.registration_endpoint) throw err;
    if (meta.client_id_metadata_document_supported) throw new Error(`The sign-in ports ${MCP_OAUTH_PORTS.join(", ")} on this PC are in use. Close the program that uses them and try again.`);
    throw new Error(`${this.o.label} does not let new apps sign in by themselves. Ask its owner for a client id for T3Lab Harness, then type it under Client ID in this server's settings (Connections, MCP servers).`);
  }

  /** Cancels a waiting sign-in. */
  cancel(): void {
    this.flow?.reject(new Error("The sign-in was cancelled."));
  }

  /** Forgets the tokens (the client registration stays, so the next sign-in is quicker). */
  signOut(): void {
    this.cancel();
    delete this.saved.tokens;
    this.persist();
  }

  /** Forgets everything, e.g. when the extension is removed. */
  forget(): void {
    this.cancel();
    this.saved = { serverUrl: this.o.serverUrl };
    this.persist();
  }

  private close(flow: Flow): void {
    clearTimeout(flow.timer);
    flow.server.close();
    if (this.flow === flow) this.flow = undefined;
  }

  /** A loopback listener on 127.0.0.1: the given port when free, else one of the fixed ports, else any free port. */
  private async listen(port: number | undefined): Promise<Flow> {
    let resolve!: (code: string) => void;
    let reject!: (err: Error) => void;
    const done = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    done.catch(() => {});
    const state = randomBytes(16).toString("base64url");
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (u.pathname !== MCP_OAUTH_CALLBACK_PATH) {
        res.writeHead(404).end();
        return;
      }
      const send = (status: number, title: string, text: string) => {
        res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page(title, text));
      };
      const err = u.searchParams.get("error");
      const code = u.searchParams.get("code");
      const got = u.searchParams.get("state") ?? "";
      if (!sameText(got, state)) {
        send(400, "Sign-in not accepted", "This answer does not belong to the sign-in T3Lab Harness started. Start it again in the app.");
        return;
      }
      if (!issuerMatches(u.searchParams.get("iss"), this.discovery)) {
        send(400, "Sign-in not accepted", "This answer comes from another sign-in server than the one T3Lab Harness asked. Start it again in the app.");
        reject(new Error(`The sign-in answer did not come from the sign-in server of ${this.o.label}.`));
        return;
      }
      if (err) {
        const why = u.searchParams.get("error_description") ?? err;
        send(400, "Sign-in refused", esc(why));
        reject(new Error(`${this.o.label} refused the sign-in: ${why}`));
        return;
      }
      if (!code) {
        send(400, "Sign-in not finished", "No code came back. Start the sign-in again in the app.");
        return;
      }
      send(200, "Signed in", `You can close this tab and go back to T3Lab Harness. ${esc(this.o.label)} is connecting.`);
      resolve(code);
    });
    const bind = (p: number) =>
      new Promise<number>((res, rej) => {
        server.once("error", rej);
        server.listen(p, "127.0.0.1", () => {
          server.off("error", rej);
          res((server.address() as AddressInfo).port);
        });
      });
    let bound: number | undefined;
    for (const p of new Set([...(port ? [port] : []), ...MCP_OAUTH_PORTS])) {
      bound = await bind(p).catch(() => undefined);
      if (bound) break;
    }
    bound ??= await bind(0);
    const timer = setTimeout(() => reject(new Error(`The sign-in to ${this.o.label} was not finished within ${Math.round((this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS) / 60_000)} minutes.`)), this.o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    timer.unref();
    return { server, port: bound, state, timer, done, resolve, reject };
  }
}
