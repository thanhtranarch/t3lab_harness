import type { Conversation, ConversationSearchHit } from "@t3lab/protocol";
import { useRef, useState, type FormEvent } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

export function ChatHistory({ projectId, conversations, current, onOpen }: {
  projectId: string;
  conversations: Conversation[];
  current?: string;
  onOpen: (conversationId: string, messageId?: string) => void;
}) {
  const core = useCore();
  const t = useT();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ConversationSearchHit[]>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const changeQuery = (value: string) => {
    request.current++;
    setQuery(value);
    setHits(undefined);
    setFailed(false);
    setPending(false);
  };
  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!projectId || !query.trim() || pending) return;
    const revision = ++request.current;
    setFailed(false);
    setPending(true);
    try {
      const matches = await core.call("conversation.search", { projectId, query });
      if (revision === request.current) setHits(matches);
    } catch {
      if (revision === request.current) setFailed(true);
    } finally {
      if (revision === request.current) setPending(false);
    }
  };

  return <div className="side-body">
    {projectId && <form className="chat-history-search" role="search" onSubmit={(e) => void search(e)}>
      <input type="search" className="t3-input" aria-label={t("chat.searchHistory")} placeholder={t("chat.searchHistory")} value={query} maxLength={200} onChange={(e) => changeQuery(e.target.value)} />
      <button type="submit" className="t3-icon-btn" title={t("chat.searchHistory")} aria-label={t("chat.searchHistory")} disabled={!query.trim() || pending}><i className="codicon codicon-search" aria-hidden="true" /></button>
    </form>}
    {pending && <p className="t3-muted side-empty" role="status">{t("common.loading")}</p>}
    {failed && <p className="hint err side-empty" role="alert">{t("chat.historyError")}</p>}
    {hits ? <>
      {hits.length === 0 && <p className="t3-muted side-empty" role="status">{t("chat.historyEmpty")}</p>}
      {hits.map((hit) => <button key={`${hit.conversationId}:${hit.messageId}`} className="item" onClick={() => onOpen(hit.conversationId, hit.messageId)}>
        <span className="item-title">{hit.title}</span>
        <span className="item-sub t3-muted">{hit.snippet}</span>
      </button>)}
    </> : <>
      {conversations.length === 0 && <p className="t3-muted side-empty">{t("chat.noChats")}</p>}
      {conversations.map((c) => <button key={c.id} className="item" aria-current={c.id === current} onClick={() => onOpen(c.id)}><span className="item-title">{c.title}</span></button>)}
    </>}
  </div>;
}
