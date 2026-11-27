import { CLASH_STATUSES, type Clash, type ClashElement, type ClashStatus, type ToolServerInfo } from "@t3lab/protocol";
import type { ClashService } from "../clash/service.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const cell = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/");
const el = (e: ClashElement) => [e.name ?? e.type, e.elementId !== undefined ? `id ${e.elementId}` : "", e.guid ? `guid ${e.guid}` : "", e.layer ? `layer ${e.layer}` : "", e.file].filter(Boolean).join(", ");
const row = (c: Clash) => `| ${cell(c.test)} | ${cell(c.name)} | ${c.status} | ${c.distance ?? ""} | ${cell([c.grid, c.level].filter(Boolean).join(" : "))} | ${cell(el(c.a))} | ${cell(el(c.b))} |`;

/** `clash.list`: read the imported clash results of the chat's project. */
export class ClashToolServer implements ToolServer {
  readonly id = "clash";
  readonly label = "Clash results";
  readonly kind = "builtin" as const;

  constructor(private readonly clashes: ClashService, private readonly projectOf: (conversationId: string) => string | null) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Clash reports imported in the Clashes view", toolCount: 1 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "list",
        title: "List clashes",
        description:
          "Clash results imported from Navisworks or CSV reports in this project: test, clash name, status, distance (negative = penetration), grid and level, and both elements (name, Revit ElementId, IFC GlobalId, layer, file). Without set_id: the newest set, and the list of sets. Filter by test and status.",
        inputSchema: {
          type: "object",
          properties: {
            set_id: { type: "string" },
            test: { type: "string" },
            status: { type: "string", enum: [...CLASH_STATUSES] },
            limit: { type: "integer", minimum: 1, maximum: 500, description: "Most clashes to return, default 100" },
          },
          additionalProperties: false,
        },
        risk: "read",
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "list") return { text: `Unknown tool: clash.${name}`, isError: true };
    const a = (raw ?? {}) as { set_id?: string; test?: string; status?: ClashStatus; limit?: number };
    const projectId = this.projectOf(ctx.conversationId);
    if (!projectId) return { text: "This chat has no project.", isError: true };
    const sets = this.clashes.sets(projectId);
    const setId = a.set_id ?? sets[0]?.id;
    if (!setId) return { text: "No clash report has been imported in this project. The user can import one in the Clashes view.", isError: false };
    try {
      const set = this.clashes.list(projectId, setId, { ...(a.test ? { test: a.test } : {}), ...(a.status ? { status: a.status } : {}) });
      const limit = Math.min(500, Math.max(1, a.limit ?? 100));
      const head = [
        `Clash set ${set.id} from ${set.file} (${set.format}, imported ${set.importedAt.slice(0, 16).replace("T", " ")})${set.units ? `, units ${set.units}` : ""}.`,
        `Tests: ${set.tests.map((t) => `${t.name} (${t.count})`).join(", ") || "none"}.`,
        sets.length > 1 ? `Other sets: ${sets.filter((s) => s.id !== set.id).map((s) => `${s.id} ${s.file}`).join("; ")}.` : "",
        `${set.clashes.length} clash(es) match${set.clashes.length > limit ? `, first ${limit} shown` : ""}.`,
      ].filter(Boolean);
      const rows = set.clashes.slice(0, limit).map(row);
      return { text: [...head, "", "| test | clash | status | distance | grid : level | element A | element B |", "|---|---|---|---|---|---|---|", ...rows].join("\n"), isError: false };
    } catch (err) {
      return { text: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
