import type { PermissionDecision, ToolInfo } from "@t3lab/protocol";
import { ulid } from "ulid";

interface Pending {
  conversationId: string;
  toolId: string;
  resolve: (d: PermissionDecision) => void;
}

/**
 * Decides whether a tool call may run (section 9.3).
 * read tools run; write tools ask, unless the user allowed that tool for this chat.
 */
export class PermissionEngine {
  private readonly allowed = new Map<string, Set<string>>();
  private readonly pending = new Map<string, Pending>();

  needsAsk(conversationId: string, tool: ToolInfo): boolean {
    if (tool.risk === "read") return false;
    return !this.allowed.get(conversationId)?.has(tool.id);
  }

  /** Creates a request; the returned promise settles when the user answers or the run is cancelled. */
  ask(conversationId: string, toolId: string, signal?: AbortSignal): { requestId: string; decision: Promise<PermissionDecision> } {
    const requestId = `perm_${ulid()}`;
    const decision = new Promise<PermissionDecision>((resolve) => {
      this.pending.set(requestId, { conversationId, toolId, resolve });
      signal?.addEventListener("abort", () => this.respond(requestId, "deny"), { once: true });
    });
    return { requestId, decision };
  }

  respond(requestId: string, decision: PermissionDecision): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    this.pending.delete(requestId);
    if (decision === "allow_conversation") {
      let set = this.allowed.get(p.conversationId);
      if (!set) this.allowed.set(p.conversationId, (set = new Set()));
      set.add(p.toolId);
    }
    p.resolve(decision);
    return true;
  }
}
