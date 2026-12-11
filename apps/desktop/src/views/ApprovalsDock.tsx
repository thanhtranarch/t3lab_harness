import type { BusEvent, PermissionDecision, PermissionRequestedPayload, PermissionResolvedPayload } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore, useOpenChat } from "../core/useCore";
import { useAppState } from "../core/appState";
import { lazyPart } from "../core/lazyPreload";
import { useT } from "../i18n";

const PermissionCard = lazyPart(() => import("./PermissionCard").then((m) => m.PermissionCard));

/**
 * Approvals from chats that are not on screen, and from agents using the `t3` CLI.
 * They float bottom-right so a waiting agent is never stuck unseen.
 */
export function ApprovalsDock() {
  const t = useT();
  const core = useCore();
  const [openChat] = useOpenChat();
  const { view } = useAppState();
  const [waiting, setWaiting] = useState<BusEvent<PermissionRequestedPayload>[]>([]);

  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    void core.watchApprovals((e) => {
      if (e.type === "permission.requested") {
        const req = e as BusEvent<PermissionRequestedPayload>;
        setWaiting((w) => (w.some((x) => x.payload.requestId === req.payload.requestId) ? w : [...w, req]));
      } else if (e.type === "permission.resolved") {
        const id = (e.payload as PermissionResolvedPayload).requestId;
        setWaiting((w) => w.filter((x) => x.payload.requestId !== id));
      }
    }).then((o) => (gone ? o() : (off = o))).catch(() => {});
    return () => {
      gone = true;
      off?.();
    };
  }, [core]);

  const shown = waiting.filter((e) => e.conversationId !== openChat);
  // The Inbox lists them with the same card: no second copy floating over it.
  if (!shown.length || view === "inbox") return null;

  const decide = (requestId: string, decision: PermissionDecision, reason?: string) => {
    setWaiting((w) => w.filter((x) => x.payload.requestId !== requestId));
    void core.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).catch(() => {});
  };

  return (
    <div className="dock" aria-label={t("approvals.waitingForYou")}>
      {shown.map((e) => (
        <PermissionCard key={e.payload.requestId} tool={e.payload} where={e.runId?.startsWith("cli_") ? t("approvals.cliAgent") : t("approvals.otherChat")} onDecide={(d, reason) => decide(e.payload.requestId, d, reason)} />
      ))}
    </div>
  );
}
