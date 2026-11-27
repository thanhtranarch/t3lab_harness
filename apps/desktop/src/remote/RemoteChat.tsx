import type { ChangeSetTarget, DeviceScope, PermissionDecision } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { changeSummary, emptyThread, openChangeSets, pendingPermission, reduceThread, type ThreadState, type ThreadTool } from "../core/thread";
import { useCore } from "../core/useCore";
import { ChangeSetPanel } from "../views/ChangeSetPanel";
import { PermissionCard } from "../views/ChatView";

const TOOL_STATE: Record<ThreadTool["status"], [string, string]> = {
  queued: ["t3-status--ring", "Waiting"],
  asking: ["t3-status--warn", "Needs approval"],
  running: ["t3-status--run", "Running"],
  done: ["t3-status--ok", "Done"],
  error: ["t3-status--err", "Failed"],
  denied: ["t3-status--err", "Not allowed"],
  stopped: ["t3-status--ring", "Stopped"],
};

/**
 * One chat on a phone: messages, tool rows, the approval card, the change bar with its review,
 * and a plain composer. The phone continues with the chat's last agent and model; the PC picks them.
 */
export function RemoteChat({ conversationId, scopes }: { conversationId: string; scopes: DeviceScope[] }) {
  const core = useCore();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [reviewing, setReviewing] = useState<ChangeSetTarget | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canSend = scopes.includes("send");
  const canApprove = scopes.includes("approve");

  useEffect(() => {
    setThread(emptyThread);
    setReviewing(null);
    const off = core.onEvent((e) => {
      if (e.conversationId === conversationId) setThread((s) => reduceThread(s, e));
    });
    void core.subscribe(conversationId).catch((e: Error) => setError(e.message));
    return () => {
      off();
      void core.unsubscribe(conversationId).catch(() => {});
    };
  }, [core, conversationId]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages, thread.tools]);

  const send = async () => {
    const body = text.trim();
    if (!body || thread.activeRun) return;
    setText("");
    setError(undefined);
    try {
      await core.call("chat.send", { conversationId, text: body });
    } catch (e) {
      setText(body);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const decide = (requestId: string | undefined, decision: PermissionDecision) => {
    if (requestId) core.call("permission.respond", { requestId, decision }).catch((e: Error) => setError(e.message));
  };

  const asking = pendingPermission(thread);
  const changes = openChangeSets(thread);
  const reviewed = reviewing ? thread.changeSets?.[reviewing] : undefined;

  if (reviewed) {
    return (
      <div className="remote-review">
        {reviewed.target === "revit" ? (
          <section className="review" aria-label="Change set review">
            <div className="review-head">
              <span className="t3-label">Revit changes</span>
              <span className="grow" />
              <button className="t3-icon-btn" title="Close review" onClick={() => setReviewing(null)}>
                <i className="codicon codicon-close" aria-hidden="true" />
              </button>
            </div>
            <p className="t3-muted review-note">
              {changeSummary(reviewed).pending} changes to the model wait in {reviewed.document?.title ?? "Revit"}. Changes to the model are applied at the PC, where you can see
              them in Revit first.
            </p>
          </section>
        ) : canApprove ? (
          <ChangeSetPanel key={reviewed.id} changeSet={reviewed} onClose={() => setReviewing(null)} />
        ) : (
          <p className="t3-muted remote-page">This device may not review changes.</p>
        )}
      </div>
    );
  }

  return (
    <div className="remote-chat">
      <div className="remote-msgs" ref={scroller}>
        {thread.messages.length === 0 && <p className="t3-muted remote-empty">{canSend ? "Write the first message below." : "No messages yet."}</p>}
        {thread.messages.map((m) =>
          m.compaction ? (
            <p key={m.id} className="t3-faint hint remote-note">Earlier messages were summarised.</p>
          ) : (
            <div key={m.id} className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`}>
              {m.role === "assistant" && (
                <div className="who">
                  <b>{m.who ?? "Assistant"}</b>
                  {m.model && <span className="t3-data t3-faint">{m.model}</span>}
                </div>
              )}
              <div className={m.role === "user" ? "u-bubble" : "a-text"}>
                {m.text}
                {m.images?.length ? <span className="t3-faint"> [{m.images.length} image{m.images.length === 1 ? "" : "s"}]</span> : null}
                {m.streaming && <span className="caret" aria-hidden="true" />}
              </div>
              {m.toolCallIds?.map((id) => {
                const t = thread.tools[id];
                if (!t) return null;
                const [cls, label] = t.staged && t.status === "done" ? ["t3-status--warn", "Staged for review"] : TOOL_STATE[t.status];
                return (
                  <details key={id} className="tool-row">
                    <summary>
                      <span className={`t3-status ${cls}`} aria-hidden="true" />
                      <span className="t3-data tool-name">{t.server ? `${t.server} · ${t.name}` : t.name}</span>
                      <span className="grow" />
                      <span className="t3-faint tool-state">{label}</span>
                    </summary>
                    <div className="tool-body">
                      <pre className="t3-data">{JSON.stringify(t.args ?? {}, null, 2)}</pre>
                      {t.result !== undefined && <pre className="t3-data">{t.result}</pre>}
                    </div>
                  </details>
                );
              })}
            </div>
          ),
        )}
        {asking && (
          <div className="turn">
            {canApprove ? (
              <PermissionCard key={asking.callId} tool={asking} onDecide={(d) => decide(asking.requestId, d)} />
            ) : (
              <p className="t3-muted hint">Waiting for approval at the PC.</p>
            )}
          </div>
        )}
        {thread.lastError && (
          <div className="run-error" role="alert">
            <b>The run stopped.</b> {thread.lastError.message}
          </div>
        )}
      </div>

      <div className="remote-composer">
        {changes.map((cs) => {
          const sum = changeSummary(cs);
          return (
            <div key={cs.id} className="change-bar" role="status">
              <i className={`codicon ${cs.target === "revit" ? "codicon-symbol-structure" : "codicon-diff"}`} aria-hidden="true" />
              <span>
                <b>{cs.target === "revit" ? `${sum.pending} Revit ${sum.pending === 1 ? "change" : "changes"}` : `${sum.files} ${sum.files === 1 ? "file" : "files"} changed`}</b>{" "}
                {cs.target === "files" && <span className="t3-data t3-faint">+{sum.added} −{sum.removed}</span>}
              </span>
              <span className="grow" />
              <button className="t3-btn t3-btn--sm" onClick={() => setReviewing(cs.target)}>Review</button>
            </div>
          );
        })}
        {error && <p className="hint err" role="alert">{error}</p>}
        {canSend ? (
          <form className="box remote-box" onSubmit={(e) => (e.preventDefault(), void send())}>
            <label className="sr-only" htmlFor="remote-prompt">Message</label>
            <textarea id="remote-prompt" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" />
            <div className="foot">
              <span className="t3-faint hint">{thread.lastRun?.model ? `Goes to ${thread.lastRun.model}` : "Uses the PC's default model"}</span>
              <span className="grow" />
              {thread.activeRun ? (
                <button type="button" className="t3-btn t3-btn--sm" onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId }).catch(() => {})}>Stop</button>
              ) : (
                <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!text.trim()}>Send</button>
              )}
            </div>
          </form>
        ) : (
          <p className="t3-faint hint">This device can read only.</p>
        )}
      </div>
    </div>
  );
}
