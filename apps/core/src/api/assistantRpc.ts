/**
 * The BIM project assistant's RPCs (roadmap/ab-bim-assistant.md AB.6–AB.7, card BA07): `assistant.*`.
 * The params are checked by the shared schema in server.ts; the work is AssistantService's.
 *
 * Scopes: the desktop only (USER_ONLY_METHODS). Cards quote colleagues' and clients' words, so a
 * paired phone and the CLI get none of them until a phone Today tab is designed (AB.2.10).
 */
import { AssistantRequestSchemas, type AssistantCardAction, type AssistantResults, type RpcError } from "@t3lab/protocol";
import { AssistantError, type AssistantService } from "../assistant/service.js";
import { OutlookError, type OutlookSource } from "../assistant/msGraph/outlook.js";
import type { OutlookSettings } from "@t3lab/protocol";

export const isAssistantRpc = (m: string): boolean => Object.hasOwn(AssistantRequestSchemas, m);

export class AssistantRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface AssistantRpcDeps {
  assistant?: AssistantService;
  /** The Outlook source (BA13): assistant.outlook.*. */
  outlook?: OutlookSource;
}

export async function assistantRpc(d: AssistantRpcDeps, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (!isAssistantRpc(method)) throw new AssistantRpcError("unknown_method", `Unknown method: ${method}`);
  const a = d.assistant;
  if (!a) throw new AssistantRpcError("internal", "The assistant is not available in this setup");
  try {
    if (method.startsWith("assistant.outlook.")) {
      const o = d.outlook;
      if (!o) throw new AssistantRpcError("internal", "Outlook is not available in this setup");
      switch (method) {
        case "assistant.outlook.folders":
          return (await o.folders()) satisfies AssistantResults["assistant.outlook.folders"];
        case "assistant.outlook.get":
          return o.state((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.outlook.get"];
        case "assistant.outlook.set": {
          const q = params as { projectId: string; settings: OutlookSettings };
          return o.set(q.projectId, q.settings) satisfies AssistantResults["assistant.outlook.set"];
        }
      }
    }
    switch (method) {
      case "assistant.cards": {
        const q = params as { projectId: string | null; closed?: boolean };
        return a.cards(q.projectId, { ...(q.closed ? { closed: true } : {}) }) satisfies AssistantResults["assistant.cards"];
      }
      case "assistant.card":
        return a.card((params as { id: string }).id) satisfies AssistantResults["assistant.card"];
      case "assistant.setState": {
        const q = params as { id: string; action?: AssistantCardAction; reason?: string; read?: boolean };
        return a.setState(q.id, q.action ? { action: q.action, ...(q.reason ? { reason: q.reason } : {}) } : { read: !!q.read }) satisfies AssistantResults["assistant.setState"];
      }
      case "assistant.correct": {
        const q = params as { id: string; zoneId?: string | null; discipline?: string | null; alias?: string };
        return a.correct(q.id, q) satisfies AssistantResults["assistant.correct"];
      }
      case "assistant.order": {
        const q = params as { id: string; pinned?: boolean; manualOrder?: number | null };
        return a.order(q.id, q) satisfies AssistantResults["assistant.order"];
      }
      case "assistant.scan":
        return (await a.scan((params as { projectId?: string }).projectId)) satisfies AssistantResults["assistant.scan"];
    }
  } catch (err) {
    if (err instanceof AssistantError || err instanceof OutlookError) throw new AssistantRpcError(err.code, err.message);
    throw err;
  }
  throw new AssistantRpcError("unknown_method", `Unknown method: ${method}`);
}
