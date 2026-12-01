import type { Conversation, ConversationSearchHit } from "@t3lab/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/** Wait after the last key before the message search goes to the Core. */
const MESSAGE_SEARCH_DELAY_MS = 300;

/** Lower case, without accents (Vietnamese marks, đ), so "kiem tra" finds "Kiểm tra". */
export const foldText = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** Chats whose title has every word of the query, in the list's order. */
export function filterChats(conversations: Conversation[], query: string): Conversation[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return conversations;
  return conversations.filter((c) => {
    const title = foldText(c.title);
    return words.every((w) => title.includes(w));
  });
}

/**
 * The chat list of a project with one search box: typing filters the chats by title at once,
 * and a moment later searches the messages of the project too (conversation.search).
 */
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
  const input = useRef<HTMLInputElement>(null);

  // The message search follows the box, a moment after the last key; an older answer is dropped.
  useEffect(() => {
    const q = query.trim();
    const revision = ++request.current;
    setHits(undefined);
    setFailed(false);
    if (!projectId || q.length < 2) {
      setPending(false);
      return;
    }
    setPending(true);
    const timer = setTimeout(() => {
      core.call("conversation.search", { projectId, query: q }).then(
        (matches) => revision === request.current && setHits(matches),
        () => revision === request.current && setFailed(true),
      ).finally(() => revision === request.current && setPending(false));
    }, MESSAGE_SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [core, projectId, query]);

  const clear = () => {
    setQuery("");
    input.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && query) {
      e.preventDefault();
      clear();
    }
  };

  const searching = query.trim().length > 0;
  const shown = filterChats(conversations, query);

  return <div className="side-body">
    {projectId && <div className="chat-search" role="search">
      <i className="codicon codicon-search chat-search-icon" aria-hidden="true" />
      <input ref={input} type="text" className="t3-input chat-search-input" aria-label={t("chat.searchChats")} placeholder={t("chat.searchChats")}
        value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
      {query && <button type="button" className="t3-icon-btn chat-search-clear" title={t("chat.searchClear")} aria-label={t("chat.searchClear")} onClick={clear}>
        <i className="codicon codicon-close" aria-hidden="true" />
      </button>}
    </div>}

    {conversations.length === 0 && !searching && <p className="t3-muted side-empty">{t("chat.noChats")}</p>}
    {searching && shown.length === 0 && <p className="t3-muted side-empty" role="status">{t("chat.noTitleMatch")}</p>}
    {shown.map((c) => <button key={c.id} className="item" aria-current={c.id === current} onClick={() => onOpen(c.id)}><span className="item-title">{c.title}</span></button>)}

    {searching && (pending || failed || hits !== undefined) && <div className="t3-label side-section">{t("chat.inMessages")}</div>}
    {pending && <p className="t3-muted side-empty" role="status">{t("common.loading")}</p>}
    {failed && <p className="hint err side-empty" role="alert">{t("chat.historyError")}</p>}
    {hits?.length === 0 && <p className="t3-muted side-empty" role="status">{t("chat.historyEmpty")}</p>}
    {hits?.map((hit) => <button key={`${hit.conversationId}:${hit.messageId}`} className="item" onClick={() => onOpen(hit.conversationId, hit.messageId)}>
      <span className="item-title">{hit.title}</span>
      <span className="item-sub t3-muted">{hit.snippet}</span>
    </button>)}
  </div>;
}
