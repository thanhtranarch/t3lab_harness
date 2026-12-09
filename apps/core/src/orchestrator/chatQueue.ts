/**
 * The chat message queue, kept by the Core (multi-agent operation, A.1.2): messages written while a
 * chat is busy wait here and go out one by one as each run in that chat ends, whatever the UI shows
 * and whether or not a UI is connected at all. A failed run, or one the user stopped, pauses the
 * list until Resume. Lists are saved in chat-queue.json (temporary file and rename); a list found
 * there when the Core starts waits for Resume ("restored"): nothing goes out by itself after a restart.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AUTO_AGENT_ID, CHAT_QUEUE_CAP, QueuedSendSchema, type AttachmentRef, type ChatQueueItem, type ChatQueuePause, type ChatQueueState, type MessageAttachment, type QueuedSend, type RouteDecision, type RunStartedPayload } from "@t3lab/protocol";
import { ulid } from "ulid";
import { z } from "zod";
import type { Store } from "../bus/store.js";
import type { Runner, SendInput } from "./runner.js";

/** How a run in a chat ended. */
export type RunEnd = "finished" | "failed" | "cancelled";

export class ChatQueueError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

export interface ChatQueueDeps {
  /** chat-queue.json; null keeps the lists in memory (tests). */
  file: string | null;
  /** Sends one message as chat.send would; throws when it cannot start (unknown agent, no model …). */
  dispatch: (conversationId: string, send: QueuedSend) => Promise<{ runId: string }>;
  /** Whether a run is going in the chat now. */
  busy: (conversationId: string) => boolean;
  /** Whether the chat exists (a deleted chat's list is dropped). */
  exists?: (conversationId: string) => boolean;
  /** Called after every change of a chat's list (an event for UIs, later). */
  changed?: (state: ChatQueueState) => void;
  now?: () => number;
}

const FileSchema = z.record(
  z.string(),
  z.object({
    items: z.array(z.object({ id: z.string(), at: z.string(), send: QueuedSendSchema })),
    paused: z.enum(["failed", "stopped", "restored", "send_failed"]).optional(),
    error: z.string().optional(),
  }),
);

interface Entry {
  items: ChatQueueItem[];
  paused?: ChatQueuePause;
  error?: string;
}

export class ChatQueue {
  private readonly lists = new Map<string, Entry>();
  /** Chats whose next message is being sent now (dispatch is async): no second one meanwhile. */
  private readonly sending = new Set<string>();
  loadError: string | undefined;

  constructor(private readonly d: ChatQueueDeps) {
    if (!d.file || !existsSync(d.file)) return;
    try {
      const r = FileSchema.safeParse(JSON.parse(readFileSync(d.file, "utf8")));
      if (!r.success) {
        this.loadError = `chat-queue.json was not loaded: ${r.error.issues[0]?.message ?? "invalid"}`;
        return;
      }
      for (const [conv, e] of Object.entries(r.data)) {
        if (!e.items.length) continue;
        // Nothing goes out by itself after a restart: the list waits for Resume.
        this.lists.set(conv, { items: e.items as ChatQueueItem[], paused: e.paused ?? "restored", ...(e.error ? { error: e.error } : {}) });
      }
    } catch (err) {
      this.loadError = `chat-queue.json was not loaded: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** One chat's list (an empty one when it has none). */
  get(conversationId: string): ChatQueueState {
    const e = this.lists.get(conversationId);
    return { conversationId, items: e ? e.items.map((i) => structuredClone(i)) : [], ...(e?.paused ? { paused: e.paused } : {}), ...(e?.error ? { error: e.error } : {}) };
  }

  /** Every chat that has waiting messages. */
  list(): ChatQueueState[] {
    return [...this.lists.keys()].map((c) => this.get(c));
  }

  /**
   * Adds a message at the end. When the chat is idle and the list is not paused (and was empty) it
   * goes out at once, so a client may always "add" instead of choosing between send and queue.
   */
  async add(conversationId: string, send: QueuedSend): Promise<{ queue: ChatQueueState; itemId: string; sent?: { runId: string } }> {
    if (this.d.exists && !this.d.exists(conversationId)) throw new ChatQueueError("not_found", "Conversation not found");
    const e = this.entry(conversationId);
    if (e.items.length >= CHAT_QUEUE_CAP) throw new ChatQueueError("bad_request", `This chat already has ${CHAT_QUEUE_CAP} waiting messages. Wait for some to go out, or remove one.`);
    const item: ChatQueueItem = { id: `q_${ulid()}`, at: new Date(this.now()).toISOString(), send: structuredClone(send) };
    e.items.push(item);
    this.save(conversationId);
    const sent = await this.pump(conversationId);
    return { queue: this.get(conversationId), itemId: item.id, ...(sent ? { sent } : {}) };
  }

  remove(conversationId: string, id: string): ChatQueueState {
    const e = this.lists.get(conversationId);
    if (!e?.items.some((i) => i.id === id)) throw new ChatQueueError("not_found", "That message is not in the list (it may have been sent).");
    e.items = e.items.filter((i) => i.id !== id);
    this.save(conversationId);
    return this.get(conversationId);
  }

  move(conversationId: string, id: string, index: number): ChatQueueState {
    const e = this.lists.get(conversationId);
    const from = e?.items.findIndex((i) => i.id === id) ?? -1;
    if (!e || from < 0) throw new ChatQueueError("not_found", "That message is not in the list (it may have been sent).");
    const to = Math.max(0, Math.min(e.items.length - 1, index));
    if (to !== from) {
      const [it] = e.items.splice(from, 1);
      e.items.splice(to, 0, it!);
      this.save(conversationId);
    }
    return this.get(conversationId);
  }

  /** Clears the pause and sends the next message when the chat is idle. */
  async resume(conversationId: string): Promise<{ queue: ChatQueueState; sent?: { runId: string } }> {
    const e = this.lists.get(conversationId);
    if (e) {
      delete e.paused;
      delete e.error;
      this.save(conversationId);
    }
    const sent = await this.pump(conversationId);
    return { queue: this.get(conversationId), ...(sent ? { sent } : {}) };
  }

  /**
   * A run in the chat ended (its end event is stored). Finished: the next message goes out once the
   * chat is idle. Failed or stopped: the list pauses (when it has messages).
   */
  runEnded(conversationId: string, end: RunEnd): void {
    const e = this.lists.get(conversationId);
    if (!e?.items.length) return;
    if (end !== "finished") {
      if (!e.paused) {
        e.paused = end === "failed" ? "failed" : "stopped";
        this.save(conversationId);
      }
      return;
    }
    void this.pump(conversationId).catch((err) => console.error(`[chatQueue] ${err instanceof Error ? err.message : String(err)}`));
  }

  /** Drops a chat's list (the chat was deleted). */
  drop(conversationId: string): void {
    if (this.lists.delete(conversationId)) this.save(conversationId);
  }

  /** Sends the next message when the chat is idle and the list is not paused. */
  private async pump(conversationId: string): Promise<{ runId: string } | undefined> {
    const e = this.lists.get(conversationId);
    if (!e?.items.length || e.paused || this.sending.has(conversationId) || this.d.busy(conversationId)) return undefined;
    const item = e.items.shift()!;
    this.sending.add(conversationId);
    try {
      const r = await this.d.dispatch(conversationId, item.send);
      this.save(conversationId);
      return r;
    } catch (err) {
      // It stays first in the list; the list waits until the user fixes it and resumes, or removes it.
      e.items.unshift(item);
      e.paused = "send_failed";
      e.error = err instanceof Error ? err.message : String(err);
      this.save(conversationId);
      return undefined;
    } finally {
      this.sending.delete(conversationId);
      // A run that ended while its message was still being sent found the list busy: go on now.
      if (this.lists.get(conversationId)?.items.length && !this.d.busy(conversationId)) queueMicrotask(() => void this.pump(conversationId).catch(() => {}));
    }
  }

  private entry(conversationId: string): Entry {
    let e = this.lists.get(conversationId);
    if (!e) this.lists.set(conversationId, (e = { items: [] }));
    return e;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private save(changed: string): void {
    const e = this.lists.get(changed);
    if (e && !e.items.length) {
      // An empty list keeps no pause: the next message is sent as usual.
      this.lists.delete(changed);
    }
    if (this.d.file) {
      try {
        mkdirSync(dirname(this.d.file), { recursive: true });
        const tmp = `${this.d.file}.tmp`;
        writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.lists), null, 1));
        renameSync(tmp, this.d.file);
      } catch (err) {
        console.error(`[chatQueue] chat-queue.json was not saved: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    try {
      this.d.changed?.(this.get(changed));
    } catch {
      // A listener's error must not stop the queue.
    }
  }
}

/** What sending a queued message needs, beyond the Runner (all optional, as in chat.send). */
export interface QueueDispatchDeps {
  runner: Runner;
  store: Store;
  /** `@` mentions and files: resolved when the message goes out, not when it was queued. */
  resolveAttachments?: (conversationId: string, projectId: string | null, refs: AttachmentRef[], pick: { accountId?: string; model?: string }) => Promise<MessageAttachment[]>;
  /** The agent router: a message for "auto" picks its target when it goes out. */
  route?: (text: string, grounded?: boolean) => RouteDecision | undefined;
}

/**
 * Sends a queued message the way chat.send does: the router for "auto", the chat's last agent or
 * model when the message names none, attachments resolved now. Throws when it cannot start.
 */
export function queueDispatcher(d: QueueDispatchDeps): ChatQueueDeps["dispatch"] {
  return async (conversationId, queued) => {
    const conv = d.store.getConversation(conversationId);
    if (!conv) throw new ChatQueueError("not_found", "Conversation not found");
    const { attachments: refs, ...send } = queued;
    const q: SendInput = { conversationId, ...send };
    // In a team chat the lead always answers: "auto" is not routed (QN6).
    if (q.agentId === AUTO_AGENT_ID && conv.team) delete q.agentId;
    else if (q.agentId === AUTO_AGENT_ID) {
      const route = d.route?.(q.text, q.grounded);
      delete q.agentId;
      if (route?.target.kind === "agent") q.agentId = route.target.agentId;
      else if (route?.target.kind === "native") Object.assign(q, { accountId: route.target.accountId, model: route.target.model });
      if (route) delete q.autoModel;
    }
    // Nothing chosen (a phone's message): the chat's last agent or model, as chat.send does for devices.
    if (!q.agentId && !q.autoModel && !(q.accountId && q.model)) {
      const last = d.store.events(conversationId, 0, ["run.started"]).map((e) => e.payload as RunStartedPayload).filter((x) => !x.coordinator).at(-1);
      // A team chat's lead answers whatever ran last (a lead change); the Runner picks it.
      if (last?.agentId && last.agentId !== "native") {
        if (!conv.team) q.agentId = last.agentId;
      } else if (last?.accountId && last.model) Object.assign(q, { accountId: last.accountId, model: last.model });
      else if (last?.autoModel) q.autoModel = true;
    }
    if (refs?.length) {
      if (!d.resolveAttachments) throw new ChatQueueError("bad_request", "Attachments are not available");
      const attachments = await d.resolveAttachments(conversationId, conv.projectId, refs, { ...(q.accountId ? { accountId: q.accountId } : {}), ...(q.model ? { model: q.model } : {}) });
      if (attachments.length) q.attachments = attachments;
    }
    const { runId } = d.runner.send(q);
    return { runId };
  };
}
