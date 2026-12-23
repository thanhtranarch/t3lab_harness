import type { JsonSchema, ToolInfo } from "@t3lab/protocol";

/** Short, stable name for people and agents: `server.tool`. */
export const shortName = (t: Pick<ToolInfo, "server" | "name">) => `${t.server}.${t.name}`;

/** First sentence, cut to `max` characters. Full text is in `t3lab help`. */
export function summary(text: string, max = 72): string {
  const first = (text.split(/(?<=[.!?])\s/)[0] ?? "").replace(/\s+/g, " ").trim();
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

/** One line per tool. The access column says which tools need the user's approval. */
export function formatTools(tools: ToolInfo[]): string {
  if (!tools.length) return "No tools. Check the tool servers in the T3Lab app (Connections).";
  const names = tools.map(shortName);
  const w = Math.max(...names.map((n) => n.length));
  return tools.map((t, i) => `${names[i]!.padEnd(w)}  ${t.risk === "read" ? "read" : "ASKS"}  ${summary(t.description || t.title || "")}`).join("\n");
}

function typeOf(s: JsonSchema | undefined): string {
  if (!s || typeof s !== "object") return "any";
  const o = s as Record<string, unknown>;
  if (Array.isArray(o.enum)) return o.enum.map((v) => JSON.stringify(v)).join("|");
  if (o.type === "array") return `array<${typeOf(o.items as JsonSchema)}>`;
  if (Array.isArray(o.type)) return o.type.join("|");
  if (typeof o.type === "string") return o.type;
  if (Array.isArray(o.anyOf)) return (o.anyOf as JsonSchema[]).map(typeOf).join("|");
  return "any";
}

/** Arguments of one tool in a few lines, instead of the full JSON Schema. */
export function formatHelp(t: ToolInfo): string {
  const schema = (t.inputSchema ?? {}) as { properties?: Record<string, JsonSchema>; required?: string[] };
  const props = Object.entries(schema.properties ?? {});
  const required = new Set(schema.required ?? []);
  const lines = [`${shortName(t)}  (${t.risk === "read" ? "read only" : "ASKS: changes data; the chat's permission mode decides if the user is asked"})`];
  if (t.description) lines.push(t.description.trim());
  if (!props.length) lines.push("Arguments: none");
  else {
    lines.push("Arguments:");
    const w = Math.max(...props.map(([k]) => k.length + (required.has(k) ? 1 : 0)));
    for (const [k, s] of props) {
      const desc = (s as { description?: string }).description;
      lines.push(`  ${(k + (required.has(k) ? "*" : "")).padEnd(w)}  ${typeOf(s)}${desc ? `  ${summary(desc, 90)}` : ""}`);
    }
  }
  const example = props.filter(([k]) => required.has(k)).map(([k]) => `${k}=…`).join(" ");
  lines.push(`Run: t3lab call ${shortName(t)}${example ? ` ${example}` : ""}`);
  return lines.join("\n");
}

/** key=value pairs to an object. Values are JSON when valid, else text. Dotted keys nest: a.b=1. */
export function parsePairs(pairs: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) throw new UsageError(`Expected key=value, got "${pair}"`);
    const keys = pair.slice(0, eq).split(".");
    const raw = pair.slice(eq + 1);
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      // plain text
    }
    let node = out;
    for (const k of keys.slice(0, -1)) {
      if (typeof node[k] !== "object" || node[k] === null) node[k] = {};
      node = node[k] as Record<string, unknown>;
    }
    node[keys.at(-1)!] = value;
  }
  return out;
}

/** Cuts long output and says how to get the next part, so an agent never pulls a huge result by accident. */
export function cut(text: string, maxChars: number, offset = 0): string {
  if (offset >= text.length && text.length > 0) return `[nothing after offset ${offset}; the output has ${text.length} characters]`;
  const part = text.slice(offset, offset + maxChars);
  const end = offset + part.length;
  if (offset === 0 && end >= text.length) return text;
  const more = end < text.length ? `; next: --offset ${end}` : "";
  return `${part}\n[showing characters ${offset}-${end} of ${text.length}${more}]`;
}

export class UsageError extends Error {}
