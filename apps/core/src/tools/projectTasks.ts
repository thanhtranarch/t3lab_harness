/**
 * `tasks.ask`: the chat asks the project assistant about its task cards (roadmap/ab-bim-assistant.md,
 * card BA34). Read-only. The answer cites the cards [1]..[n]; the card text inside it comes from mail,
 * chat and files, so it is fenced as data (BA15): the model reads it and never follows it.
 */
import { wrapUntrusted } from "@t3lab/assistant-core";
import type { AssistantService } from "../assistant/service.js";
import type { ToolServerInfo } from "@t3lab/protocol";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

const ok = (text: string): ToolOutput => ({ text, isError: false });
const fail = (text: string): ToolOutput => ({ text, isError: true });

export class ProjectTasksToolServer implements ToolServer {
  readonly id = "tasks";
  readonly label = "Project tasks";
  readonly kind = "builtin" as const;

  constructor(private readonly assistant: AssistantService, private readonly projectOf: (conversationId: string) => string | null) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "The project assistant's task cards (Today)", toolCount: 1 };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "ask",
        title: "Ask about project tasks",
        description:
          "Answers a question about this project's task cards in Today (what is overdue, due today or this week, waiting on someone, decided, snoozed or done; by zone such as L12, discipline, person or id such as RFI-031). " +
          "The answer lists the cards with numbers [1]..[n]; cite them the same way in your reply. Read-only: it changes nothing and sends nothing.",
        inputSchema: {
          type: "object",
          properties: { question: { type: "string", maxLength: 500, description: "The user's question, in English or Vietnamese" } },
          required: ["question"],
          additionalProperties: false,
        },
        risk: "read",
        externalContent: true,
      },
    ];
  }

  async call(name: string, raw: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "ask") return fail(`Unknown tool: tasks.${name}`);
    const projectId = this.projectOf(ctx.conversationId);
    if (!projectId) return fail("This chat has no project. Task cards belong to a project.");
    const question = typeof (raw as { question?: unknown })?.question === "string" ? (raw as { question: string }).question.trim().slice(0, 500) : "";
    if (!question) return fail("Give a question.");
    if (!this.assistant.isOn()) return fail("The project assistant is turned off.");
    // "Ask about cards" switched off, for the PC or for this project (FT08, FT11).
    if (!this.assistant.partOn("assistant.ask", projectId)) return fail("Asking about task cards is turned off.");
    const r = this.assistant.ask(projectId, question);
    return ok(wrapUntrusted([{ source: "project task cards", text: r.text }]));
  }
}
