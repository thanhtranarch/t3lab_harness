/**
 * The artifact RPCs (roadmap/e-artifacts.md E.8.2 A07): artifact.list, artifact.get,
 * artifact.delete and artifact.restore (A10), artifact.edit (BH07, the form of a `family`
 * artifact), artifact.create (A16, "Open as artifact"),
 * artifact.exportPdf (A17: a markdown version as PDF bytes for a download) and artifact.probeCanary
 * (A13, the sandbox probe's canary count), for the desktop UI. A paired device with the read scope
 * may list, read and export (DEVICE_SCOPE_METHODS); delete, restore, edit, create and probeCanary are the
 * person at the desktop's (USER_ONLY_METHODS and
 * DEVICE_NEVER_METHODS). The CLI token may call none of them (CLI_METHODS).
 *
 * Agents create and update artifacts with their tools (apps/core/src/tools/artifacts.ts), never
 * through these RPCs; artifact.create is the user's own, from a code block of the chat.
 */
import { ArtifactRequestSchemas, artifactFileName, type Actor, type ArtifactResults, type RpcError } from "@t3lab/protocol";
import type { z } from "zod";
import type { ArtifactFrameCanary } from "../artifacts/framePage.js";
import { ArtifactError, type ArtifactService } from "../artifacts/service.js";
import { documentPdf } from "../reports/docPdf.js";

export const isArtifactRpc = (m: string) => m.startsWith("artifact.");

export class ArtifactRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** The person at the desktop: the author of a delete, a restore and an "Open as artifact". */
const USER: Actor = { kind: "user", id: "user", label: "You" };

type P<M extends keyof typeof ArtifactRequestSchemas> = z.infer<(typeof ArtifactRequestSchemas)[M]>;

/** How a refused service call reads as an RPC error. */
function rpcCode(code: ArtifactError["code"]): RpcError["code"] {
  return code === "not_found" ? "not_found" : "bad_request";
}

export async function artifactsRpc(d: { artifacts?: ArtifactService; canary?: ArtifactFrameCanary }, method: string, raw: Record<string, unknown>, _signal: AbortSignal): Promise<unknown> {
  // The sandbox probe's canary count (Settings → Diagnostics); it needs no artifact store.
  if (method === "artifact.probeCanary") {
    if (!ArtifactRequestSchemas["artifact.probeCanary"].safeParse(raw).success) throw new ArtifactRpcError("bad_request", "Invalid params");
    return (d.canary?.snapshot() ?? { hits: 0, paths: [] }) satisfies ArtifactResults["artifact.probeCanary"];
  }
  const s = d.artifacts;
  if (!s) throw new ArtifactRpcError("internal", "Artifacts are not available in this setup");
  const schema = (ArtifactRequestSchemas as Record<string, z.ZodTypeAny>)[method];
  if (!schema) throw new ArtifactRpcError("unknown_method", `Unknown method: ${method}`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ArtifactRpcError("bad_request", parsed.error.issues[0]?.message ?? "Invalid params");
  const p = parsed.data as Record<string, unknown>;
  try {
    switch (method) {
      case "artifact.list": {
        const q = p as P<"artifact.list">;
        return s.list(q.conversationId) satisfies ArtifactResults["artifact.list"];
      }
      case "artifact.get": {
        const q = p as P<"artifact.get">;
        return s.get(q.id, q.version !== undefined ? { version: q.version } : {}) satisfies ArtifactResults["artifact.get"];
      }
      case "artifact.delete": {
        const q = p as P<"artifact.delete">;
        return s.remove(q.id, { author: USER }) satisfies ArtifactResults["artifact.delete"];
      }
      case "artifact.restore": {
        // A new version with the old text, written by the user; the title stays the latest one.
        const q = p as P<"artifact.restore">;
        const old = s.get(q.id, { version: q.version });
        return s.update(null, { id: q.id, text: old.text, baseVersion: old.artifact.latestVersion }, { author: USER }) satisfies ArtifactResults["artifact.restore"];
      }
      case "artifact.edit": {
        // The form of a `family` artifact: a new version written by the user, on the version they saw.
        const q = p as P<"artifact.edit">;
        return s.update(null, { id: q.id, text: q.text, baseVersion: q.baseVersion }, { author: USER }) satisfies ArtifactResults["artifact.edit"];
      }
      case "artifact.create": {
        // "Open as artifact" on a code block (A16): written by the user, in that chat.
        const { conversationId, ...input } = p as P<"artifact.create">;
        return s.create(conversationId, input, { author: USER }) satisfies ArtifactResults["artifact.create"];
      }
      case "artifact.exportPdf": {
        const q = p as P<"artifact.exportPdf">;
        const r = s.get(q.id, q.version !== undefined ? { version: q.version } : {});
        if (r.artifact.deletedAt) throw new ArtifactRpcError("bad_request", "This artifact was deleted; its text is gone.");
        if (r.artifact.type !== "markdown") throw new ArtifactRpcError("bad_request", `Only a markdown artifact can be saved as PDF; this one is ${r.artifact.type}.`);
        const { pdf, pages } = documentPdf({ title: r.artifact.title, content: r.text });
        return {
          name: artifactFileName(r.artifact.title, "markdown").replace(/\.md$/, ".pdf"),
          mime: "application/pdf", size: pdf.length, pages, version: r.version, base64: pdf.toString("base64"),
        } satisfies ArtifactResults["artifact.exportPdf"];
      }
      default:
        throw new ArtifactRpcError("unknown_method", `Unknown method: ${method}`);
    }
  } catch (err) {
    if (err instanceof ArtifactError) throw new ArtifactRpcError(rpcCode(err.code), err.message);
    throw err;
  }
}
