import { readFileSync } from "node:fs";
import { z } from "zod";
import type { McpServerConfig } from "./mcp.js";

const ServerSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/, "id may use letters, digits, _ and - only"),
  label: z.string().optional(),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string()).optional(),
  cwd: z.string().optional(),
  trustedReadTools: z.array(z.string()).optional(),
  toolRisk: z.record(z.enum(["read", "write", "destructive", "execute", "network"])).optional(),
  /** Only these tools are offered (names or globs); excludeTools are never offered. */
  includeTools: z.array(z.string().min(1)).optional(),
  excludeTools: z.array(z.string().min(1)).optional(),
  /** "untrusted": every tool of the server asks. */
  trust: z.enum(["untrusted"]).optional(),
  disabled: z.boolean().optional(),
});

const FileSchema = z.object({ servers: z.array(ServerSchema).default([]) });

/**
 * Reads mcp.json. A missing file means no extra servers; a broken file is reported, not fatal.
 * Example: { "servers": [{ "id": "pdf", "command": "uvx", "args": ["some-pdf-mcp"] }] }
 */
export function loadMcpConfig(path: string): { servers: McpServerConfig[]; error?: string } {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { servers: [] };
  }
  try {
    const parsed = FileSchema.parse(JSON.parse(raw));
    return { servers: parsed.servers.filter((s) => !s.disabled).map(({ disabled: _d, ...s }) => s) };
  } catch (err) {
    return { servers: [], error: `${path}: ${err instanceof Error ? err.message : String(err)}` };
  }
}
