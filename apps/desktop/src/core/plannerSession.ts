// The planner session hooks, apart from the cards (views/PlannerParts.tsx), so the chat can use them
// at startup while the cards load on demand (roadmap O10).
import type { PlannerSession } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { fetchedIsCurrent, sessionOfView, type PlannerView } from "./planner";
import { useCore } from "./useCore";

/**
 * One planner session, live: `planner.get` once, and again whenever the planner events of the chat
 * change (`view.ticks`) or an approvals push names the session. Until the Core answers, and while its
 * answer is older than the events, the session is drawn from the events.
 */
export function usePlannerSession(o: { conversationId: string; sessionId?: string | undefined; view?: PlannerView | undefined; watch?: boolean }): { session: PlannerSession | undefined; refresh: () => void } {
  const core = useCore();
  const [fetched, setFetched] = useState<PlannerSession>();
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  const sid = o.sessionId ?? o.view?.sessionId;
  useEffect(() => {
    let live = true;
    core.call("planner.get", sid ? { sessionId: sid } : { conversationId: o.conversationId }).then((s) => live && setFetched(s), () => live && setFetched(undefined));
    return () => { live = false; };
  }, [core, sid, o.conversationId, o.view?.ticks, n]);
  useEffect(() => {
    if (!o.watch) return;
    let off: (() => void) | undefined;
    let gone = false;
    void core.watchApprovals((e) => {
      if ((e.type === "planner.state" || e.type === "planner.accepted" || e.type === "planner.proposed") && (!sid || (e.payload as { sessionId?: string }).sessionId === sid)) refresh();
    }).then((x) => (gone ? x() : (off = x)), () => {});
    return () => { gone = true; off?.(); };
  }, [core, o.watch, sid, refresh]);
  const fresh = fetchedIsCurrent(fetched, o.view);
  const session = fresh ? fetched : o.view ? sessionOfView(o.view, o.conversationId) : fetched;
  return { session, refresh };
}

/** The planner session whose accepted plan runs in this team chat: the lock of the composer follows its state. */
export function usePlanLock(conversationId: string | undefined, sessionId: string | undefined): PlannerSession | undefined {
  const { session } = usePlannerSession({ conversationId: conversationId ?? "", sessionId, watch: !!sessionId });
  return sessionId ? session : undefined;
}

