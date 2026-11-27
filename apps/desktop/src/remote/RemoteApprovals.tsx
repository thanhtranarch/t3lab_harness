import type { BusEvent, Conversation, MemoryProposedPayload, PermissionDecision, PermissionRequestedPayload, QuestionAskedPayload } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { PermissionCard } from "../views/ChatView";
import { QuestionCard } from "../views/HubParts";

export interface RemoteApprovalsProps {
  waiting: BusEvent<PermissionRequestedPayload>[];
  /** ask_user questions still open (Hub 2): answered with question.respond (approve scope). */
  questions?: BusEvent<QuestionAskedPayload>[];
  /** Memory proposals of agents: shown here, accepted or rejected at the PC only. */
  proposals?: BusEvent<MemoryProposedPayload>[];
  canApprove: boolean;
  onResolved: (id: string) => void;
  onOpenChat: (id: string) => void;
}

/**
 * Every permission request and agent question that waits, from any chat. The first answer
 * wins, here or at the PC. A handoff request is a permission request with its own card.
 */
export function RemoteApprovals(props: RemoteApprovalsProps) {
  const core = useCore();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [error, setError] = useState<string>();
  const count = props.waiting.length + (props.questions?.length ?? 0);
  useEffect(() => {
    core.call("conversation.list", {}).then(setConvs, () => {});
  }, [core, count]);
  const decide = (requestId: string, decision: PermissionDecision) => {
    setError(undefined);
    core.call("permission.respond", { requestId, decision }).then(() => props.onResolved(requestId), (e: Error) => setError(e.message));
  };
  const answer = (questionId: string, text: string) => {
    setError(undefined);
    core.call("question.respond", { questionId, answer: text }).then(() => props.onResolved(questionId), (e: Error) => setError(e.message));
  };
  return <RemoteApprovalsView {...props} titleOf={(id) => convs.find((c) => c.id === id)?.title ?? "A chat"} error={error} onDecide={decide} onAnswer={answer} />;
}

/** The view, without the Core (tests). */
export function RemoteApprovalsView({ waiting, questions = [], proposals = [], canApprove, onOpenChat, titleOf, error, onDecide, onAnswer }: RemoteApprovalsProps & {
  titleOf: (conversationId: string) => string;
  error?: string | undefined;
  onDecide: (requestId: string, d: PermissionDecision) => void;
  onAnswer: (questionId: string, answer: string) => void;
}) {
  const chat = (id: string) => (
    <button className="t3-btn t3-btn--sm t3-btn--ghost remote-approval-chat" onClick={() => onOpenChat(id)}>
      <i className="codicon codicon-comment" aria-hidden="true" /> {titleOf(id)}
    </button>
  );
  const noApprove = <p className="t3-muted hint">This device may not approve or answer. Answer at the PC, or allow it in Settings → Devices.</p>;
  return (
    <main className="remote-page">
      <h1 className="t3-title">Waiting for you</h1>
      {error && <p className="hint err" role="alert">{error}</p>}
      {waiting.length === 0 && questions.length === 0 && <p className="t3-muted">Nothing waits for your approval or answer.</p>}
      {questions.map((e) => (
        <div key={e.payload.questionId} className="remote-approval">
          {chat(e.conversationId)}
          {canApprove ? <QuestionCard question={{ questionId: e.payload.questionId, question: e.payload.question, options: e.payload.options ?? [], agentLabel: e.payload.agentLabel, ...(e.payload.via ? { via: e.payload.via.label } : {}), status: "open" }} onAnswer={(a) => onAnswer(e.payload.questionId, a)} /> : noApprove}
        </div>
      ))}
      {waiting.map((e) => (
        <div key={e.payload.requestId} className="remote-approval">
          {chat(e.conversationId)}
          {canApprove ? (
            <PermissionCard tool={e.payload} where={e.runId?.startsWith("cli_") ? "An agent using the CLI" : "The assistant"} onDecide={(d) => onDecide(e.payload.requestId, d)} />
          ) : noApprove}
        </div>
      ))}
      {proposals.length > 0 && (
        <>
          <h2 className="t3-label">Memory proposals</h2>
          {proposals.map((e) => (
            <div key={e.payload.memory.id} className="remote-approval">
              {chat(e.conversationId)}
              <section className="t3-card remember proposal" aria-label="Memory proposal">
                <span className="t3-label">Memory proposed by {e.payload.agentLabel}</span>
                <p className="mem-body">{e.payload.memory.body}</p>
                <p className="t3-faint hint">Accept or reject it at the PC: memories change what every chat sends to the model.</p>
              </section>
            </div>
          ))}
        </>
      )}
    </main>
  );
}
