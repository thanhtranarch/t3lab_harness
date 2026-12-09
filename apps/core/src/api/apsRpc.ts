import { RequestSchemas, type IssuePatch, type Method, type Results } from "@t3lab/protocol";
import { ApsError, type ApsAuth } from "../aps/auth.js";
import type { ApsData } from "../aps/dm.js";
import type { Store } from "../bus/store.js";
import { ClashError, listProjectFiles, type ClashService } from "../clash/service.js";
import { BcfImportError } from "../issues/bcfImport.js";
import type { IssueStore } from "../issues/store.js";
import type { ToolHost } from "../tools/host.js";

export interface ApsRpcDeps {
  store: Store;
  aps?: { auth: ApsAuth; data: ApsData };
  clashes?: ClashService;
  issues?: IssueStore;
  tools: ToolHost;
}

export const APS_RPC_PREFIXES = ["aps.", "clash.", "issues.", "models."];
export const isApsRpc = (m: string) => APS_RPC_PREFIXES.some((p) => m.startsWith(p));

/** Errors these handlers throw; the server maps them to RPC errors. */
export { ApsError, ClashError };

/**
 * The APS / ACC, model viewer and clash RPCs (v1). Every APS call here is a direct answer to a
 * user's click in the app (or a phone's read-only browse); none runs at start-up.
 */
export async function apsRpc(d: ApsRpcDeps, method: Method, raw: unknown, signal: AbortSignal): Promise<unknown> {
  const aps = () => {
    if (!d.aps) throw new ApsError("internal", "Autodesk is not available in this Core");
    return d.aps;
  };
  const clashes = () => {
    if (!d.clashes) throw new ClashError("not_found", "Clash import is not available in this Core");
    return d.clashes;
  };
  const issuesOf = () => {
    if (!d.issues) throw new ClashError("not_found", "Issues are not available in this Core");
    return d.issues;
  };
  const folderOf = (projectId: string) => {
    const p = d.store.getProject(projectId);
    if (!p) throw new ClashError("not_found", "Project not found");
    if (!p.rootFolder) throw new ClashError("bad_request", "The project has no folder. Set one in the project settings.");
    return p.rootFolder;
  };
  const parse = <M extends Method>(m: M) => RequestSchemas[m].parse(raw ?? {}) as never;

  switch (method) {
    case "aps.status":
      return aps().auth.status();
    case "aps.setClient": {
      const q: { clientId: string; callbackPort?: number } = parse("aps.setClient");
      return aps().auth.setClient(q.clientId, q.callbackPort);
    }
    case "aps.signIn":
      return aps().auth.signIn((parse("aps.signIn") as { open: boolean }).open);
    case "aps.cancelSignIn":
      return aps().auth.cancelSignIn();
    case "aps.signOut":
      return aps().auth.signOut();
    case "aps.browse": {
      const q: { kind: string; hubId?: string; projectId?: string; folderId?: string; itemId?: string } = parse("aps.browse");
      const need = (v: string | undefined, name: string) => {
        if (!v) throw new ApsError("bad_request", `${name} is required for ${q.kind}`);
        return v;
      };
      const dm = aps().data;
      switch (q.kind) {
        case "hubs":
          return dm.hubs();
        case "projects":
          return dm.projects(need(q.hubId, "hubId"));
        case "folders":
          return dm.topFolders(need(q.hubId, "hubId"), need(q.projectId, "projectId"));
        case "contents":
          return dm.contents(need(q.projectId, "projectId"), need(q.folderId, "folderId"), q.hubId);
        default:
          return dm.versions(need(q.projectId, "projectId"), need(q.itemId, "itemId"), q.hubId);
      }
    }
    case "aps.search": {
      const q: { projectId: string; folderId: string; text: string } = parse("aps.search");
      return aps().data.search(q.projectId, q.folderId, q.text);
    }
    case "aps.downloadInfo": {
      const q: { projectId: string; versionId: string; t3ProjectId: string } = parse("aps.downloadInfo");
      return aps().data.downloadInfo(q.projectId, q.versionId, folderOf(q.t3ProjectId));
    }
    case "aps.download": {
      const q: { projectId: string; versionId: string; t3ProjectId: string; overwrite: boolean } = parse("aps.download");
      return aps().data.download(q.projectId, q.versionId, folderOf(q.t3ProjectId), { overwrite: q.overwrite, signal });
    }
    case "aps.viewerToken": {
      const a = aps().auth;
      const accessToken = await a.accessToken();
      const end = a.status().expiresAt;
      return { accessToken, expiresIn: end ? Math.max(60, Math.floor((Date.parse(end) - Date.now()) / 1000)) : 3000, viewerVersion: a.status().viewerVersion } satisfies Results["aps.viewerToken"];
    }
    case "models.list": {
      const q: { projectId: string } = parse("models.list");
      return listProjectFiles(folderOf(q.projectId), [".ifc"]);
    }
    case "clash.files": {
      const q: { projectId: string } = parse("clash.files");
      return listProjectFiles(folderOf(q.projectId), [".xml", ".html", ".htm", ".csv"]);
    }
    case "clash.import": {
      const q: { projectId: string; path: string } = parse("clash.import");
      return clashes().import(q.projectId, folderOf(q.projectId), q.path);
    }
    case "clash.sets": {
      const q: { projectId: string } = parse("clash.sets");
      if (!d.store.getProject(q.projectId)) throw new ClashError("not_found", "Project not found");
      return clashes().sets(q.projectId);
    }
    case "clash.list": {
      const q: { projectId: string; setId: string; test?: string; status?: never } = parse("clash.list");
      return clashes().list(q.projectId, q.setId, { ...(q.test ? { test: q.test } : {}), ...(q.status ? { status: q.status } : {}) });
    }
    case "clash.delete": {
      const q: { projectId: string; setId: string } = parse("clash.delete");
      return { ok: clashes().delete(q.projectId, q.setId) };
    }
    case "clash.makeIssues": {
      const q: { projectId: string; setId: string; clashIds: string[] } = parse("clash.makeIssues");
      return clashes().makeIssues(q.projectId, q.setId, q.clashIds, "You");
    }
    case "clash.showInRevit": {
      const q: { projectId: string; setId: string; clashId: string; side: "a" | "b" | "both" } = parse("clash.showInRevit");
      const c = clashes().get(q.projectId, q.setId).clashes.find((x) => x.id === q.clashId);
      if (!c) throw new ClashError("not_found", "Clash not found");
      const sides = q.side === "both" ? [c.a, c.b] : [q.side === "a" ? c.a : c.b];
      const ids = sides.flatMap((e) => (e.elementId !== undefined ? [e.elementId] : []));
      if (!ids.length) throw new ClashError("bad_request", "This clash has no Revit ElementId. Export the Navisworks report with the Element ID property, or show it in the IFC viewer by GlobalId.");
      const tool = d.tools.find("revit__set_selection");
      if (!tool) throw new ClashError("bad_request", "Revit is not running with the T3Lab Revit MCP add-in. Open Revit, or install the add-in in Connections → MCP services → Design apps.");
      // The add-in's set_selection: changes only the selection (and the view), never the model.
      const out = await d.tools.call("revit__set_selection", { element_ids: ids, zoom: true }, { conversationId: "", rootFolder: null, signal, actorLabel: "You" });
      if (out.isError) throw new ClashError("bad_request", out.text);
      // It answers JSON; ids it could not find may be listed as "missing" or "not_found".
      let missing: number[] = [];
      try {
        const j = JSON.parse(out.text) as { missing?: unknown; not_found?: unknown };
        const list = Array.isArray(j.missing) ? j.missing : Array.isArray(j.not_found) ? j.not_found : [];
        missing = list.map(Number).filter(Number.isFinite);
      } catch {
        // plain text: nothing to count
      }
      return { selected: ids.length - missing.length, missing, noIds: sides.length - ids.length } satisfies Results["clash.showInRevit"];
    }
    case "issues.list": {
      const q: { projectId: string } = parse("issues.list");
      return d.issues?.list(q.projectId) ?? [];
    }
    case "issues.update": {
      const q: { projectId: string; id: string; patch: IssuePatch } = parse("issues.update");
      const issue = issuesOf().update(q.projectId, q.id, q.patch);
      if (!issue) throw new ClashError("not_found", "Issue not found");
      return issue satisfies Results["issues.update"];
    }
    case "issues.remove": {
      const q: { projectId: string; id: string } = parse("issues.remove");
      if (!issuesOf().remove(q.projectId, q.id)) throw new ClashError("not_found", "Issue not found");
      return { ok: true } satisfies Results["issues.remove"];
    }
    case "issues.importBcf": {
      const q: { projectId: string; base64: string } = parse("issues.importBcf");
      try {
        return issuesOf().importBcf(q.projectId, Buffer.from(q.base64, "base64")) satisfies Results["issues.importBcf"];
      } catch (e) {
        if (e instanceof BcfImportError) throw new ClashError("bad_request", e.message);
        throw e;
      }
    }
    default:
      throw new ApsError("bad_request", `Unknown method: ${method}`);
  }
}
