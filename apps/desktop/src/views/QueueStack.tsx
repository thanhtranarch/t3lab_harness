import type { AgentDescriptor } from "@t3lab/protocol";
import { useEffect, useState, type DragEvent, type KeyboardEvent } from "react";
import type { ChatQueue, QueuedItem, QueuedPicks } from "../core/chatQueue";
import { useT } from "../i18n";

/** Items shown before "N more waiting". */
export const QUEUE_SHOWN = 3;

/** What an item was written for, when it differs from the composer's picks now ("Your Codex", a model). */
export function pickTag(item: QueuedPicks, now: Pick<QueuedPicks, "agentId" | "accountId" | "model">, agents: Pick<AgentDescriptor, "id" | "name">[]): string | undefined {
  if (item.agentId !== now.agentId) return agents.find((a) => a.id === item.agentId)?.name ?? item.agentId;
  if (item.model && item.model !== now.model) return item.model;
  return undefined;
}

/**
 * Messages written during a run, above the composer: numbered, the first marked Next, each with
 * edit in place, remove, drag (or Alt+Up/Down) to reorder, and Send now on the first. A long
 * list shows the first few and "N more waiting".
 */
export function QueueStack({ queue, editLastTick, running, agents, current, onEdit, onRemove, onMove, onMoveTo, onSendNow, onResume }: {
  queue: ChatQueue;
  /** Alt+Up from the chat: each change opens the last queued message for editing. */
  editLastTick?: number;
  running: boolean;
  agents: Pick<AgentDescriptor, "id" | "name">[];
  current: Pick<QueuedPicks, "agentId" | "accountId" | "model">;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, delta: number) => void;
  onMoveTo: (id: string, index: number) => void;
  onSendNow: () => void;
  onResume: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string }>();
  const [dragged, setDragged] = useState<string>();
  const shown = open ? queue.items : queue.items.slice(0, QUEUE_SHOWN);
  useEffect(() => {
    const last = queue.items.at(-1);
    if (!editLastTick || !last) return;
    if (queue.items.length > QUEUE_SHOWN) setOpen(true);
    setEditing({ id: last.id, text: last.draft.text });
    // Only a new tick opens the edit; later queue changes must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLastTick]);
  const more = queue.items.length - shown.length;

  const onKey = (e: KeyboardEvent<HTMLLIElement>, it: QueuedItem) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    onMove(it.id, e.key === "ArrowUp" ? -1 : 1);
  };
  const onDrop = (e: DragEvent<HTMLLIElement>, index: number) => {
    e.preventDefault();
    if (dragged) onMoveTo(dragged, index);
    setDragged(undefined);
  };
  const save = () => {
    if (editing) onEdit(editing.id, editing.text);
    setEditing(undefined);
  };

  return (
    <section className="queue-stack" aria-label={t("queue.aria")}>
      {queue.paused && (
        <div className="queue-paused" role="status">
          <span className="t3-status t3-status--warn">{t(queue.paused === "folder" ? "queue.pausedFolder" : queue.paused === "stopped" ? "queue.pausedStopped" : queue.paused === "restored" ? "queue.pausedRestored" : "queue.pausedFailed")}</span>
          <span className="grow" />
          <button type="button" className="t3-btn t3-btn--sm" onClick={onResume}>{t("queue.resume")}</button>
        </div>
      )}
      <ol className="queue-list">
        {shown.map((it, i) => {
          const tag = pickTag(it.picks, current, agents);
          const label = it.draft.text.trim() || t("queue.attachmentsOnly", { count: it.draft.images.length + it.draft.attachments.length });
          return (
            <li key={it.id} className={`queue-item${dragged === it.id ? " queue-item--drag" : ""}`} tabIndex={0} draggable={editing?.id !== it.id}
              onDragStart={() => setDragged(it.id)} onDragEnd={() => setDragged(undefined)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, i)}
              onKeyDown={(e) => onKey(e, it)} aria-label={t("queue.itemAria", { n: i + 1 })} title={t("queue.reorderHint")}>
              <span className="t3-data queue-num">{i + 1}</span>
              {i === 0 && <span className="t3-tag queue-next">{t("queue.next")}</span>}
              {editing?.id === it.id ? (
                <input className="t3-input queue-edit" autoFocus value={editing.text} aria-label={t("common.edit")}
                  onChange={(e) => setEditing({ id: it.id, text: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(undefined); }} onBlur={save} />
              ) : (
                <span className="queue-text" title={it.draft.text}>{label}</span>
              )}
              {tag && <span className="t3-tag queue-tag" title={t("queue.tagTitle")}>{tag}</span>}
              <span className="grow" />
              {i === 0 && <button type="button" className="t3-btn t3-btn--sm" onClick={onSendNow}>{running ? t("queue.stopSend") : t("queue.sendNow")}</button>}
              <button type="button" className="t3-icon-btn" title={t("common.edit")} aria-label={t("common.edit")} onClick={() => setEditing({ id: it.id, text: it.draft.text })}><i className="codicon codicon-edit" aria-hidden="true" /></button>
              <button type="button" className="t3-icon-btn" title={t("common.remove")} aria-label={t("common.remove")} onClick={() => onRemove(it.id)}><i className="codicon codicon-close" aria-hidden="true" /></button>
            </li>
          );
        })}
      </ol>
      {(more > 0 || open) && queue.items.length > QUEUE_SHOWN && (
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost queue-more" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
          {open ? t("queue.showLess") : t("queue.more", { count: more })}
        </button>
      )}
    </section>
  );
}
