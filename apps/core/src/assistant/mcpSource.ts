/**
 * Task sources reached through an MCP server (roadmap/ab-bim-assistant.md AB.4, card BA22): Asana,
 * Jira, Trello, ClickUp, Linear and Revizto items become signals. A small map per server family says
 * which tool lists tasks and which fields hold the id, title, due date, assignee, status and link.
 * The tools are found at run time in the server's own list; only a read tool is called. A server
 * with no map, or whose list tool is not found, is skipped with a note.
 */
import type { ToolInfo, ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolOutput } from "../tools/types.js";
import type { SignalDraft } from "./localSources.js";

export interface McpTaskMap {
  family: string;
  /** Matches the server id or label. */
  server: RegExp;
  /** Matches the list tool's name, first match wins. */
  listTool: RegExp[];
  args?: Record<string, unknown>;
  fields: { id: string[]; title: string[]; due: string[]; assignee: string[]; status: string[]; url: string[] };
}

const COMMON = {
  id: ["id", "gid", "key", "identifier", "guid"],
  title: ["name", "title", "summary", "subject", "fields.summary"],
  due: ["due_on", "due_date", "dueDate", "due", "fields.duedate", "deadline", "due_at"],
  assignee: ["assignee.name", "assignee.displayName", "assignee", "fields.assignee.displayName", "assignees.0.username", "members.0.fullName"],
  status: ["status", "status.name", "state", "state.name", "fields.status.name", "completed", "closed"],
  url: ["permalink_url", "url", "shortUrl", "html_url", "self", "link"],
};

export const MCP_TASK_MAPS: readonly McpTaskMap[] = [
  { family: "asana", server: /asana/i, listTool: [/^(?:asana_)?(?:get|list|search)_?tasks/i, /tasks/i], fields: COMMON },
  { family: "jira", server: /jira|atlassian/i, listTool: [/search.*(?:issue|jql)/i, /(?:list|get)_?issues/i], fields: COMMON },
  { family: "trello", server: /trello/i, listTool: [/(?:get|list)_?cards/i, /cards/i], fields: COMMON },
  { family: "clickup", server: /clickup/i, listTool: [/(?:get|list|search)_?tasks/i], fields: COMMON },
  { family: "linear", server: /linear/i, listTool: [/(?:list|search)_?issues/i], fields: COMMON },
  { family: "revizto", server: /revizto/i, listTool: [/(?:list|get)_?issues/i, /issues/i], fields: COMMON },
];

/** What this module needs from the tool registry: the servers, their tools, and a call. */
export interface McpToolsLike {
  serverInfo(): ToolServerInfo[];
  list(): Pick<ToolInfo, "id" | "server" | "name" | "risk">[];
  call(id: string, args: unknown, ctx: CallContext): Promise<ToolOutput>;
}

export interface McpSourceRow {
  serverId: string;
  label: string;
  family: string | null;
  listTool: string | null;
  note?: string;
}

/** The MCP servers that could be task sources, each with its map and list tool, or a note why not. */
export function mcpSourceRows(tools: McpToolsLike): McpSourceRow[] {
  const all = tools.list();
  return tools.serverInfo().filter((s) => s.kind !== "builtin").map((s) => {
    const map = MCP_TASK_MAPS.find((m) => m.server.test(s.id) || m.server.test(s.label));
    if (!map) return { serverId: s.id, label: s.label, family: null, listTool: null, note: "No task map for this server: it is skipped." };
    const own = all.filter((t) => t.server === s.id && t.risk === "read");
    const tool = map.listTool.map((re) => own.find((t) => re.test(t.name))).find(Boolean);
    return tool ? { serverId: s.id, label: s.label, family: map.family, listTool: tool.id } : { serverId: s.id, label: s.label, family: map.family, listTool: null, note: "No read tool that lists tasks was found on this server." };
  });
}

const at = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const first = (o: unknown, paths: readonly string[]): unknown => paths.map((p) => at(o, p)).find((v) => v !== undefined && v !== null && v !== "");
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string" ? (v as { name: string }).name : undefined);

/** The items of a tool's answer: a JSON array, or the first array under data / tasks / issues / cards / results / items. */
export function itemsOf(text: string): unknown[] {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    const m = /[[{][\s\S]*[\]}]/.exec(text);
    if (!m) return [];
    try {
      j = JSON.parse(m[0]);
    } catch {
      return [];
    }
  }
  if (Array.isArray(j)) return j;
  for (const k of ["data", "tasks", "issues", "cards", "results", "items", "nodes"]) {
    const v = at(j, k);
    if (Array.isArray(v)) return v;
  }
  return [];
}

/** One item → a signal draft (source `mcp:<server>`), or undefined without an id and a title. */
export function itemDraft(item: unknown, o: { projectId: string; serverId: string; family: string; now: string }): SignalDraft | undefined {
  const map = MCP_TASK_MAPS.find((m) => m.family === o.family);
  if (!map) return undefined;
  const id = str(first(item, map.fields.id));
  const title = str(first(item, map.fields.title));
  if (!id || !title) return undefined;
  const dueRaw = str(first(item, map.fields.due));
  const due = dueRaw && /^\d{4}-\d{2}-\d{2}/.test(dueRaw) ? dueRaw.slice(0, 10) : undefined;
  const status = first(item, map.fields.status);
  const closed = status === true || (typeof str(status) === "string" && /^(?:done|closed|complete|completed|resolved)$/i.test(str(status)!));
  const assignee = str(first(item, map.fields.assignee));
  const url = str(first(item, map.fields.url));
  const link = url && /^https:\/\//.test(url) ? url : undefined;
  return {
    input: {
      projectId: o.projectId, source: `mcp:${o.serverId}`, externalId: `${o.family}:${id}:${closed ? "closed" : "open"}`, time: o.now,
      title: title.slice(0, 200), excerpt: [assignee ? `Assignee: ${assignee}` : "", due ? `Due ${due}` : "", `From ${o.family}`].filter(Boolean).join(". "), kind: closed ? "fyi" : "request",
      ...(link ? { link } : {}),
    },
    hints: { event: closed ? "closed" : "new", label: o.family, ...(due ? { due: { date: due, from: o.family } } : {}) },
  };
}

/** Reads the turned-on servers' task lists. Never calls a write tool; a failed call is a note, not an error. */
export async function readMcpTasks(tools: McpToolsLike, o: { projectId: string; servers: readonly string[]; now: string; conversationId?: string }): Promise<{ drafts: SignalDraft[]; notes: string[] }> {
  const drafts: SignalDraft[] = [];
  const notes: string[] = [];
  for (const row of mcpSourceRows(tools)) {
    if (!o.servers.includes(row.serverId)) continue;
    if (!row.family || !row.listTool) {
      notes.push(`${row.label}: ${row.note}`);
      continue;
    }
    const map = MCP_TASK_MAPS.find((m) => m.family === row.family)!;
    const out = await tools.call(row.listTool, map.args ?? {}, { conversationId: o.conversationId ?? "assistant", rootFolder: null });
    if (out.isError) {
      notes.push(`${row.label}: ${out.text.slice(0, 200)}`);
      continue;
    }
    const items = itemsOf(out.text).slice(0, 200);
    for (const it of items) {
      const d = itemDraft(it, { projectId: o.projectId, serverId: row.serverId, family: row.family, now: o.now });
      if (d) drafts.push(d);
    }
    if (!items.length) notes.push(`${row.label}: no tasks in the answer.`);
  }
  return { drafts, notes };
}
