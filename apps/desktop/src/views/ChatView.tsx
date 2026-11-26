import type { Conversation, ModelInfo, ProviderAccount, ReasoningLevel } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { emptyThread, reduceThread, type ThreadState } from "../core/thread";
import { useCore } from "../core/useCore";

const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

export function ChatView() {
  const core = useCore();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [current, setCurrent] = useState<string>();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState<string>("");
  const [modelError, setModelError] = useState<string>();
  const [reasoning, setReasoning] = useState<ReasoningLevel | "">("");
  const [text, setText] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const refreshConvs = useCallback(() => core.call("conversation.list", {}).then(setConvs).catch(() => {}), [core]);

  useEffect(() => {
    void refreshConvs();
    core.call("providers.list", {}).then((a) => {
      setAccounts(a);
      // Prefer a provider with a key; otherwise the offline mock, which always works.
      setAccountId((cur) => cur || (a.find((x) => x.credential === "env" || x.credential === "keychain") ?? a.find((x) => x.kind === "mock") ?? a[0])?.id || "");
    }).catch(() => {});
  }, [core, refreshConvs]);

  // Models always come from the provider at run time.
  useEffect(() => {
    if (!accountId) return;
    setModels([]);
    setModel("");
    setModelError(undefined);
    core.call("provider.models", { accountId }).then((m) => {
      setModels(m);
      setModel(m[0]?.id ?? "");
    }).catch((e: Error) => setModelError(e.message));
  }, [core, accountId]);

  // Follow the selected conversation's events.
  useEffect(() => {
    if (!current) return;
    setThread(emptyThread);
    const off = core.onEvent((e) => {
      if (e.conversationId !== current) return;
      setThread((s) => reduceThread(s, e));
      if (e.type === "run.finished" || e.type === "run.failed") void refreshConvs();
    });
    void core.subscribe(current);
    return () => {
      off();
      void core.unsubscribe(current).catch(() => {});
    };
  }, [core, current, refreshConvs]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages]);

  const newChat = async () => {
    const c = await core.call("conversation.create", {});
    setConvs((x) => [c, ...x]);
    setCurrent(c.id);
  };

  const send = async () => {
    const body = text.trim();
    if (!body || !model || thread.activeRun) return;
    let conv = current;
    if (!conv) {
      const c = await core.call("conversation.create", {});
      setConvs((x) => [c, ...x]);
      setCurrent(c.id);
      conv = c.id;
      await core.subscribe(c.id);
    }
    setText("");
    await core.call("chat.send", { conversationId: conv, accountId, model, text: body, ...(reasoning ? { reasoning } : {}) });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const selectedModel = models.find((m) => m.id === model);

  return (
    <>
      <aside className="side t3-tile" aria-label="Conversations">
        <div className="side-head">
          <span className="t3-label">Chats</span>
          <button className="t3-icon-btn" title="New chat" onClick={() => void newChat()}>
            <i className="codicon codicon-add" aria-hidden="true" />
          </button>
        </div>
        <div className="side-body">
          {convs.length === 0 && <p className="t3-muted side-empty">No chats yet. Type a message to start one.</p>}
          {convs.map((c) => (
            <button key={c.id} className="item" aria-current={c.id === current} onClick={() => setCurrent(c.id)}>
              <span className="item-title">{c.title}</span>
            </button>
          ))}
        </div>
      </aside>

      <main className="chat t3-tile" aria-label="Chat">
        <div className="msgs" ref={scroller}>
          {thread.messages.length === 0 && (
            <div className="empty-view">
              <div>
                <h1 className="t3-display">Ask about your project</h1>
                <p className="t3-muted">Pick a provider and model below. The offline mock works without any key.</p>
              </div>
            </div>
          )}
          {thread.messages.map((m) => (
            <div key={m.id} className={`turn turn--${m.role}`}>
              {m.role === "assistant" && (
                <div className="who">
                  <b>Assistant</b>
                  {m.model && <span className="t3-data t3-faint">{m.model}</span>}
                </div>
              )}
              {m.reasoning && (
                <details className="reasoning">
                  <summary>Reasoning</summary>
                  <p>{m.reasoning}</p>
                </details>
              )}
              <div className={m.role === "user" ? "u-bubble" : "a-text"}>
                {m.text}
                {m.streaming && <span className="caret" aria-hidden="true" />}
              </div>
              {m.role === "assistant" && !m.streaming && m.tokensOut !== undefined && (
                <div className="t3-faint t3-data meta">
                  {fmtTokens(m.tokensIn ?? 0)} in, {fmtTokens(m.tokensOut)} out{m.durationMs !== undefined ? `, ${(m.durationMs / 1000).toFixed(1)} s` : ""}
                </div>
              )}
            </div>
          ))}
          {thread.lastError && (
            <div className="run-error" role="alert">
              <b>The run failed.</b> {thread.lastError.message}
              {thread.lastError.retryable && <span className="t3-muted"> You can send the message again.</span>}
            </div>
          )}
        </div>

        <div className="composer">
          <div className="box">
            <label className="sr-only" htmlFor="prompt">Message</label>
            <textarea id="prompt" rows={2} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} placeholder="Ask about the drawings or the model. Enter sends, Shift+Enter adds a line." />
            <div className="foot">
              <select aria-label="Provider" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.label}</option>
                ))}
              </select>
              <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
                {models.length === 0 && <option value="">{modelError ? "Not reachable" : "Loading models"}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.displayName}</option>
                ))}
              </select>
              {selectedModel?.caps.reasoning && (
                <select aria-label="Effort" value={reasoning} onChange={(e) => setReasoning(e.target.value as ReasoningLevel | "")}>
                  <option value="">Default effort</option>
                  <option value="low">Low effort</option>
                  <option value="medium">Medium effort</option>
                  <option value="high">High effort</option>
                </select>
              )}
              <span className="grow" />
              {thread.lastUsage && <span className="t3-data t3-faint">{fmtTokens(thread.lastUsage.inputTokens)} context</span>}
              {thread.activeRun ? (
                <button className="t3-btn t3-btn--sm" onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId })}>Stop</button>
              ) : (
                <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void send()} disabled={!text.trim() || !model}>Send</button>
              )}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
