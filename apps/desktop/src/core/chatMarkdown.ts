import type { ThreadMessage, ThreadState } from "./thread";

/**
 * A chat as Markdown (Export as Markdown): who said what, the tools each answer used and the
 * summaries of compacted turns. Reasoning and raw tool results are left out: the file is for
 * reading, sharing and keeping with the project notes.
 */
export interface ChatMarkdownOptions {
  title: string;
  /** The project's name, when the chat belongs to one. */
  project?: string;
  /** Labels in the user's language. */
  labels: { you: string; assistant: string; tools: string; summary: string; exported: string; attachments: string };
  at?: Date;
}

const TOOL_STATUS: Record<string, string> = { done: "✓", error: "✗", denied: "denied", stopped: "stopped", queued: "…", asking: "…", running: "…" };

/** A short form of a tool's arguments: its path or query when it has one, else compact JSON. */
export function argsBrief(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const a = args as Record<string, unknown>;
  for (const k of ["path", "query", "q", "name", "text"]) if (typeof a[k] === "string" && a[k]) return String(a[k]).slice(0, 80);
  const json = JSON.stringify(a);
  return json === "{}" ? "" : json.slice(0, 80);
}

function speaker(m: ThreadMessage, l: ChatMarkdownOptions["labels"]): string {
  if (m.role === "user") return l.you;
  return m.who ?? (m.model ? `${l.assistant} · ${m.model}` : l.assistant);
}

export function chatToMarkdown(thread: Pick<ThreadState, "messages" | "tools">, o: ChatMarkdownOptions): string {
  const l = o.labels;
  const at = (o.at ?? new Date()).toISOString().slice(0, 16).replace("T", " ");
  const out: string[] = [`# ${o.title}`, "", `_${l.exported} ${at}${o.project ? ` · ${o.project}` : ""}_`, ""];
  for (const m of thread.messages) {
    if (m.compaction) {
      out.push(`> **${l.summary}**`, ...m.compaction.summary.trim().split("\n").map((x) => `> ${x}`), "");
      continue;
    }
    if (!m.text.trim() && !m.toolCallIds?.length) continue;
    out.push(`## ${speaker(m, l)}`, "");
    if (m.text.trim()) out.push(m.text.trim(), "");
    const files = m.attachments?.map((a) => a.path ?? a.name) ?? [];
    if (files.length) out.push(`${l.attachments}: ${files.map((f) => `\`${f}\``).join(", ")}`, "");
    const tools = (m.toolCallIds ?? []).map((id) => thread.tools[id]).filter((x): x is NonNullable<typeof x> => !!x);
    if (tools.length) {
      out.push(`${l.tools}:`);
      for (const tl of tools) {
        const brief = argsBrief(tl.args);
        out.push(`- \`${tl.server ? `${tl.server}.${tl.name}` : tl.name}\`${brief ? ` ${brief}` : ""} ${TOOL_STATUS[tl.status] ?? tl.status}`);
      }
      out.push("");
    }
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** A file name from the chat's title. */
export function markdownFileName(title: string): string {
  return `${title.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "chat"}.md`;
}
