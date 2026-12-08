/**
 * "Sign in with ChatGPT" (roadmap T50, F.12; docs/architecture.md 4.3 B, the narrow exception to
 * rule 1): a person's ChatGPT plan used as a model inside the Harness, through OpenAI's official
 * OAuth flow with PKCE for open-source clients.
 *
 * SWITCHED OFF until a client id is configured (decision QX4). No client id ships in this
 * repository. Without one the Core opens no listener, makes no call and adds no account.
 *
 * What comes from OpenAI's docs (developers.openai.com/siwc, read 2026-12-08) and what does not:
 * every constant below says "Docs:" with the page it was read on, or carries `[VERIFY]` when the
 * docs did not say it and the value is our best reading. Nothing here is invented silently.
 */
import { z } from "zod";

/** The provider kind and the account id of the plan in the provider list. The IT policy's `cloudProviders` list names it. */
export const CHATGPT_PLAN_KIND = "chatgpt-plan" as const;
export const CHATGPT_PLAN_ACCOUNT_ID = "chatgpt-plan";
/** The id the remote kill switch uses (`killSwitches` in a signed catalogue file, 4.3 B rule 4). */
export const CHATGPT_PLAN_KILL_ID = "chatgpt-plan";
/** Where the configured client id is read from: the environment of the Core (owner builds and development). */
export const CHATGPT_CLIENT_ID_ENV = "T3_CHATGPT_CLIENT_ID";
/** Or a file next to the bundled Core (`resources/chatgpt-client.json`, `{ "clientId": "…" }`), which a release build ships once the owner registers. */
export const CHATGPT_CLIENT_FILE = "chatgpt-client.json";
/** The keychain name of the rotating refresh token (Core-writable through the Shell, secrets.rs). */
export const CHATGPT_REFRESH_SECRET = "T3_CHATGPT_REFRESH_TOKEN";

/** Docs (token-sharing-open-source/sign-in): the issuer, also in the sample credential record and the token `iss`. */
export const CHATGPT_ISSUER = "https://auth.openai.com";
/** Docs (sign-in): authorize endpoint. */
export const CHATGPT_AUTHORIZE_PATH = "/api/accounts/authorize";
/** Docs (sign-in, profiles-and-sessions): token endpoint, for the code and for refresh. */
export const CHATGPT_TOKEN_PATH = "/api/accounts/oauth/token";
/** Docs (profiles-and-sessions): the revocation endpoint is read from here. The JWKS URI too (standard OIDC discovery; the docs name no JWKS URL [VERIFY]). */
export const CHATGPT_DISCOVERY_PATH = "/.well-known/openid-configuration";
/** Docs (sign-in, models-and-inference): the `resource` parameter and the inference base URL. Never ChatGPT's `backend-api`. */
export const CHATGPT_API_BASE = "https://api.openai.com/v1";
/** Docs (sign-in): identity scopes plus the plan-usage scopes. */
export const CHATGPT_SCOPES = ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"] as const;
/** The scope without which no inference request is allowed (errors-and-recovery: "repeat OAuth with the complete requested scope set"). */
export const CHATGPT_PLAN_SCOPE = "chatgpt.tokens.use.direct";
/** Docs (sign-in): the loopback callback path; "only the port may vary", host 127.0.0.1, never `localhost`. */
export const CHATGPT_CALLBACK_PATH = "/auth/callback";
/** Docs (sign-in): the client id an open-source client sends for its first registration of a user-defined agent. */
export const CHATGPT_DYNAMIC_CLIENT_ID = "dynamic_agent_client";
/** The `agent_name_hint` sent on a first registration (docs: "your app's name"). */
export const CHATGPT_AGENT_NAME = "T3Lab Harness";
/** Docs (token-reference): access tokens live one hour. Used when the response has no `expires_in`. */
export const CHATGPT_DEFAULT_EXPIRES_IN = 3600;
/**
 * The ID token's signing algorithm. [VERIFY] The docs say "verify its signature against OpenAI's
 * published JWKS" but do not name the algorithm; RS256 is the OIDC default. Any other `alg` is refused.
 */
export const CHATGPT_ID_TOKEN_ALGS = ["RS256"] as const;

export const chatgptCallbackUrl = (port: number) => `http://127.0.0.1:${port}${CHATGPT_CALLBACK_PATH}`;

/**
 * The client id this build is configured with, or undefined (the feature is off). The environment
 * wins over the file. The value is only trimmed and checked for a sane shape; whether it is
 * `dynamic_agent_client` or an id OpenAI issued at registration is the owner's choice.
 */
export function resolveChatgptClientId(src: { env?: string | undefined; file?: string | undefined }): string | undefined {
  for (const raw of [src.env, src.file]) {
    const v = raw?.trim();
    if (v && /^[A-Za-z0-9_.:-]{3,200}$/.test(v)) return v;
  }
  return undefined;
}

/** Reads `{ "clientId": "…" }` from the text of chatgpt-client.json; anything else gives undefined. */
export function clientIdFromFile(text: string | undefined): string | undefined {
  if (!text) return undefined;
  try {
    const j = JSON.parse(text.replace(/^﻿/, "")) as { clientId?: unknown };
    return typeof j.clientId === "string" ? j.clientId : undefined;
  } catch {
    return undefined;
  }
}

/** Why the plan cannot be used, in the order they are checked; "ok" when it can. */
export type ChatgptAvailability = "no-client" | "killed" | "policy" | "ok";

/** Pure: the order matters. With no client id nothing else is even looked at (QX4: off means off). */
export function chatgptAvailability(o: { clientId: string | undefined; killed: boolean; policyAllows: boolean }): ChatgptAvailability {
  if (!o.clientId) return "no-client";
  if (o.killed) return "killed";
  if (!o.policyAllows) return "policy";
  return "ok";
}

export interface ChatgptAuthorizeParams {
  /** The issued client id when re-authorizing; the configured id for a first registration. */
  clientId: string;
  /** True on a first registration: sends `agent_name_hint` (docs: only then). */
  register: boolean;
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}

/** The authorize URL, exactly the parameters the sign-in page lists and no others. */
export function chatgptAuthorizeUrl(p: ChatgptAuthorizeParams, issuer = CHATGPT_ISSUER): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: p.clientId,
    ...(p.register ? { agent_name_hint: CHATGPT_AGENT_NAME } : {}),
    ext_agent_host_id: p.hostId,
    redirect_uri: p.redirectUri,
    scope: CHATGPT_SCOPES.join(" "),
    resource: CHATGPT_API_BASE,
    state: p.state,
    nonce: p.nonce,
    code_challenge_method: "S256",
    code_challenge: p.codeChallenge,
  });
  return `${issuer.replace(/\/+$/, "")}${CHATGPT_AUTHORIZE_PATH}?${q.toString()}`;
}

/**
 * A token endpoint failure, per errors-and-recovery:
 * - "reauth": the refresh token is unusable; clear the tokens and sign in again with the saved issued client id;
 * - "client": `invalid_client`, the client configuration is wrong;
 * - "transient": a network failure or a 5xx; keep the credentials (docs: "Do not erase credentials
 *   solely because of a temporary network or infrastructure failure");
 * - "other": anything else; the credentials are kept.
 */
export type ChatgptTokenFailure = "reauth" | "client" | "transient" | "other";

const REAUTH_CODES = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused", "subscription_sharing_invalid_user"]);

export function classifyChatgptTokenError(status: number | "network", body: unknown): ChatgptTokenFailure {
  if (status === "network" || (typeof status === "number" && status >= 500)) return "transient";
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const nested = b.error && typeof b.error === "object" ? (b.error as Record<string, unknown>) : undefined;
  const code = typeof b.error === "string" ? b.error : typeof nested?.code === "string" ? nested.code : typeof b.code === "string" ? b.code : "";
  if (REAUTH_CODES.has(code)) return "reauth";
  if (code === "invalid_client") return "client";
  return "other";
}

/** One model the plan offers, from GET /models with the plan's token. */
export interface ChatgptModel {
  slug: string;
  displayName: string;
  contextWindow?: number;
  vision?: boolean;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined);

/**
 * Docs (models-and-inference): the response has a `models` array; keep entries whose
 * `visibility` is "list", keep the server's order, show `display_name`, send `slug` as `model`.
 * [VERIFY] A response with a standard OpenAI `data` array instead is read by `id` (the docs do not
 * show it; kept so a format change does not empty the list). `context_window` and
 * `input_modalities` are read only if present [VERIFY: the docs list no such fields].
 * No model id is ever written in code: the list is whatever the account gets.
 */
export function parseChatgptModels(json: unknown): ChatgptModel[] {
  const j = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const out: ChatgptModel[] = [];
  const seen = new Set<string>();
  const push = (m: ChatgptModel) => {
    if (seen.has(m.slug)) return;
    seen.add(m.slug);
    out.push(m);
  };
  const extra = (e: Record<string, unknown>) => {
    const window = num(e.context_window);
    const mods = Array.isArray(e.input_modalities) ? e.input_modalities : undefined;
    return { ...(window ? { contextWindow: window } : {}), ...(mods ? { vision: mods.includes("image") } : {}) };
  };
  if (Array.isArray(j.models)) {
    for (const raw of j.models) {
      if (!raw || typeof raw !== "object") continue;
      const e = raw as Record<string, unknown>;
      if (e.visibility !== "list" || typeof e.slug !== "string" || !e.slug.trim()) continue;
      const name = typeof e.display_name === "string" && e.display_name.trim() ? e.display_name.trim().slice(0, 200) : e.slug;
      push({ slug: e.slug, displayName: name, ...extra(e) });
    }
    return out;
  }
  if (Array.isArray(j.data)) {
    for (const raw of j.data) {
      if (!raw || typeof raw !== "object") continue;
      const e = raw as Record<string, unknown>;
      if (typeof e.id === "string" && e.id.trim()) push({ slug: e.id, displayName: e.id, ...extra(e) });
    }
  }
  return out;
}

/**
 * Docs (errors-and-recovery, models-and-inference): plan usage limits. A request that gets one of
 * these must not be retried; the person is sent to ChatGPT settings → Usage ("Manage usage").
 */
export const CHATGPT_USAGE_CODES = ["subscription_sharing_usage_limit_exceeded", "subscription_sharing_usage_unavailable"] as const;
/** [VERIFY] The page the "Manage usage" link opens; the docs say "ChatGPT settings → Usage" without a URL. */
export const CHATGPT_USAGE_URL = "https://chatgpt.com/#settings";

/** The rule 6 refusal, shown where a run without a person would use the plan. */
export const CHATGPT_UNATTENDED_MESSAGE = "Your ChatGPT plan is used only in runs a person starts. Scheduled, background and other unattended runs cannot use it (docs/architecture.md 4.3 B rule 6). Pick an API key account for this.";

export interface ChatgptPlanStatus {
  /** "no-client" means this build has no client id: the feature is off and does nothing. */
  availability: ChatgptAvailability;
  state: "off" | "signed-out" | "signing-in" | "signed-in";
  /** The signed-in account's e-mail, from the ID token. */
  email?: string;
  /** The notice of rule 5 was accepted (once). */
  noticeAccepted: boolean;
  /** Where the refresh token is kept: the OS keychain through the Shell, or this Core's memory only. */
  persistence: "keychain" | "memory";
  expiresAt?: string;
  /** A usage-limit answer came back: show "Manage usage". */
  usageLimited?: boolean;
  usageUrl: string;
  lastError?: string;
}

export const ChatgptRequestSchemas = {
  "chatgpt.status": z.object({}),
  /**
   * Starts the sign-in: opens the loopback callback and returns OpenAI's sign-in address. Refused
   * while the feature is off. `acceptNotice` must be true the first time (rule 5). `newAccount`
   * registers again instead of re-using the saved client id (another ChatGPT account). UI only.
   */
  "chatgpt.signIn": z.object({ open: z.boolean().default(false), acceptNotice: z.boolean().default(false), newAccount: z.boolean().default(false) }),
  "chatgpt.cancelSignIn": z.object({}),
  /** Revokes the refresh token at OpenAI and forgets the tokens here and in the keychain. UI only. */
  "chatgpt.signOut": z.object({}),
} as const;

export interface ChatgptResults {
  "chatgpt.status": ChatgptPlanStatus;
  "chatgpt.signIn": { authorizeUrl: string; callbackUrl: string; opened: boolean };
  "chatgpt.cancelSignIn": ChatgptPlanStatus;
  "chatgpt.signOut": ChatgptPlanStatus & { revoked: boolean };
}
