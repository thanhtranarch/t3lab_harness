/** localModel.* (roadmap/q-local-model.md LM03, LM05, LM17): the free local model's settings, packs and warm-up. UI only. */
import { LocalModelRequestSchemas } from "@t3lab/protocol";
import { LocalModelError, type LocalModelService } from "../providers/localModel.js";

const METHODS = new Set(Object.keys(LocalModelRequestSchemas));
export const isLocalModelRpc = (m: string) => METHODS.has(m);

export class LocalModelRpcError extends Error {
  constructor(readonly code: "bad_request" | "not_found" | "forbidden" | "internal", message: string) {
    super(message);
  }
}

export async function localModelRpc(svc: LocalModelService | undefined, method: string, raw: Record<string, unknown>): Promise<unknown> {
  if (!svc) throw new LocalModelRpcError("not_found", "The local model service is not available in this Core");
  const schema = (LocalModelRequestSchemas as Record<string, (typeof LocalModelRequestSchemas)[keyof typeof LocalModelRequestSchemas]>)[method];
  if (!schema) throw new LocalModelRpcError("not_found", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new LocalModelRpcError("bad_request", parsed.error.issues.map((i) => i.message).join("; "));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = parsed.data as any;
  try {
    switch (method) {
      case "localModel.state":
        svc.setProbe((q as { probe?: Parameters<LocalModelService["setProbe"]>[0] }).probe);
        return svc.state();
      case "localModel.setSettings":
        return svc.setSettings(q);
      case "localModel.refreshManifest":
        return await svc.refreshManifest();
      case "localModel.installPack": {
        const p = q as { packId: string; allowMetered?: boolean };
        return await svc.installPack(p.packId, p.allowMetered);
      }
      case "localModel.pausePack":
        return svc.pausePack((q as { packId: string }).packId);
      case "localModel.removePack":
        return svc.removePack((q as { packId: string }).packId);
      case "localModel.importPacks": {
        const p = q as { path: string; packIds?: string[] };
        return await svc.importPacks(p.path, p.packIds);
      }
      case "localModel.warm": {
        const p = q as { accountId: string; model: string; chatOpen?: boolean };
        return await svc.warm(p.accountId, p.model, p.chatOpen);
      }
      case "localModel.ollamaPull": {
        const p = q as { accountId: string; model: string };
        return svc.ollamaPull(p.accountId, p.model);
      }
      case "localModel.ollamaPullStop": {
        const p = q as { accountId: string; model: string };
        return svc.stopPull(p.accountId, p.model);
      }
      case "localModel.ollamaContext": {
        const p = q as { accountId: string; model: string; contextTokens: number };
        return await svc.ollamaContext(p.accountId, p.model, p.contextTokens);
      }
    }
  } catch (err) {
    if (err instanceof LocalModelError) throw new LocalModelRpcError(err.code === "policy" ? "forbidden" : err.code === "conflict" ? "bad_request" : err.code, err.message);
    throw err;
  }
  throw new LocalModelRpcError("not_found", `Unknown method: ${method}`);
}
