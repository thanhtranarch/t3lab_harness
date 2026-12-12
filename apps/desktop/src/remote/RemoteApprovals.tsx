import { revitDocumentName, type BatchRun, type BusEvent, type ChangeSet, type ConsentDecision, type ConsentRequestedPayload, type Conversation, type MemoryProposedPayload, type PermissionDecision, type PermissionRequestedPayload, type QuestionAskedPayload } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { PermissionCard } from "../views/PermissionCard";
import { ConsentCard } from "../views/LiveView";
import { QuestionCard } from "../views/HubParts";
import { ProposalCard } from "../views/Hub2Parts";
import { BatchReview, RevitReview, useBatches } from "./RemoteRuns";
import { useT } from "../i18n";

export interface RemoteApprovalsProps {
  waiting: BusEvent<PermissionRequestedPayload>[];
  /** ask_user questions still open (Hub 2): answered with question.respond (approve scope). */
  questions?: BusEvent<QuestionAskedPayload>[];
  /** Memory proposals of agents: Accept, Edit or Reject (approve scope). */
  proposals?: BusEvent<MemoryProposedPayload>[];
  /** "Send this chat to <cloud host>?" cards (4.5): answered with consent.respond (approve scope). */
  consents?: BusEvent<ConsentRequestedPayload>[];
  canApprove: boolean;
  onResolved: (id: string) => void;
  onOpenChat: (id: string) => void;
}

/** Chats looked at for open Revit change sets: the newest ones. */
const REVIT_CHATS = 20;

/**
 * Everything that waits for the user, from any chat: permission requests (a handoff request has
 * its own card), agents' questions, memory proposals, open Revit change sets and batch writes in
 * review. The first answer wins, here or at the PC.
 */
export function RemoteApprovals(props: RemoteApprovalsProps) {
  const t = useT();
  const core = useCore();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [revit, setRevit] = useState<ChangeSet[]>([]);
  const [error, setError] = useState<string>();
  const batches = useBatches(props.canApprove);
  const count = props.waiting.length + (props.questions?.length ?? 0) + (props.consents?.length ?? 0);

  const loadRevit = useCallback(async (list: Conversation[]) => {
    const sets = await Promise.all(list.slice(0, REVIT_CHATS).map((c) => core.call("changeset.list", { conversationId: c.id }).catch(() => [] as ChangeSet[])));
    // Every Revit set is kept, so a set applied or discarded on its review screen still shows its result there.
    setRevit(sets.flat().filter((cs) => cs.target === "revit"));
  }, [core]);
  useEffect(() => {
    let live = true;
    const tick = () => core.call("conversation.list", {}).then((l) => {
      if (!live) return;
      setConvs(l);
      if (props.canApprove) void loadRevit(l);
    }, () => {});
    void tick();
    // Revit change sets are chat events; the tab looks again every few seconds while it is open.
    const t = setInterval(tick, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [core, count, props.canApprove, loadRevit]);

  const decide = (requestId: string, decision: PermissionDecision, reason?: string) => {
    setError(undefined);
    core.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).then(() => props.onResolved(requestId), (e: Error) => setError(e.message));
  };
  const consent = (consentId: string, decision: ConsentDecision) => {
    setError(undefined);
    core.call("consent.respond", { consentId, decision }).then(() => props.onResolved(consentId), (e: Error) => setError(e.message));
  };
  const answer = (questionId: string, text: string) => {
    setError(undefined);
    core.call("question.respond", { questionId, answer: text }).then(() => props.onResolved(questionId), (e: Error) => setError(e.message));
  };
  const memory = {
    accept: (id: string, acceptFlagged = false) => core.call("memory.update", { id, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => props.onResolved(id)),
    edit: (e: BusEvent<MemoryProposedPayload>, body: string, kind: MemoryProposedPayload["memory"]["kind"], inProject: boolean, acceptFlagged = false) =>
      core.call("memory.update", { id: e.payload.memory.id, body, kind, projectId: inProject ? (e.payload.memory.projectId ?? null) : null, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => props.onResolved(e.payload.memory.id)),
    reject: (id: string) => core.call("memory.delete", { id }).then(() => props.onResolved(id)),
  };
  const review = batches?.filter((b) => b.state === "review") ?? [];
  const waitingRevit = revit.filter((cs) => cs.state === "open" && cs.items.some((i) => i.kind === "revit" && i.status === "pending"));
  // A review opens on its own screen, so Apply is the one primary action there.
  const [open, setOpen] = useState<{ kind: "revit" | "batch"; id: string }>();
  const openSet = open?.kind === "revit" ? revit.find((x) => x.id === open.id) : undefined;
  const openBatch = open?.kind === "batch" ? batches?.find((x) => x.id === open.id) : undefined;
  if (openSet || openBatch) {
    return (
      <main className="remote-page">
        <div className="remote-head">
          <button className="t3-icon-btn" title={t("phone.backApprovals")} onClick={() => setOpen(undefined)}>
            <i className="codicon codicon-arrow-left" aria-hidden="true" />
          </button>
          <h1 className="t3-title">{openSet ? `${t("cs.revitChanges")} · ${openSet.document ? revitDocumentName(openSet.document) : "Revit"}` : `${t("phone.batchReview")} · ${openBatch!.title}`}</h1>
        </div>
        {openSet ? <RevitReview changeSet={openSet} onChanged={() => void loadRevit(convs)} /> : <BatchReview b={openBatch!} />}
      </main>
    );
  }
  return (
    <RemoteApprovalsView {...props} titleOf={(id) => convs.find((c) => c.id === id)?.title ?? t("phone.aChat")} error={error} onDecide={decide} onAnswer={answer} onConsent={consent}
      onAccept={memory.accept} onEdit={memory.edit} onReject={memory.reject}
      revit={waitingRevit} batches={review} onReview={(kind, id) => setOpen({ kind, id })} />
  );
}

/** The view, without the Core (tests). */
export function RemoteApprovalsView({ waiting, questions = [], proposals = [], consents = [], canApprove, onOpenChat, titleOf, error, onDecide, onAnswer, onConsent, onAccept, onEdit, onReject, revit = [], batches = [], onReview }: RemoteApprovalsProps & {
  titleOf: (conversationId: string) => string;
  error?: string | undefined;
  onDecide: (requestId: string, d: PermissionDecision, reason?: string) => void;
  onAnswer: (questionId: string, answer: string) => void;
  onConsent?: (consentId: string, d: ConsentDecision) => void;
  onAccept?: (memoryId: string, acceptFlagged?: boolean) => Promise<void>;
  onEdit?: (e: BusEvent<MemoryProposedPayload>, body: string, kind: MemoryProposedPayload["memory"]["kind"], inProject: boolean, acceptFlagged?: boolean) => Promise<void>;
  onReject?: (memoryId: string) => Promise<void>;
  /** Open Revit change sets with rows to apply, from the newest chats. */
  revit?: ChangeSet[];
  /** Write batches waiting for review. */
  batches?: BatchRun[];
  onReview?: (kind: "revit" | "batch", id: string) => void;
}) {
  const t = useT();
  const chat = (id: string) => (
    <button className="t3-btn t3-btn--sm t3-btn--ghost remote-approval-chat" onClick={() => onOpenChat(id)}>
      <i className="codicon codicon-comment" aria-hidden="true" /> {titleOf(id)}
    </button>
  );
  const noApprove = <p className="t3-muted hint">{t("phone.noApprove")}</p>;
  const nothing = waiting.length === 0 && questions.length === 0 && proposals.length === 0 && consents.length === 0 && revit.length === 0 && batches.length === 0;
  const done = async () => {};
  return (
    <main className="remote-page">
      <h1 className="t3-title">{t("memory.waiting")}</h1>
      {error && <p className="hint err" role="alert">{error}</p>}
      {nothing && <p className="t3-muted">{t("phone.nothing")}</p>}
      {consents.map((e) => (
        <div key={e.payload.consentId} className="remote-approval">
          {chat(e.conversationId)}
          {canApprove ? <ConsentCard c={e.payload} onDecide={(d) => onConsent?.(e.payload.consentId, d)} /> : (
            <>
              <ConsentCard c={e.payload} readOnly onDecide={() => {}} />
              {noApprove}
            </>
          )}
        </div>
      ))}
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
            <PermissionCard tool={e.payload} inProject={false} where={e.runId?.startsWith("cli_") ? t("approvals.cliAgent") : t("common.theAssistant")} onDecide={(d, reason) => onDecide(e.payload.requestId, d, reason)} />
          ) : noApprove}
        </div>
      ))}
      {proposals.length > 0 && (
        <>
          <h2 className="t3-label section">{t("phone.memProposals")}</h2>
          {proposals.map((e) => (
            <div key={e.payload.memory.id} className="remote-approval">
              {chat(e.conversationId)}
              {canApprove ? (
                <ProposalCard p={{ memory: e.payload.memory, agentLabel: e.payload.agentLabel, ...(e.payload.via ? { via: e.payload.via.label } : {}), status: "proposed" }}
                  onAccept={(acceptFlagged) => (onAccept ? onAccept(e.payload.memory.id, acceptFlagged) : done())}
                  onEdit={(body, kind, inProject, acceptFlagged) => (onEdit ? onEdit(e, body, kind, inProject, acceptFlagged) : done())}
                  onReject={() => (onReject ?? done)(e.payload.memory.id)} />
              ) : (
                <section className="t3-card remember proposal" aria-label={t("hub.proposal")}>
                  <span className="t3-label">{t("hub.proposedBy", { agent: e.payload.agentLabel })}</span>
                  <p className="mem-body">{e.payload.memory.body}</p>
                  {noApprove}
                </section>
              )}
            </div>
          ))}
          <p className="t3-faint hint">{t("phone.phoneProposals")}</p>
        </>
      )}
      {canApprove && revit.length > 0 && (
        <>
          <h2 className="t3-label section">{t("cs.revitChanges")}</h2>
          {revit.map((cs) => {
            const sum = changeSummary(cs);
            return (
              <div key={cs.id} className="remote-approval">
                {chat(cs.conversationId)}
                <div className="change-bar" role="status" aria-label={t("changeBars.revitIn", { name: cs.document ? revitDocumentName(cs.document) : "Revit" })}>
                  <i className="codicon codicon-symbol-structure" aria-hidden="true" />
                  <span><b>{t("phone.revitChanges", { count: sum.pending })}</b> <span className="t3-data t3-faint">{cs.document ? revitDocumentName(cs.document) : ""} · {t("run.elements", { count: sum.elements })}</span></span>
                  <span className="grow" />
                  <button className="t3-btn t3-btn--sm" onClick={() => onReview?.("revit", cs.id)}>{t("common.review")}</button>
                </div>
              </div>
            );
          })}
        </>
      )}
      {canApprove && batches.length > 0 && (
        <>
          <h2 className="t3-label section">{t("phone.batchWrites")}</h2>
          {batches.map((b) => {
            const files = b.files.filter((f) => f.status === "done" && f.rows?.length).length;
            const rows = b.files.reduce((n, f) => n + (f.rows?.filter((r) => r.status === "pending").length ?? 0), 0);
            return (
              <div key={b.id} className="remote-approval">
                <div className="change-bar" role="status" aria-label={t("phone.batchWritesOf", { title: b.title })}>
                  <i className="codicon codicon-files" aria-hidden="true" />
                  <span><b>{b.title}</b> <span className="t3-data t3-faint">{t("phone.changesIn", { changes: t("run.changes", { count: rows }), files: t("run.files", { count: files }) })}</span></span>
                  <span className="grow" />
                  <button className="t3-btn t3-btn--sm" onClick={() => onReview?.("batch", b.id)}>{t("common.review")}</button>
                </div>
              </div>
            );
          })}
        </>
      )}
    </main>
  );
}
