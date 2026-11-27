import type { BusEvent, Conversation, PermissionDecision, PermissionRequestedPayload } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { PermissionCard } from "../views/ChatView";

/** Every permission request that waits, from any chat. The first answer wins, here or at the PC. */
export function RemoteApprovals({ waiting, canApprove, onResolved, onOpenChat }: { waiting: BusEvent<PermissionRequestedPayload>[]; canApprove: boolean; onResolved: (id: string) => void; onOpenChat: (id: string) => void }) {
  const core = useCore();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("conversation.list", {}).then(setConvs, () => {});
  }, [core, waiting.length]);
  const title = (id: string) => convs.find((c) => c.id === id)?.title ?? "A chat";
  const decide = (requestId: string, decision: PermissionDecision) => {
    setError(undefined);
    core.call("permission.respond", { requestId, decision }).then(() => onResolved(requestId), (e: Error) => setError(e.message));
  };
  return (
    <main className="remote-page">
      <h1 className="t3-title">Waiting for you</h1>
      {error && <p className="hint err" role="alert">{error}</p>}
      {waiting.length === 0 && <p className="t3-muted">Nothing waits for your approval.</p>}
      {waiting.map((e) => (
        <div key={e.payload.requestId} className="remote-approval">
          <button className="t3-btn t3-btn--sm t3-btn--ghost remote-approval-chat" onClick={() => onOpenChat(e.conversationId)}>
            <i className="codicon codicon-comment" aria-hidden="true" /> {title(e.conversationId)}
          </button>
          {canApprove ? (
            <PermissionCard tool={e.payload} where={e.runId?.startsWith("cli_") ? "An agent using the CLI" : "The assistant"} onDecide={(d) => decide(e.payload.requestId, d)} />
          ) : (
            <p className="t3-muted hint">This device may not approve. Answer at the PC, or allow it in Settings → Devices.</p>
          )}
        </div>
      ))}
    </main>
  );
}
