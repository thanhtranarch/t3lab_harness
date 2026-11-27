/**
 * External agents from agents.json in the data folder (docs/architecture.md 5.5):
 * each is a "Local ACP command": a program, its arguments and environment, and a
 * display name. Known agents are only pre-filled entries of the same shape.
 *
 * {
 *   "agents": [
 *     { "id": "codex", "name": "Codex", "vendor": "OpenAI", "command": "codex-acp", "args": [], "enabled": true }
 *   ]
 * }
 */
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

export const AcpAgentConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "lower-case letters, digits, - and _ (at most 40)").refine((s) => s !== "native", "native is the built-in agent"),
  name: z.string().min(1).max(60),
  vendor: z.string().max(60).optional(),
  description: z.string().max(300).optional(),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
  /** Off agents are listed but do not start (the kill switch of step 6). */
  enabled: z.boolean().default(true),
});

export type AcpAgentConfig = z.infer<typeof AcpAgentConfigSchema>;

const FileSchema = z.object({ agents: z.array(AcpAgentConfigSchema).default([]) });

export function loadAgentsConfig(path: string): { agents: AcpAgentConfig[]; error?: string } {
  if (!existsSync(path)) return { agents: [] };
  try {
    const parsed = FileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) return { agents: [], error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
    const ids = new Set<string>();
    for (const a of parsed.data.agents) {
      if (ids.has(a.id)) return { agents: [], error: `agents: the id "${a.id}" is used twice` };
      ids.add(a.id);
    }
    return { agents: parsed.data.agents };
  } catch (err) {
    return { agents: [], error: err instanceof Error ? err.message : String(err) };
  }
}
