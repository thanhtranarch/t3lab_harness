import { ApsClientIdSchema } from "./aps.js";
import { MsClientIdSchema } from "./microsoft.js";

/**
 * The sign-in apps a T3Lab build ships with, so a user only presses Sign in: the Application
 * (client) ID of an Entra app and the Client ID of an APS app. Both are public client ids, never a
 * secret. None is in the repository: the owner's release build writes the file
 * (scripts/package-resources.mjs). The IT policy and the user's own id both win over these.
 */
export const SIGN_IN_APPS_FILE = "sign-in-apps.json";
/** Build variables; also read by the Core in development, never by the installed app. */
export const MS_CLIENT_ID_ENV = "T3_MS_CLIENT_ID";
export const APS_CLIENT_ID_ENV = "T3_APS_CLIENT_ID";

export interface SignInApps {
  microsoftClientId?: string;
  apsClientId?: string;
}

/** Keeps the valid ids; anything else counts as not set. */
export function signInAppsFrom(raw: unknown): SignInApps {
  if (!raw || typeof raw !== "object") return {};
  const { microsoftClientId, apsClientId } = raw as Record<string, unknown>;
  const ms = MsClientIdSchema.safeParse(microsoftClientId);
  const aps = ApsClientIdSchema.safeParse(apsClientId);
  return { ...(ms.success ? { microsoftClientId: ms.data } : {}), ...(aps.success ? { apsClientId: aps.data } : {}) };
}
