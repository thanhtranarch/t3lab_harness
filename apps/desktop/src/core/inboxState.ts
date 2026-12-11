/**
 * The Inbox's live state (roadmap/m-app-features.md F01), kept for the whole app so the rail
 * badge counts while another view shows. Everything comes from Core events, no polling:
 * approvals and ask_user questions from approvals.subscribe, durable questions from
 * questions.list (asked again when question.asked / question.answered of one arrives), finished
 * subagent runs from inbox.list and its { type: "inbox" } push. Answers use the same RPCs as the
 * chat and "Needs you": permission.respond and question.respond; nothing new can be approved.
 */
import type { BusEvent, InboxChat, InboxPlan, InboxRun, PermissionDecision, Question, QuestionAskedPayload, QuestionRespondResult } from "@t3lab/protocol";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CoreClient } from "./client";
import { applyWaitingEvent, inboxCounts, inboxItems, unnamedChats, type InboxItem, type InboxKind, type Waiting } from "./inbox";

export interface InboxState {
  items: InboxItem[];
  counts: Record<InboxKind | "all", number>;
  chats: ReadonlyMap<string, InboxChat>;
  /** inbox.list answered at least once. */
  loaded: boolean;
  error?: string;
  approve(requestId: string, decision: PermissionDecision, reason?: string): void;
  /** Answers an agent's ask_user question with one of its options. */
  answerAsk(questionId: string, answer: string): Promise<void>;
  /** Answers a scheduled check's question with one of its choices (it may start a follow-up chat). */
  answerQuestion(q: Question, choiceId: string): Promise<QuestionRespondResult>;
  /** Finished subagent runs leave the inbox. */
  markSeen(ids: string[]): void;
}

const EMPTY: InboxState = {
  items: [], counts: { all: 0, approval: 0, question: 0, run: 0, plan: 0 }, chats: new Map(), loaded: false,
  approve: () => {}, answerAsk: async () => {}, answerQuestion: async () => ({ ok: false }) as QuestionRespondResult, markSeen: () => {},
};

export const InboxContext = createContext<InboxState>(EMPTY);
export const useInbox = () => useContext(InboxContext);

/** Expired questions leave the list without a Core call: the clock is checked once a minute. */
const CLOCK_MS = 60_000;

/**
 * @param openConversationId the chat on screen: its finished subagent runs count as seen.
 * @param shown the Inbox view is on screen (the rail badge counts either way).
 */
export function useInboxSource(client: CoreClient | null, openConversationId?: string, shown = true): InboxState {
  const [waiting, setWaiting] = useState<Waiting>({ approvals: [], asks: [], questions: [] });
  const [runs, setRuns] = useState<InboxRun[]>([]);
  const [plans, setPlans] = useState<InboxPlan[]>([]);
  const [chats, setChats] = useState<ReadonlyMap<string, InboxChat>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const seenSent = useRef(new Set<string>());

  const loadList = useCallback(async () => {
    if (!client) return;
    try {
      const r = await client.call("inbox.list", {});
      setRuns(r.runs.filter((x) => !seenSent.current.has(x.id)));
      setPlans((r.plans ?? []).filter((x) => !seenSent.current.has(x.id)));
      setChats((m) => {
        const next = new Map(m);
        for (const c of r.chats) next.set(c.id, c);
        return next;
      });
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoaded(true);
    }
  }, [client]);

  const loadQuestions = useCallback(async () => {
    if (!client) return;
    // Off by IT policy, or a Core without schedules: no durable questions.
    const q = await client.call("questions.list", { state: "open" }).catch(() => [] as Question[]);
    setWaiting((w) => ({ ...w, questions: q.filter((x) => x.state === "open") }));
  }, [client]);

  useEffect(() => {
    if (!client) return;
    let gone = false;
    let offApprovals: (() => void) | undefined;
    const onApproval = (e: BusEvent) => {
      // A plan proposed, accepted or changed state in any chat: its Inbox row comes from inbox.list.
      if (e.type === "planner.proposed" || e.type === "planner.accepted" || e.type === "planner.state") return void loadList();
      if (e.type === "question.asked" && (e.payload as QuestionAskedPayload).durable) return void loadQuestions();
      setWaiting((w) => applyWaitingEvent(w, e).next);
    };
    void client.watchApprovals(onApproval).then((o) => (gone ? o() : (offApprovals = o))).catch(() => {});
    const offInbox = client.onInbox(() => void loadList());
    // After a reconnect the Core replays what still waits: start from that, and ask again for the rest.
    let first = true;
    const offState = client.onState((s) => {
      if (s !== "open") return;
      if (first) return void (first = false);
      setWaiting((w) => ({ ...w, approvals: [], asks: [] }));
      void loadList();
      void loadQuestions();
    });
    if (client.state === "open") first = false;
    void loadList();
    void loadQuestions();
    return () => {
      gone = true;
      offApprovals?.();
      offInbox();
      offState();
    };
  }, [client, loadList, loadQuestions]);

  // The clock of the "… ago" times ticks only while the Inbox is on screen; it is set when it shows.
  useEffect(() => {
    if (!shown) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [shown]);

  const markSeen = useCallback((ids: string[]) => {
    const fresh = ids.filter((id) => !seenSent.current.has(id));
    if (!fresh.length || !client) return;
    for (const id of fresh) seenSent.current.add(id);
    setRuns((r) => r.filter((x) => !fresh.includes(x.id)));
    setPlans((p) => p.filter((x) => !fresh.includes(x.id)));
    void client.call("inbox.seen", { ids: fresh }).catch(() => {});
  }, [client]);

  // A run of the chat on screen is seen there.
  useEffect(() => {
    if (!openConversationId) return;
    const ids = runs.filter((r) => r.conversationId === openConversationId).map((r) => r.id);
    if (ids.length) markSeen(ids);
  }, [openConversationId, runs, markSeen]);

  const items = useMemo(() => inboxItems({ ...waiting, runs, plans }, now), [waiting, runs, plans, now]);

  // An item from a chat the Core has not named yet (a new chat): ask once more for the names.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const missing = unnamedChats(items, chats).filter((id) => !asked.current.has(id));
    if (!missing.length) return;
    for (const id of missing) asked.current.add(id);
    void loadList();
  }, [items, chats, loadList]);

  const approve = useCallback((requestId: string, decision: PermissionDecision, reason?: string) => {
    setWaiting((w) => ({ ...w, approvals: w.approvals.filter((x) => x.payload.requestId !== requestId) }));
    void client?.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).catch(() => {});
  }, [client]);

  const answerAsk = useCallback(async (questionId: string, answer: string) => {
    if (!client) return;
    await client.call("question.respond", { questionId, answer });
    setWaiting((w) => ({ ...w, asks: w.asks.filter((x) => x.payload.questionId !== questionId) }));
  }, [client]);

  const answerQuestion = useCallback(async (q: Question, choiceId: string) => {
    if (!client) throw new Error("No Core");
    const r = await client.call("question.respond", { questionId: q.id, choiceId });
    setWaiting((w) => ({ ...w, questions: w.questions.filter((x) => x.id !== q.id) }));
    return r;
  }, [client]);

  const counts = useMemo(() => inboxCounts(items), [items]);
  return useMemo(
    () => ({ items, counts, chats, loaded, ...(error ? { error } : {}), approve, answerAsk, answerQuestion, markSeen }),
    [items, counts, chats, loaded, error, approve, answerAsk, answerQuestion, markSeen],
  );
}
