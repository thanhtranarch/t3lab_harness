/**
 * The web connector RPCs (webConnector.*; roadmap/f-web-chats.md F.6.3; task W07).
 *
 * Every method is the person at the desktop's: USER_ONLY_METHODS (the UI token) and
 * DEVICE_NEVER_METHODS (no paired phone, whatever its scopes, and never the CLI token). When the
 * IT policy turns the connector off, every method but `status` answers POLICY_OFF_MESSAGE.
 */
import { POLICY_OFF_MESSAGE, type RpcError, type WebConnectorRequestSchemas } from "@t3lab/protocol";
import type { z } from "zod";
import { WebConnectorError, type WebConnectorService } from "../web/service.js";

export const isWebConnectorRpc = (m: string) => m.startsWith("webConnector.");

export class WebConnectorRpcError extends Error {
  constructor(
    readonly code: RpcError["code"],
    message: string,
  ) {
    super(message);
  }
}

type Req<M extends keyof typeof WebConnectorRequestSchemas> = z.infer<(typeof WebConnectorRequestSchemas)[M]>;

export async function webConnectorRpc(d: { webConnector?: WebConnectorService }, method: string, p: Record<string, unknown>): Promise<unknown> {
  const svc = d.webConnector;
  if (!svc) throw new WebConnectorRpcError("internal", "The web connector is not available");
  try {
    if (method !== "webConnector.status" && !svc.allowed()) throw new WebConnectorRpcError("forbidden", POLICY_OFF_MESSAGE);
    switch (method) {
      case "webConnector.status":
        return svc.status();
      case "webConnector.setEnabled": {
        const q = p as Req<"webConnector.setEnabled">;
        return await svc.setEnabled(q.enabled, q.noticeAccepted);
      }
      case "webConnector.setAddress": {
        const q = p as Req<"webConnector.setAddress">;
        return await svc.setAddress(q.route, q.publicUrl);
      }
      case "webConnector.funnel":
        return await svc.funnel((p as Req<"webConnector.funnel">).action);
      case "webConnector.test":
        return await svc.test();
      case "webConnector.acceptNew":
        return svc.acceptNew((p as Req<"webConnector.acceptNew">).on);
      case "webConnector.pending":
        return svc.pending();
      case "webConnector.allow": {
        const q = p as Req<"webConnector.allow">;
        return svc.allow(q.requestId, q.name, q.mode);
      }
      case "webConnector.deny":
        return svc.deny((p as Req<"webConnector.deny">).requestId);
      case "webConnector.setTools":
        return svc.setTools(p as Req<"webConnector.setTools">);
      case "webConnector.setGrantMode": {
        const q = p as Req<"webConnector.setGrantMode">;
        return svc.setGrantMode(q.grantId, q.mode);
      }
      case "webConnector.revoke":
        return svc.revoke((p as Req<"webConnector.revoke">).grantId);
      case "webConnector.revokeAll":
        return svc.revokeAll();
      case "webConnector.audit":
        return svc.audit((p as Req<"webConnector.audit">).limit);
      case "webConnector.setIpFilter":
        return await svc.setIpFilter((p as Req<"webConnector.setIpFilter">).enabled);
      case "webConnector.refreshIpFilter":
        return await svc.refreshIpFilter();
      case "webConnector.clients":
        return svc.clients();
      case "webConnector.createClient":
        return svc.createClient(p as Req<"webConnector.createClient">);
      case "webConnector.deleteClient":
        return svc.deleteClient((p as Req<"webConnector.deleteClient">).clientId);
    }
  } catch (err) {
    if (err instanceof WebConnectorError) throw new WebConnectorRpcError(err.code, err.message);
    throw err;
  }
  throw new WebConnectorRpcError("unknown_method", `Unknown method ${method}`);
}
