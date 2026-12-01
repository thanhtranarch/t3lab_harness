import { parseArgs } from "node:util";
import { AGENT_CLI_GUIDE, type Project, type ToolInfo } from "@t3lab/protocol";
import { connect, CoreUnreachable, findEndpoint, type Rpc } from "./connect.js";
import { cut, formatHelp, formatTools, parsePairs, shortName, UsageError } from "./format.js";

export const USAGE = `t3lab: use T3Lab Harness tools from a shell, with few tokens.

  t3lab guide                         Short note for an agent's CLAUDE.md / AGENTS.md
  t3lab tools [--server ID]           One line per tool (read / ASKS)
  t3lab help <tool>                   Arguments of one tool
  t3lab call <tool> [key=value...]    Run a tool. --input JSON|- for nested or long input
  t3lab projects                      Projects and their folders
  t3lab status                        Core version and tool servers
  t3lab hub                           Stdio MCP server of the Hub (the app starts it for its agents)
  t3lab mcp                           Stdio MCP server for other apps (Claude Desktop, Codex, Antigravity):
                                      the Harness tools and its agents (T3_PROJECT sets the project)

Options: --project ID|NAME  --client NAME  --max-chars N (4000)  --offset N  --json
Exit codes: 0 ok, 1 tool error or denied, 2 bad usage, 3 Core not reachable.`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  stdin: () => Promise<string>;
  env: NodeJS.ProcessEnv;
  rpc?: () => Promise<Rpc>;
}

const OPTIONS = {
  json: { type: "boolean" },
  input: { type: "string" },
  project: { type: "string" },
  client: { type: "string" },
  server: { type: "string" },
  "max-chars": { type: "string" },
  offset: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

function int(v: string | undefined, name: string, dflt: number): number {
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`--${name} must be a whole number`);
  return n;
}

function findTool(tools: ToolInfo[], given: string): ToolInfo {
  const exact = tools.find((t) => t.id === given || shortName(t) === given);
  if (exact) return exact;
  const byName = tools.filter((t) => t.name === given);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new UsageError(`"${given}" matches ${byName.map(shortName).join(", ")}. Use the full name.`);
  throw new UsageError(`Unknown tool "${given}". Run: t3lab tools`);
}

async function findProject(rpc: Rpc, given: string | undefined): Promise<string | undefined> {
  if (!given) return undefined;
  const all = await rpc.call("project.list", {});
  const p = all.find((x) => x.id === given) ?? all.filter((x) => x.name.toLowerCase() === given.toLowerCase())[0];
  if (!p) throw new UsageError(`Unknown project "${given}". Run: t3lab projects`);
  return p.id;
}

/** Runs one command and returns the exit code. Separate from main() so tests can drive it. */
export async function run(argv: string[], io: Io): Promise<number> {
  let rpc: Rpc | undefined;
  try {
    const { values: o, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    const [cmd, ...rest] = positionals;
    if (!cmd || o.help || cmd === "--help") {
      io.out(USAGE);
      return cmd || o.help ? 0 : 2;
    }
    if (cmd === "guide") {
      io.out(AGENT_CLI_GUIDE);
      return 0;
    }
    if (!["tools", "help", "call", "projects", "status"].includes(cmd)) throw new UsageError(`Unknown command "${cmd}".\n\n${USAGE}`);

    rpc = await (io.rpc ?? (async () => connect(findEndpoint(io.env))))();
    const print = (text: string, data: unknown) => io.out(o.json ? JSON.stringify(data) : text);

    switch (cmd) {
      case "tools": {
        const tools = (await rpc.call("tools.list", {})).filter((t) => !o.server || t.server === o.server);
        print(formatTools(tools), tools.map((t) => ({ name: shortName(t), access: t.risk, summary: t.description })));
        return 0;
      }
      case "help": {
        if (!rest[0]) throw new UsageError("Usage: t3lab help <tool>");
        const t = findTool(await rpc.call("tools.list", {}), rest[0]);
        print(formatHelp(t), { name: shortName(t), access: t.risk, description: t.description, inputSchema: t.inputSchema });
        return 0;
      }
      case "call": {
        const [given, ...pairs] = rest;
        if (!given) throw new UsageError("Usage: t3lab call <tool> [key=value ...] [--input JSON|-]");
        const t = findTool(await rpc.call("tools.list", {}), given);
        let args: Record<string, unknown> = {};
        if (o.input !== undefined) {
          const raw = o.input === "-" ? await io.stdin() : o.input;
          try {
            args = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            throw new UsageError("--input is not valid JSON");
          }
        }
        args = { ...args, ...parsePairs(pairs) };
        const projectId = await findProject(rpc, o.project);
        const client = o.client ?? io.env.T3_AGENT_NAME ?? "agent";
        if (t.risk !== "read") io.err(`Waiting for approval in the T3Lab app: ${shortName(t)}`);
        const r = await rpc.call("tools.call", { toolId: t.id, args, client, ...(projectId ? { projectId } : {}) });
        const text = cut(r.text, int(o["max-chars"], "max-chars", 4000), int(o.offset, "offset", 0));
        if (o.json) io.out(JSON.stringify({ ok: !r.isError, text, chars: r.text.length, durationMs: r.durationMs }));
        else (r.isError ? io.err : io.out)(text);
        return r.isError ? 1 : 0;
      }
      case "projects": {
        const ps: Project[] = await rpc.call("project.list", {});
        print(ps.map((p) => `${p.id}  ${p.name}  ${p.rootFolder ?? "(no folder)"}`).join("\n"), ps.map((p) => ({ id: p.id, name: p.name, folder: p.rootFolder })));
        return 0;
      }
      case "status": {
        const [info, servers] = await Promise.all([rpc.call("core.info", {}), rpc.call("tools.servers", {})]);
        const lines = [`T3Lab Core ${info.version}`, ...servers.map((s) => `${s.id.padEnd(12)} ${s.status.padEnd(8)} ${s.toolCount} tools${s.detail && s.status !== "ready" ? `  ${s.detail}` : ""}`)];
        print(lines.join("\n"), { version: info.version, servers });
        return 0;
      }
    }
    return 2;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.err(msg);
    if (err instanceof CoreUnreachable) return 3;
    if (err instanceof UsageError || (err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) return 2;
    return 1;
  } finally {
    rpc?.close();
  }
}
