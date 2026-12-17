/**
 * One read-only turn for a question from Teams (roadmap/p-teams.md phase B, TM05).
 *
 * It runs in the project's chat titled TEAMS_CHAT_TITLE (made on the first question), so the
 * questions and answers can be read in Harness. The Assistant answers, never an external agent
 * (their own actions are not ours to limit). Read-only twice over: `SendInput.readOnly` offers read
 * tools only and no Hub tools, and the chat is marked as a read-only remote caller's while the turn
 * runs, so a write the model asks for anyway is refused and the chat's Auto mode does not apply.
 *
 * The model is never hard-coded. In this order: the model of the last Assistant run in the Teams
 * chat (pick one by sending a message there in Harness), Auto when its pool has models, the model
 * of the newest Assistant run in any chat of the project. None: the turn fails and says so.
 */
import {
  NATIVE_AGENT_ID,
  TEAMS_CHAT_TITLE,
  TEAMS_TURN_MAX_MS,
  type BusEvent,
  type MessageCreatedPayload,
  type RunFailedPayload,
  type RunStartedPayload,
  type ToolCallPayload,
} from "@t3lab/protocol";
import type { ModelSwitchedPayload } from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import type { Runner } from "../orchestrator/runner.js";
import type { TeamsTurnResult } from "./inbound.js";

export interface TeamsTurnDeps {
  store: Pick<Store, "getProject" | "listConversations" | "createConversation" | "events" | "runEvents">;
  runner: Pick<Runner, "send" | "cancel" | "setRemoteChat">;
  /** Auto has models for the Assistant (Improve → Agent router). */
  autoReady: () => boolean;
  timeoutMs?: number;
}

type ModelChoice = { accountId: string; model: string } | { autoModel: true };

/** The model of the newest Assistant run (no coordinator, no parent) among these chats, if any. */
function lastModel(store: TeamsTurnDeps["store"], conversationIds: string[]): { accountId: string; model: string } | undefined {
  for (const id of conversationIds) {
    const last = store.events(id, 0, ["run.started"]).map((e) => e.payload as RunStartedPayload)
      .filter((p) => !p.coordinator && !p.parent && (!p.agentId || p.agentId === NATIVE_AGENT_ID) && p.accountId && p.model).at(-1);
    if (last) return { accountId: last.accountId!, model: last.model! };
  }
  return undefined;
}

/** What a finished run gave: the answer text, the model, the tools it called, or why it failed. */
export function turnResult(events: BusEvent[]): TeamsTurnResult {
  const texts: string[] = [];
  const tools: string[] = [];
  let model: string | undefined;
  let failed: string | undefined;
  let cancelled = false;
  for (const e of events) {
    if (e.type === "run.started") model = (e.payload as RunStartedPayload).model ?? model;
    else if (e.type === "model.switched") model = (e.payload as ModelSwitchedPayload).to.label;
    else if (e.type === "message.created") {
      const p = e.payload as MessageCreatedPayload;
      if (p.role === "assistant" && p.text.trim()) texts.push(p.text.trim());
    } else if (e.type === "tool.call") {
      const p = e.payload as ToolCallPayload;
      tools.push(p.name);
    } else if (e.type === "run.failed") failed = (e.payload as RunFailedPayload).message;
    else if (e.type === "run.cancelled") cancelled = true;
  }
  const out = { ...(model ? { model } : {}), ...(tools.length ? { tools } : {}) };
  if (failed !== undefined) return { text: failed || "The run failed.", failed: true, ...out };
  if (cancelled && !texts.length) return { text: "The turn was stopped (it took too long, or someone stopped it at the PC).", failed: true, ...out };
  return { text: texts.join("\n\n"), ...out };
}

/** Makes the `turn` of TeamsInbound. */
export function teamsTurn(d: TeamsTurnDeps): (projectId: string, question: string, askedBy: string | undefined) => Promise<TeamsTurnResult> {
  return async (projectId, question, askedBy) => {
    if (!d.store.getProject(projectId)) throw new Error("The project no longer exists in Harness.");
    const chats = d.store.listConversations(projectId);
    const chat = chats.find((c) => c.title === TEAMS_CHAT_TITLE) ?? d.store.createConversation(TEAMS_CHAT_TITLE, projectId);
    const picked = lastModel(d.store, [chat.id]);
    const choice: ModelChoice | undefined = picked ?? (d.autoReady() ? { autoModel: true } : lastModel(d.store, chats.filter((c) => c.id !== chat.id).map((c) => c.id)));
    if (!choice) throw new Error("Harness has no model to answer with. Open the Microsoft Teams chat of this project in Harness and send one message with the model you want.");

    d.runner.setRemoteChat(chat.id, { mode: "read-only", caller: "Microsoft Teams", agent: "Assistant" });
    try {
      const started = d.runner.send({
        conversationId: chat.id,
        agentId: NATIVE_AGENT_ID,
        ...choice,
        text: askedBy ? `${question}\n\n(Asked in Microsoft Teams by ${askedBy}. Answer read-only.)` : `${question}\n\n(Asked in Microsoft Teams. Answer read-only.)`,
        readOnly: true,
        priority: "chat",
      });
      const timer = setTimeout(() => d.runner.cancel(started.runId), d.timeoutMs ?? TEAMS_TURN_MAX_MS);
      try {
        await started.done.catch(() => undefined);
      } finally {
        clearTimeout(timer);
      }
      return turnResult(d.store.runEvents(started.runId));
    } finally {
      d.runner.setRemoteChat(chat.id, undefined);
    }
  };
}
