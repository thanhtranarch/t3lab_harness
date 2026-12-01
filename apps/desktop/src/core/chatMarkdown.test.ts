import { describe, expect, it } from "vitest";
import { argsBrief, chatToMarkdown, markdownFileName } from "./chatMarkdown";
import type { ThreadMessage, ThreadState } from "./thread";

const labels = { you: "You", assistant: "Assistant", tools: "Tools", summary: "Summary of earlier turns", exported: "Exported", attachments: "Attached" };
const msg = (p: Partial<ThreadMessage>): ThreadMessage => ({ id: Math.random().toString(36), role: "user", text: "", reasoning: "", streaming: false, ...p });

describe("chat as Markdown", () => {
  it("writes who said what, the tools of each answer and compaction summaries, without reasoning", () => {
    const thread: Pick<ThreadState, "messages" | "tools"> = {
      messages: [
        msg({ compaction: { summary: "Asked about doors.\nD-104 is EI30.", coversToSeq: 4, turns: 2, method: "extract", tokensBefore: 900, tokensAfter: 200, window: 32000 } }),
        msg({ role: "user", text: "Find D-104", attachments: [{ kind: "file", format: "pdf", name: "A-101.pdf", path: "Drawings/A-101.pdf", text: "", chars: 0, truncated: false, tokens: 0 }] }),
        msg({ role: "assistant", text: "Found on 4 sheets.", reasoning: "secret thoughts", model: "claude-x", toolCallIds: ["c1", "c2"] }),
        msg({ role: "assistant", text: "   " }),
      ],
      tools: {
        c1: { callId: "c1", toolId: "drawings__find", server: "drawings", name: "find", args: { query: "D-104" }, status: "done" },
        c2: { callId: "c2", toolId: "files__write", server: "files", name: "write", args: { path: "notes.md", text: "x" }, status: "denied" },
      },
    };
    const md = chatToMarkdown(thread, { title: "Doors", project: "Riverside", labels, at: new Date("2026-12-01T10:00:00Z") });
    expect(md).toBe([
      "# Doors", "", "_Exported 2026-12-01 10:00 · Riverside_", "",
      "> **Summary of earlier turns**", "> Asked about doors.", "> D-104 is EI30.", "",
      "## You", "", "Find D-104", "", "Attached: `Drawings/A-101.pdf`", "",
      "## Assistant · claude-x", "", "Found on 4 sheets.", "",
      "Tools:", "- `drawings.find` D-104 ✓", "- `files.write` notes.md denied", "",
    ].join("\n"));
    expect(md).not.toContain("secret");
  });

  it("names the file after the title, without Vietnamese marks or unsafe characters", () => {
    expect(markdownFileName("Kiểm tra cửa Đ-104 / tầng 2")).toBe("Kiem-tra-cua-D-104-tang-2.md");
    expect(markdownFileName("???")).toBe("chat.md");
    expect(argsBrief({ a: 1 })).toBe('{"a":1}');
    expect(argsBrief(undefined)).toBe("");
  });
});
