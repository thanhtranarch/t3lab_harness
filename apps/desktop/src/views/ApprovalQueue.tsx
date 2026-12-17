/**
 * One approval queue (CX14, roadmap/w-chat-ux.md W.4.4 rule 4): every request of the chat and of the
 * runs it started, oldest first, in one list above the status line, each card with the name of the
 * agent that asks. A and D act on the focused card only (PermissionCard's own keys); there is no
 * "Allow all". Requests of other chats stay in the ApprovalsDock.
 */
import type { PermissionDecision } from "@t3lab/protocol";
import type { ThreadTool } from "../core/thread";
import { useT } from "../i18n";
import { PermissionCard } from "./PermissionCard";

export function ApprovalQueue({ asking, inProject, onDecide }: { asking: readonly ThreadTool[]; inProject: boolean; onDecide: (requestId: string | undefined, d: PermissionDecision, reason?: string) => void }) {
  const t = useT();
  if (asking.length === 0) return null;
  return (
    <section className="approval-queue" aria-label={t("lanes.approvals", { count: asking.length })}>
      {asking.length > 1 && <p className="t3-label approval-queue-head">{t("lanes.approvals", { count: asking.length })}</p>}
      <ol className="approval-queue-list">
        {asking.map((tool) => (
          <li key={tool.callId} className="approval-queue-item">
            <PermissionCard tool={tool} inProject={inProject} {...(tool.via ? { where: tool.via } : {})} onDecide={(d, reason) => onDecide(tool.requestId, d, reason)} />
          </li>
        ))}
      </ol>
    </section>
  );
}
