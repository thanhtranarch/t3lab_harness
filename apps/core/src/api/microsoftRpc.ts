/**
 * Microsoft 365 sign-in (BA12) and phone pairing with the account (BA45): `microsoft.*`,
 * `devices.microsoftPairPending` and `devices.microsoftPairRespond`. All of them are for the person
 * at the PC only (USER_ONLY_METHODS, DEVICE_NEVER_METHODS): a paired phone and the CLI get none.
 */
import { MicrosoftRequestSchemas, type MicrosoftResults, type MsExtraScope, type RpcError } from "@t3lab/protocol";
import { MicrosoftError, type MicrosoftAuth } from "../microsoft/auth.js";
import type { MicrosoftPairing } from "../microsoft/pairing.js";

export const isMicrosoftRpc = (m: string): boolean => Object.hasOwn(MicrosoftRequestSchemas, m);

export class MicrosoftRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface MicrosoftRpcDeps {
  auth?: MicrosoftAuth;
  pairing?: MicrosoftPairing;
}

export async function microsoftRpc(d: MicrosoftRpcDeps, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (!isMicrosoftRpc(method)) throw new MicrosoftRpcError("unknown_method", `Unknown method: ${method}`);
  const auth = d.auth;
  if (!auth) throw new MicrosoftRpcError("internal", "Microsoft 365 is not available in this setup");
  try {
    switch (method) {
      case "microsoft.status":
        return auth.status() satisfies MicrosoftResults["microsoft.status"];
      case "microsoft.setClient": {
        const q = params as { clientId: string; tenant?: string };
        return auth.setClient(q.clientId, q.tenant) satisfies MicrosoftResults["microsoft.setClient"];
      }
      case "microsoft.signIn": {
        const q = params as { open: boolean; scopes?: MsExtraScope[]; connect?: boolean };
        return (await auth.signIn(q.open, q.scopes ?? [], q.connect)) satisfies MicrosoftResults["microsoft.signIn"];
      }
      case "microsoft.cancelSignIn":
        return auth.cancelSignIn() satisfies MicrosoftResults["microsoft.cancelSignIn"];
      case "microsoft.signOut":
        return auth.signOut() satisfies MicrosoftResults["microsoft.signOut"];
      case "microsoft.setPhonePairing":
        return auth.setPhonePairing((params as { enabled: boolean }).enabled) satisfies MicrosoftResults["microsoft.setPhonePairing"];
      case "devices.microsoftPairPending":
        return (d.pairing?.pending() ?? []) satisfies MicrosoftResults["devices.microsoftPairPending"];
      case "devices.microsoftPairRespond": {
        const q = params as { pairId: string; allow: boolean };
        if (!d.pairing?.respond(q.pairId, q.allow)) throw new MicrosoftRpcError("not_found", "This phone is no longer waiting (it expired or was answered).");
        return { ok: true } satisfies MicrosoftResults["devices.microsoftPairRespond"];
      }
    }
  } catch (err) {
    if (err instanceof MicrosoftError) throw new MicrosoftRpcError(err.code, err.message);
    throw err;
  }
  throw new MicrosoftRpcError("unknown_method", `Unknown method: ${method}`);
}
