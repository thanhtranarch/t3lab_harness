/**
 * Microsoft 365 sign-in (roadmap/ab-bim-assistant.md AB.4 "Outlook mail" / "Outlook calendar",
 * AB.9, cards BA12, BA13 and BA45): the user's company (Entra work) account, through an Entra app
 * their IT registers. OAuth 2.0 authorization code with PKCE as a public client (no secret), a
 * loopback redirect the Core opens only while a sign-in waits, and the refresh token in the OS
 * keychain through the Shell. Nothing goes to a T3Lab server: there is none.
 *
 * Connect (CN02) makes at most two requests: the base set, which always works alone, then every
 * read scope of the sources at once. One source can still be asked for alone (incremental consent).
 *
 * Who may consent (roadmap/ai-one-click-connect.md AI.3.2): the base set, the user alone. In a tenant
 * on Microsoft's managed consent setting (the default for new tenants) Mail.Read, Calendars.Read,
 * Chat.Read and Tasks.Read need an admin once; ChannelMessage.Read.All needs one in every tenant. An
 * older tenant may let its users consent to the others alone. grantedScopes is what Microsoft gave.
 *
 * Like aps.ts, this file must not import api.ts at run time (api.ts spreads the schemas).
 */
import { z } from "zod";

/** Microsoft's sign-in host (the Microsoft identity platform v2 endpoints). */
export const MS_AUTHORITY = "https://login.microsoftonline.com";
/** Microsoft Graph v1.0. */
export const MS_GRAPH_BASE = "https://graph.microsoft.com/v1.0";
/** Without a tenant id the sign-in takes any work or school account ("organizations"). */
export const MS_DEFAULT_TENANT = "organizations";
/** Asked for at the first sign-in: who you are, and a refresh token. */
export const MS_BASE_SCOPES = ["openid", "profile", "offline_access", "User.Read"] as const;
/** The Outlook source. Usually an admin consents once (see above). Read-only: nothing is ever written to Outlook. */
export const MS_OUTLOOK_SCOPES = ["Mail.Read", "Calendars.Read"] as const;
/** Teams channels (BA14). ChannelMessage.Read.All needs an admin's consent in every tenant. */
export const MS_TEAMS_SCOPES = ["Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Read.All"] as const;
/** Chats pinned to a project (BA21). Usually an admin consents once (see above). */
export const MS_CHAT_SCOPES = ["Chat.Read"] as const;
/** To Do lists and Planner plans (BA25). Usually an admin consents once (see above). */
export const MS_TASK_SCOPES = ["Tasks.Read"] as const;
/** Every scope beyond the base ones, all read-only. */
export const MS_EXTRA_SCOPES = [...MS_OUTLOOK_SCOPES, ...MS_TEAMS_SCOPES, ...MS_CHAT_SCOPES, ...MS_TASK_SCOPES] as const;
export type MsExtraScope = (typeof MS_EXTRA_SCOPES)[number];

/** What the account gives, and what it waits for until Microsoft grants its scopes (CN02): the sign-in alone, or the company's IT once. */
export interface MsSource {
  id: "phone" | "outlook" | "chats" | "tasks" | "channels";
  scopes: readonly MsExtraScope[];
  needs: "sign-in" | "it";
}
export const MS_SOURCES: readonly MsSource[] = [
  { id: "phone", scopes: [], needs: "sign-in" },
  { id: "outlook", scopes: MS_OUTLOOK_SCOPES, needs: "it" },
  { id: "chats", scopes: MS_CHAT_SCOPES, needs: "it" },
  { id: "tasks", scopes: MS_TASK_SCOPES, needs: "it" },
  { id: "channels", scopes: MS_TEAMS_SCOPES, needs: "it" },
];
/** The keychain name of the refresh token (the Shell's allow-list in secrets.rs has it as Core-writable). */
export const MS_REFRESH_SECRET = "T3_MS_REFRESH_TOKEN";
/** Phone pairing with the Microsoft account (BA45): the device authorization grant on the Core. */
export const MS_PAIR_START_ROUTE = "/api/pair/microsoft/start";
export const MS_PAIR_POLL_ROUTE = "/api/pair/microsoft/poll";
/** A Microsoft pairing attempt never lives longer than this, whatever the device code says. */
export const MS_PAIR_MAX_MS = 15 * 60_000;

/** An Entra tenant: "organizations", or a tenant id (GUID) or verified domain the user typed. */
export const MsTenantSchema = z.string().trim().min(2).max(100).regex(/^[A-Za-z0-9.-]+$/, "a tenant id (GUID), a domain, or organizations");
/**
 * The tenant in the IT policy (`microsoftTenant`), stricter than what a user may type: a tenant id
 * (GUID), a domain name, or "organizations". policy.rs in the Shell checks the same.
 */
export const MsPolicyTenantSchema = z.string().trim().max(100).regex(
  /^(?:organizations|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}|(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)$/,
  "a tenant id (GUID), a domain, or organizations",
);
/** An Entra Application (client) ID: a GUID. */
export const MsClientIdSchema = z.string().trim().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, "the Application (client) ID is a GUID");

/** One request to Microsoft, for Settings → Network calls. No query string, no token. */
export interface MicrosoftCallRecord {
  at: string;
  method: string;
  host: string;
  path: string;
  status: number | "error";
  /** "sign-in", "refresh", "mail", "calendar", "folders", "pair". */
  purpose: string;
}

/** The signed-in account, from the id_token's claims. */
export interface MicrosoftAccount {
  name?: string;
  /** preferred_username: usually the work e-mail address. */
  username?: string;
  tenantId: string;
  objectId: string;
}

export interface MicrosoftStatus {
  /** The client id and tenant in use: the IT policy's when it sets them, else the user's own, else the one this build ships with. */
  clientId?: string;
  tenant: string;
  /** Which of the two the IT policy sets (microsoftClientId, microsoftTenant): the user is not asked for them. */
  managed?: { clientId?: boolean; tenant?: boolean };
  /** The client id in use came with this T3Lab build: there is nothing to type. */
  builtIn?: boolean;
  /** A sign-in is kept, but for another app or tenant than the one in use now. It is not used: the user signs in again. */
  signInAgain?: boolean;
  /** "http://localhost": the redirect URI to register on the Entra app (Mobile and desktop platform). Entra ignores the port. */
  redirectUri: string;
  state: "no-client" | "signed-out" | "signing-in" | "signed-in";
  account?: MicrosoftAccount;
  /** Signed in, and a request for more scopes is open in the browser. The sign-in works meanwhile. */
  waitingForAccess?: boolean;
  /**
   * Signed in, and Microsoft refused the sources because an admin has to consent (CN03: AADSTS65001,
   * AADSTS90094 or consent_required). Gone once every read scope is granted, or at sign-out.
   */
  askIt?: { adminConsentUrl: string };
  /** Scopes Microsoft granted at the last sign-in or refresh. */
  grantedScopes: string[];
  /** Where the refresh token is kept: the OS keychain through the Shell, or this Core's memory only. */
  persistence: "keychain" | "memory";
  /** A saved refresh token is waiting; it is used at the first Microsoft action, not at start-up. */
  savedSignIn?: boolean;
  /** "Allow pairing with my Microsoft account" (Settings → Devices). Off by default. */
  phonePairing: boolean;
  lastError?: string;
  /** A note that is not an error (after sign-out: Microsoft has no revoke for public clients). */
  notice?: string;
  calls: MicrosoftCallRecord[];
}

/** A phone that proved it is signed in as the PC's account and waits for Allow on the PC (BA45). */
export interface MicrosoftPairRequest {
  pairId: string;
  /** The name the phone gave. */
  name: string;
  /** The account the phone signed in as (the same as the PC's). */
  username?: string;
  route?: "this-pc" | "lan" | "tailscale";
  expiresAt: string;
}

/** POST MS_PAIR_START_ROUTE → this. The phone shows the code and the address. */
export interface MicrosoftPairStart {
  pairId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: string;
}

/** POST MS_PAIR_POLL_ROUTE { pairId } → this. */
export type MicrosoftPairPoll =
  | { status: "pending"; stage: "sign-in" | "confirm" }
  | { status: "refused"; error: string }
  | { status: "paired"; token: string; device: { id: string; name: string } };

export const MicrosoftRequestSchemas = {
  "microsoft.status": z.object({}),
  /** Saves the Entra Application (client) ID and the tenant (microsoft.json, no secrets). Makes no call. UI only. */
  "microsoft.setClient": z.object({ clientId: MsClientIdSchema, tenant: MsTenantSchema.optional() }),
  /**
   * Starts a sign-in: opens the loopback redirect and returns Microsoft's sign-in address. `scopes`
   * adds those to what is already granted (incremental consent). `connect` (CN02) is the one Connect:
   * signed out, the base scopes, then in the same browser tab one request for every read scope;
   * signed in, that one request at once. A refused second request leaves the user signed in. UI only.
   */
  "microsoft.signIn": z.object({ open: z.boolean().default(false), scopes: z.array(z.enum(MS_EXTRA_SCOPES)).max(MS_EXTRA_SCOPES.length).optional(), connect: z.boolean().optional() }),
  "microsoft.cancelSignIn": z.object({}),
  /** Forgets the tokens here and in the keychain (Entra has no revoke endpoint for public clients). UI only. */
  "microsoft.signOut": z.object({}),
  /** "Allow pairing with my Microsoft account" on or off (BA45). UI only. */
  "microsoft.setPhonePairing": z.object({ enabled: z.boolean() }),
  /** Phones waiting for Allow after they proved the same Microsoft account (BA45). UI only. */
  "devices.microsoftPairPending": z.object({}),
  /** Allow or refuse a waiting phone. Only Allow makes a device token. UI only. */
  "devices.microsoftPairRespond": z.object({ pairId: z.string().min(10).max(100), allow: z.boolean() }),
} as const;

export interface MicrosoftResults {
  "microsoft.status": MicrosoftStatus;
  "microsoft.setClient": MicrosoftStatus;
  "microsoft.signIn": { authorizeUrl: string; redirectUri: string; opened: boolean; scopes: string[] };
  "microsoft.cancelSignIn": MicrosoftStatus;
  "microsoft.signOut": MicrosoftStatus;
  "microsoft.setPhonePairing": MicrosoftStatus;
  "devices.microsoftPairPending": MicrosoftPairRequest[];
  "devices.microsoftPairRespond": { ok: boolean };
}

/** Graph scope names without the resource prefix ("https://graph.microsoft.com/Mail.Read" → "Mail.Read"). */
export function shortScope(s: string): string {
  return s.replace(/^https:\/\/graph\.microsoft\.com\//i, "");
}
