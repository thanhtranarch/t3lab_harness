import type { AssistantCard, AssistantTaskCard, AssistantZone } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { isTask } from "../core/today";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/** Chips shown before "+N". */
const SHOWN = 3;

/** The tasks made from this chat (TK17), newest first. */
export const tasksOfChat = (cards: readonly AssistantCard[], conversationId: string | undefined): AssistantTaskCard[] =>
  conversationId ? cards.filter(isTask).filter((c) => c.links.conversationId === conversationId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];

/** The project's cards and zones for the chat, read again when they change. Nothing is read while `on` is false. */
export function useProjectCards(on: boolean, projectId: string | undefined): { cards: AssistantCard[]; zones: AssistantZone[] } {
  const core = useCore();
  const [data, setData] = useState<{ projectId: string; cards: AssistantCard[]; zones: AssistantZone[] }>();
  useEffect(() => {
    if (!on || !projectId) return;
    let live = true;
    const load = () => void core.call("assistant.cards", { projectId, closed: true }).then((r) => { if (live) setData({ projectId, cards: r.cards, zones: r.zones ?? [] }); }, () => {});
    load();
    const off = core.onAssistant((c) => { if (c.projectId === projectId) load(); });
    return () => {
      live = false;
      off();
    };
  }, [core, on, projectId]);
  return on && data && data.projectId === projectId ? data : { cards: [], zones: [] };
}

/** The chat's tasks as chips above the composer; a chip opens its card in Today. */
export function ChatTaskChips({ tasks, onOpen }: { tasks: readonly AssistantTaskCard[]; onOpen: (cardId?: string) => void }) {
  const t = useT();
  if (!tasks.length) return null;
  const more = tasks.length - SHOWN;
  return (
    <div className="chat-tasks" role="group" aria-label={t("chat.chatTasks")}>
      {tasks.slice(0, SHOWN).map((c) => (
        <button key={c.id} type="button" className="t3-chip t3-chip--plain" title={`${t("chat.openTask")}: ${c.title}`} onClick={() => onOpen(c.id)}>
          <i className={`codicon codicon-${c.state === "done" ? "pass" : "checklist"}`} aria-hidden="true" />
          <span className="chat-task-name">{c.title}</span>
        </button>
      ))}
      {more > 0 && <button type="button" className="t3-chip t3-chip--plain" title={t("chat.chatTasks")} onClick={() => onOpen()}>+{more}</button>}
    </div>
  );
}
