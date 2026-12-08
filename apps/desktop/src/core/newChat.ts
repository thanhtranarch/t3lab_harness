import type { Conversation, PermissionMode, Results } from "@t3lab/protocol";
import type { CoreClient } from "./client";

/**
 * Creates the chat a message or a Hub run (pipeline, parallel, group) starts in, sets the mode the
 * composer picked before the chat existed (9.3), and subscribes to it. Every start goes through here,
 * so a mode picked on the start screen applies whichever way the chat is started.
 */
export async function createChat(
  core: Pick<CoreClient, "call" | "subscribe">,
  o: { projectId?: string | undefined; /** Start it as a team chat (agent teams). */ teamId?: string | undefined; mode?: PermissionMode | undefined; onMode?: (s: Results["permissions.setMode"]) => void; onCreated?: (c: Conversation) => void },
): Promise<Conversation> {
  const c = await core.call("conversation.create", { ...(o.projectId ? { projectId: o.projectId } : {}), ...(o.teamId ? { teamId: o.teamId } : {}) });
  o.onCreated?.(c);
  if (o.mode) o.onMode?.(await core.call("permissions.setMode", { mode: o.mode, conversationId: c.id }));
  await core.subscribe(c.id);
  return c;
}
