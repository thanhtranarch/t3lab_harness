/**
 * The scanned-table RPCs (docs/architecture.md 8.1 "Scanned tables"). Settings, stage 1 again and
 * stage 2 runs are the user's actions at the PC (USER_ONLY_METHODS); a paired phone may list
 * tables and accept or reject them (DEVICE_SCOPE_METHODS, with the check below).
 */
import { ScanTableRequestSchemas, type Method } from "@t3lab/protocol";
import type { z } from "zod";
import type { Store } from "../bus/store.js";
import { ScanTablesError, type ScanTables } from "../tables/scan.js";

export const isScanTablesRpc = (m: string) => m.startsWith("tables.scan.");

export { ScanTablesError };

type P<M extends keyof typeof ScanTableRequestSchemas> = z.infer<(typeof ScanTableRequestSchemas)[M]>;

/** Device check: no cell edits and no "back to draft" from a phone. */
export function scanTablesDeviceCheck(method: Method, q: Record<string, unknown>): string | undefined {
  if (method === "tables.scan.review" && q.action !== "accept" && q.action !== "reject") return "A phone may accept or reject a table. Edit cells at the PC.";
  return undefined;
}

export async function scanTablesRpc(d: { store: Store; scanTables?: ScanTables }, method: Method, p: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const s = d.scanTables;
  if (!s) throw new ScanTablesError("not_found", "Scanned tables are not available in this setup");
  if (method === "tables.scan.readers") return s.readers();
  const q = p as unknown as { projectId: string; path?: string };
  const project = d.store.getProject(q.projectId);
  if (!project) throw new ScanTablesError("not_found", "Project not found");
  const root = () => {
    if (!project.rootFolder) throw new ScanTablesError("bad_request", "The project has no folder. Set one in the project settings.");
    return project.rootFolder;
  };
  try {
    switch (method) {
      case "tables.scan.list":
        return await s.list(root(), q.path!);
      case "tables.scan.detect":
        return await s.detect(root(), q.path!, (p as P<"tables.scan.detect">).pages, signal);
      case "tables.scan.settings": {
        const x = p as P<"tables.scan.settings">;
        return s.settingsView(project.id, x.kbId ? { kbId: x.kbId } : { path: x.path ?? "" });
      }
      case "tables.scan.setSettings": {
        const x = p as P<"tables.scan.setSettings">;
        return await s.setSettings(project.id, x.scope, x.settings as Parameters<ScanTables["setSettings"]>[2], x.consent);
      }
      case "tables.scan.plan":
        return await s.plan(root(), project.id, q.path!, (p as P<"tables.scan.plan">).ids);
      case "tables.scan.verify":
        return await s.verify(root(), project.id, q.path!, (p as P<"tables.scan.verify">).ids, signal);
      case "tables.scan.review": {
        const x = p as P<"tables.scan.review">;
        return await s.review(root(), project.id, x.path, x.id, x.action, x.cell);
      }
      case "tables.scan.export": {
        const x = p as P<"tables.scan.export">;
        return await s.exportCsv(root(), x.path, x.id);
      }
      case "tables.scan.exportAccepted":
        return await s.exportAccepted(root(), q.path!);
      default:
        throw new ScanTablesError("bad_request", `Unknown method ${method}`);
    }
  } catch (err) {
    if (err instanceof ScanTablesError) throw err;
    throw new ScanTablesError("bad_request", err instanceof Error ? err.message : String(err));
  }
}
