/**
 * Who is doing what (the "Activity" panel), run limits, and the chat message queue kept by the
 * Core (docs/architecture.md, multi-agent operation). The Core's RunScheduler gives every agent
 * run a slot before its session opens; the ChatQueue sends a chat's waiting messages one by one,
 * whether or not a UI is connected.
 *
 * This file must not import api.ts (api.ts spreads these schemas): shared pieces come from the
 * small files they live in.
 */
import { z } from "zod";
import { AttachmentRefSchema, MAX_ATTACHMENTS, type AttachmentRef } from "./composer.js";
import { MAX_IMAGE_BASE64, MAX_IMAGES } from "./limits.js";
import type { ImageAttachment } from "./drawings.js";

/** How many runs may go at once (Settings → Run guards; saved in ops.json). */
export interface RunLimits {
  /** Agent runs at the same time, all chats together. Pipelines, parallel runs and group chats that only coordinate do not count. */
  maxRuns: number;
  /** Runs of one external agent (Codex, Claude Code …) at the same time: each is its own session and process. */
  perExternalAgent: number;
  /** Runs on one cloud provider account at the same time. Local servers keep their own request queue. */
  perCloudAccount: number;
}

/** The owner's defaults (2026-12-03): six runs, two sessions per external agent, four per cloud account. */
export const DEFAULT_RUN_LIMITS: RunLimits = { maxRuns: 6, perExternalAgent: 2, perCloudAccount: 4 };

export const RunLimitsSchema = z.object({
  maxRuns: z.number().int().min(1).max(64),
  perExternalAgent: z.number().int().min(1).max(32),
  perCloudAccount: z.number().int().min(1).max(64),
});

/** Why a run waits for a slot. */
export type RunWaitReason = "max_runs" | "agent_limit" | "account_limit";

/** What a run is doing now, as the Activity panel shows it. */
export type OpsRunState = "queued" | "running" | "waiting_user" | "waiting_lease" | "delegating";

export interface OpsRun {
  runId: string;
  conversationId: string;
  agentId: string;
  label: string;
  /** The run that delegated this one (a tree in the panel). */
  parentRunId?: string;
  /** Pipeline, parallel run or group chat: coordinates only, holds no slot. */
  coordinator?: "pipeline" | "parallel" | "group" | "recipe" | "multi";
  state: OpsRunState;
  /** ISO time the run started. */
  since: string;
  /** The tool call running now, when one is. */
  tool?: { callId: string; name: string };
  /** Calls the mode (Auto or Accept edits) let run in this run (tools of ours and external agents' own actions). */
  autoApproved: number;
}

/** A run waiting for a slot, in the order slots are given. */
export interface OpsQueued {
  runId: string;
  conversationId?: string;
  agentId: string;
  /** Runs before it in the queue. */
  ahead: number;
  reason: RunWaitReason;
  priority: "user" | "child" | "background";
  since: string;
}

/** A resource lease (multi-agent operation: who edits which document). Filled once leases exist. */
export interface OpsLease {
  resource: string;
  holder: { runId?: string; label: string; conversationId?: string };
  since: string;
  waiters: number;
}

export interface OpsStatus {
  runs: OpsRun[];
  queue: OpsQueued[];
  leases: OpsLease[];
  limits: RunLimits;
  /** Chats with waiting messages (the Core's chat queue). */
  chatQueues: { conversationId: string; items: number; paused?: ChatQueuePause }[];
}

// ---- The chat message queue -------------------------------------------------------------

/** At most this many waiting messages per chat (the same cap as the desktop's list). */
export const CHAT_QUEUE_CAP = 10;

const QueuedImageSchema = z.object({
  mediaType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  data: z.string().min(1).max(MAX_IMAGE_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64"),
  label: z.string().max(300).optional(),
});

/** One waiting message: what chat.send would get, kept until it is sent. */
export const QueuedSendSchema = z.object({
  text: z.string().min(1).max(200_000),
  agentId: z.string().min(1).max(100).optional(),
  accountId: z.string().optional(),
  model: z.string().min(1).optional(),
  reasoning: z.enum(["off", "low", "medium", "high"]).optional(),
  grounded: z.boolean().optional(),
  lean: z.boolean().optional(),
  autoModel: z.boolean().optional(),
  images: z.array(QueuedImageSchema).max(MAX_IMAGES).optional(),
  attachments: z.array(AttachmentRefSchema).max(MAX_ATTACHMENTS).optional(),
});

export interface QueuedSend {
  text: string;
  agentId?: string;
  accountId?: string;
  model?: string;
  reasoning?: "off" | "low" | "medium" | "high";
  grounded?: boolean;
  lean?: boolean;
  autoModel?: boolean;
  images?: ImageAttachment[];
  attachments?: AttachmentRef[];
}

export interface ChatQueueItem {
  id: string;
  /** ISO time it was added. */
  at: string;
  send: QueuedSend;
}

/**
 * Why the list stopped sending: a run failed or was stopped, the Core started again with a list
 * from before ("restored": nothing goes out by itself), or the next message could not be sent.
 */
export type ChatQueuePause = "failed" | "stopped" | "restored" | "send_failed";

export interface ChatQueueState {
  conversationId: string;
  items: ChatQueueItem[];
  paused?: ChatQueuePause;
  /** send_failed: why. */
  error?: string;
}

const ConversationId = z.string().min(1).max(100);
const ItemId = z.string().min(1).max(100);

export const OpsRequestSchemas = {
  /** Runs, queue, leases and limits at a glance. */
  "ops.status": z.object({}),
  "ops.limits": z.object({}),
  /** UI only. Any field left out keeps its value. */
  "ops.setLimits": RunLimitsSchema.partial(),
  /** Stops every run. UI only. */
  "ops.cancelAll": z.object({}),
  /** One chat's list, or every chat's that has one. */
  "chatQueue.list": z.object({ conversationId: ConversationId.optional() }),
  /** Adds a message at the end; when the chat is idle and the list is not paused it is sent at once. */
  "chatQueue.add": z.object({ conversationId: ConversationId, send: QueuedSendSchema }),
  "chatQueue.remove": z.object({ conversationId: ConversationId, id: ItemId }),
  /** Moves an item to an index (0 = next). */
  "chatQueue.move": z.object({ conversationId: ConversationId, id: ItemId, index: z.number().int().min(0).max(CHAT_QUEUE_CAP) }),
  /** Clears the pause and sends the next message when the chat is idle. */
  "chatQueue.resume": z.object({ conversationId: ConversationId }),
};

export interface OpsResults {
  "ops.status": OpsStatus;
  "ops.limits": { limits: RunLimits; defaults: RunLimits };
  "ops.setLimits": { limits: RunLimits; defaults: RunLimits };
  "ops.cancelAll": { cancelled: number };
  "chatQueue.list": ChatQueueState[];
  /** sent: the run it started, when it went out at once. */
  "chatQueue.add": { queue: ChatQueueState; itemId: string; sent?: { runId: string } };
  "chatQueue.remove": ChatQueueState;
  "chatQueue.move": ChatQueueState;
  "chatQueue.resume": { queue: ChatQueueState; sent?: { runId: string } };
}
