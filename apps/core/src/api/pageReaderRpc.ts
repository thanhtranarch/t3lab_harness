/**
 * The page reader RPCs (docs/architecture.md 2.7 step 3, 8.1): settings and consent, the plan
 * (cost guard) and runs. All are the user's actions at the PC (USER_ONLY_METHODS, never for a
 * device or the CLI token); an agent reads pages through the drawings.read_page tool instead.
 */
import { PageReaderRequestSchemas, type Method } from "@t3lab/protocol";
import type { z } from "zod";
import type { Store } from "../bus/store.js";
import { PageReaderError, type PageReader } from "../drawings/vision.js";

export const isPageReaderRpc = (m: string) => m.startsWith("drawings.vision.");

export { PageReaderError };

type P<M extends keyof typeof PageReaderRequestSchemas> = z.infer<(typeof PageReaderRequestSchemas)[M]>;

export async function pageReaderRpc(d: { store: Store; pageReader?: PageReader }, method: Method, p: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const r = d.pageReader;
  if (!r) throw new PageReaderError("not_found", "The page reader is not available in this setup");
  const q = p as unknown as { projectId: string; path?: string };
  const project = d.store.getProject(q.projectId);
  if (!project) throw new PageReaderError("not_found", "Project not found");
  const root = () => {
    if (!project.rootFolder) throw new PageReaderError("bad_request", "The project has no folder. Set one in the project settings.");
    return project.rootFolder;
  };
  try {
    switch (method) {
      case "drawings.vision.settings":
        return await r.viewWithSlot(project.id);
      case "drawings.vision.setSettings": {
        const x = p as P<"drawings.vision.setSettings">;
        await r.setSettings(project.id, x.settings as Parameters<PageReader["setSettings"]>[1], x.consent);
        return await r.viewWithSlot(project.id);
      }
      case "drawings.vision.plan": {
        const x = p as P<"drawings.vision.plan">;
        return await r.plan(root(), project.id, x.path, x.mode, x.pages);
      }
      case "drawings.vision.read": {
        const x = p as P<"drawings.vision.read">;
        return await r.read(root(), project.id, x.path, x.mode, x.pages, signal);
      }
      default:
        throw new PageReaderError("bad_request", `Unknown method ${method}`);
    }
  } catch (err) {
    if (err instanceof PageReaderError) throw err;
    throw new PageReaderError("bad_request", err instanceof Error ? err.message : String(err));
  }
}
