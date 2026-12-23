import type { ApsNode, ToolServerInfo } from "@t3lab/protocol";
import { ApsError, type ApsAuth } from "../aps/auth.js";
import type { ApsData } from "../aps/dm.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });
const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/");
const mb = (n: number | undefined) => (n === undefined ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function table(nodes: ApsNode[]): string {
  if (!nodes.length) return "(nothing here)";
  const rows = nodes.slice(0, 300).map((n) => `| ${n.kind} | ${cell(n.name)} | ${cell(n.id)} | ${cell(n.fileType)} | ${mb(n.size)} | ${n.versionNumber ?? ""} | ${cell(n.modified?.slice(0, 10))} |`);
  return ["| kind | name | id | type | size | version | modified |", "|---|---|---|---|---|---|---|", ...rows, nodes.length > 300 ? `(${nodes.length - 300} more not shown)` : ""].filter(Boolean).join("\n");
}

const id = { type: "string", minLength: 1 };

/**
 * Read-only Autodesk Docs (ACC / BIM 360) tools for agents. They work only after the user has
 * signed in to Autodesk in Connections; without a sign-in they answer at once and call nothing.
 * aps.download is a network tool: it asks the user, and the t3lab CLI cannot call it.
 */
export class ApsToolServer implements ToolServer {
  readonly id = "aps";
  readonly label = "Autodesk Docs (APS)";
  readonly kind = "builtin" as const;

  constructor(private readonly auth: ApsAuth, private readonly data: ApsData) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    const s = this.auth.status();
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: s.state === "signed-in" ? "Signed in to Autodesk" : "Not signed in (Connections → Apps & MCP → Autodesk Docs)", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "list",
        title: "List Autodesk Docs",
        description:
          "Browse ACC / BIM 360 / Autodesk Docs, read-only, one level at a time: level=hubs; level=projects with hub_id; level=folders (top folders) with hub_id and project_id; level=contents with project_id and folder_id (subfolders and files, with the latest version); level=versions with project_id and item_id. Calls Autodesk's cloud.",
        inputSchema: {
          type: "object",
          properties: { level: { type: "string", enum: ["hubs", "projects", "folders", "contents", "versions"] }, hub_id: id, project_id: id, folder_id: id, item_id: id },
          required: ["level"],
          additionalProperties: false,
        },
        risk: "read",
      },
      {
        name: "search",
        title: "Search Autodesk Docs",
        description: "Find files by name in an ACC / BIM 360 folder and its subfolders. Returns versions with their ids. Calls Autodesk's cloud.",
        inputSchema: { type: "object", properties: { project_id: id, folder_id: id, text: { type: "string", minLength: 1, maxLength: 200 } }, required: ["project_id", "folder_id", "text"], additionalProperties: false },
        risk: "read",
      },
      {
        name: "download",
        title: "Download from Autodesk Docs",
        description: "Download one file version from ACC / BIM 360 into the project folder (aps/<file name>), up to 2 GB. Asks the user first. Does not overwrite an existing file unless overwrite is true.",
        inputSchema: { type: "object", properties: { project_id: id, version_id: id, overwrite: { type: "boolean" } }, required: ["project_id", "version_id"], additionalProperties: false },
        risk: "network",
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    const a = (raw ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof a[k] === "string" && a[k] ? (a[k] as string) : undefined);
    // No sign-in, no call: answer without touching the network.
    if (!this.auth.signedIn) return fail("Not signed in to Autodesk. Ask the user to sign in in Connections → Apps & MCP → Autodesk Docs, then try again.");
    try {
      switch (name) {
        case "list": {
          const level = s("level");
          const need = (...keys: string[]) => {
            const missing = keys.filter((k) => !s(k));
            if (missing.length) throw new ApsError("bad_request", `level=${level} needs ${missing.join(" and ")}.`);
          };
          if (level === "hubs") return ok(table(await this.data.hubs()));
          if (level === "projects") return need("hub_id"), ok(table(await this.data.projects(s("hub_id")!)));
          if (level === "folders") return need("hub_id", "project_id"), ok(table(await this.data.topFolders(s("hub_id")!, s("project_id")!)));
          if (level === "contents") return need("project_id", "folder_id"), ok(table(await this.data.contents(s("project_id")!, s("folder_id")!, s("hub_id"))));
          if (level === "versions") return need("project_id", "item_id"), ok(table(await this.data.versions(s("project_id")!, s("item_id")!, s("hub_id"))));
          return fail("level must be hubs, projects, folders, contents or versions.");
        }
        case "search":
          if (!s("project_id") || !s("folder_id") || !s("text")) return fail("project_id, folder_id and text are required.");
          return ok(table(await this.data.search(s("project_id")!, s("folder_id")!, s("text")!)));
        case "download": {
          // CLI calls (external agents through `t3lab`) carry no run: downloads only from a chat run.
          if (!ctx.runId) return fail("aps.download cannot be called through the t3lab CLI. Ask the user to download the file in Autodesk Docs in the app.");
          if (!ctx.rootFolder) return fail("This chat's project has no folder, so there is nowhere to download to.");
          if (!s("project_id") || !s("version_id")) return fail("project_id and version_id are required.");
          const r = await this.data.download(s("project_id")!, s("version_id")!, ctx.rootFolder, { overwrite: a.overwrite === true, ...(ctx.signal ? { signal: ctx.signal } : {}) });
          return ok(`Downloaded ${r.path} (${mb(r.size)}) into the project folder.`);
        }
        default:
          return fail(`Unknown tool: aps.${name}`);
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
}
