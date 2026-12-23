/**
 * Autodesk Platform Services (APS) and ACC / BIM 360 Docs (docs/architecture.md 6.7 "APS").
 * Sign-in is OAuth 2.0 three-legged with PKCE as a public client: the user's own APS app
 * Client ID, no client secret. Every APS call follows a user action and is listed in
 * Settings → Network calls.
 */
import { z } from "zod";

/** Path of the loopback redirect the Core serves during a sign-in. */
export const APS_CALLBACK_PATH = "/aps/callback";
/** Default port of that redirect. The callback URL must match the APS app exactly, so it is fixed (the user can change it). */
export const APS_DEFAULT_CALLBACK_PORT = 47390;
/** Scopes asked for: read files and read viewables. Nothing that writes. */
export const APS_SCOPES = ["data:read", "viewables:read"] as const;
/** Autodesk Viewer, exact version from Autodesk's CDN, loaded only when the user opens a cloud model. */
export const APS_VIEWER_VERSION = "7.131.1";
/** The page the Core serves for the APS Viewer (its own CSP, framed by the app). */
export const APS_VIEWER_ROUTE = "/aps/viewer";
/** Project-folder model files (IFC) served to the in-app viewer with the UI token. */
export const MODEL_FILE_ROUTE = "/models/file";
/** Largest file the Core downloads from ACC into the project folder. */
export const APS_MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;

export const apsCallbackUrl = (port: number) => `http://127.0.0.1:${port}${APS_CALLBACK_PATH}`;

/** An APS app's Client ID. */
export const ApsClientIdSchema = z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_-]+$/, "letters, digits, - and _ only");

/** One APS request, for Settings → Network calls. No query string, no token. */
export interface ApsCallRecord {
  at: string;
  method: string;
  host: string;
  path: string;
  status: number | "error";
  /** Why it ran: "sign-in", "refresh", "browse", "download", "viewer", "sign-out". */
  purpose: string;
}

export interface ApsStatus {
  /** The Client ID in use: the IT policy's when it sets one, else the user's own. */
  clientId?: string;
  /** The IT policy sets the Client ID (apsClientId): the user is not asked for it. */
  managed?: boolean;
  /** A sign-in is kept, but for another APS app than the one in use now. It is not used: the user signs in again. */
  signInAgain?: boolean;
  callbackPort: number;
  callbackUrl: string;
  scopes: string[];
  state: "no-client" | "signed-out" | "signing-in" | "signed-in";
  /** The access token's end, when one is held in memory. */
  expiresAt?: string;
  /** Where the refresh token is kept: the OS keychain through the Shell, or this Core's memory only. */
  persistence: "keychain" | "memory";
  /** A saved refresh token is waiting; it is used at the first APS action, not at start-up. */
  savedSignIn?: boolean;
  lastError?: string;
  calls: ApsCallRecord[];
  viewerVersion: string;
}

export type ApsNodeKind = "hub" | "project" | "folder" | "item" | "version";

/** One row of the Autodesk Docs browser. */
export interface ApsNode {
  kind: ApsNodeKind;
  id: string;
  name: string;
  hubId?: string;
  projectId?: string;
  /** "ACC", "BIM 360", "Fusion"… for hubs and projects. */
  extension?: string;
  /** Items and versions. */
  fileType?: string;
  size?: number;
  versionNumber?: number;
  modified?: string;
  modifiedBy?: string;
  /** Versions: the itemId they belong to, and the derivative URN when the model has viewables. */
  itemId?: string;
  /** Items: the latest version, which Open and Download use. */
  tipVersionId?: string;
  derivativeUrn?: string;
}

const id = z.string().min(1).max(500);

export const ApsRequestSchemas = {
  "aps.status": z.object({}),
  /** Saves the user's APS app Client ID and the callback port (aps.json, no secrets). Makes no call. UI only. */
  "aps.setClient": z.object({ clientId: ApsClientIdSchema, callbackPort: z.number().int().min(1024).max(65535).optional() }),
  /** Starts a sign-in: opens the loopback callback and returns the Autodesk sign-in address. `open` asks the Core to open the system browser. UI only. */
  "aps.signIn": z.object({ open: z.boolean().default(false) }),
  "aps.cancelSignIn": z.object({}),
  /** Revokes the tokens at Autodesk and forgets them here and in the keychain. UI only. */
  "aps.signOut": z.object({}),
  /** One level of hubs → projects → folders → items → versions. Read-only. */
  "aps.browse": z.object({
    kind: z.enum(["hubs", "projects", "folders", "contents", "versions"]),
    hubId: id.optional(),
    projectId: id.optional(),
    folderId: id.optional(),
    itemId: id.optional(),
  }),
  "aps.search": z.object({ projectId: id, folderId: id, text: z.string().trim().min(1).max(200) }),
  /** Name, size and target path of a version before downloading it. Calls APS once. UI only. */
  "aps.downloadInfo": z.object({ projectId: id, versionId: id, t3ProjectId: z.string() }),
  /** Downloads a version into the T3Lab project's folder (aps/<file name>). Needs confirm: true from the user's click. UI only. */
  "aps.download": z.object({ projectId: id, versionId: id, t3ProjectId: z.string(), confirm: z.literal(true), overwrite: z.boolean().default(false) }),
  /** A short-lived access token for the Autodesk Viewer (it runs in the app's own frame). UI only. */
  "aps.viewerToken": z.object({}),
  /** IFC files in the project folder, for the model viewer. */
  "models.list": z.object({ projectId: z.string() }),
} as const;

export interface ApsResults {
  "aps.status": ApsStatus;
  "aps.setClient": ApsStatus;
  "aps.signIn": { authorizeUrl: string; callbackUrl: string; opened: boolean };
  "aps.cancelSignIn": ApsStatus;
  "aps.signOut": ApsStatus & { revoked: boolean };
  "aps.browse": ApsNode[];
  "aps.search": ApsNode[];
  "aps.downloadInfo": { name: string; size: number | null; target: string; exists: boolean };
  "aps.download": { path: string; size: number };
  "aps.viewerToken": { accessToken: string; expiresIn: number; viewerVersion: string };
  "models.list": { path: string; size: number; modified: string }[];
}
