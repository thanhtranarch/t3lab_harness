import type { Conversation, Project } from "@t3lab/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { View } from "../core/appState";
import { appShortcut, isMac } from "../core/appShortcuts";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { foldText } from "./ChatHistory";

/** Rows of one group at most; an empty box shows fewer chats and projects, and every view. */
const MAX_HITS = 8;
const MAX_RECENT = 5;

export type QuickTarget = { kind: "chat"; id: string } | { kind: "project"; id: string } | { kind: "view"; id: View };
export type QuickItem = QuickTarget & { label: string };
export interface QuickGroup {
  id: QuickTarget["kind"];
  items: QuickItem[];
}

/** How well a name fits: 0 it starts with the query, 1 every word starts a word, 2 every word is in it. */
function score(label: string, query: string): number | undefined {
  const name = foldText(label);
  const words = query.split(/\s+/);
  if (!words.every((w) => name.includes(w))) return undefined;
  if (name.startsWith(query)) return 0;
  return words.every((w) => name.startsWith(w) || name.includes(` ${w}`)) ? 1 : 2;
}

/**
 * The rows for a query: chats, projects and views, each in the order given (chats: newest first),
 * better matches first; the group with the best match comes first, so Enter takes it. Accents do
 * not count: "kiem tra" finds "Kiểm tra".
 */
export function quickGroups(query: string, lists: { chat: QuickItem[]; project: QuickItem[]; view: QuickItem[] }): QuickGroup[] {
  const q = foldText(query).trim().replace(/\s+/g, " ");
  const groups = (["chat", "project", "view"] as const).map((id) => {
    if (!q) return { id, best: 0, items: id === "view" ? lists[id] : lists[id].slice(0, MAX_RECENT) };
    const hits = lists[id]
      .map((item) => ({ item, rank: score(item.label, q) }))
      .filter((h): h is { item: QuickItem; rank: number } => h.rank !== undefined)
      .sort((a, b) => a.rank - b.rank);
    return { id, best: hits[0]?.rank ?? 3, items: hits.slice(0, MAX_HITS).map((h) => h.item) };
  });
  return groups.filter((g) => g.items.length > 0).sort((a, b) => a.best - b.best).map(({ id, items }) => ({ id, items }));
}

const HEADING = { chat: "quick.chats", project: "quick.projects", view: "quick.views" } as const;

/**
 * Ctrl+K: type a few letters of a project, a chat of the open project or a view, Enter goes there.
 * It only goes there: nothing is sent, approved, changed or deleted from here.
 */
export function QuickSwitch({ projects, projectId, views, onPick, onClose }: {
  projects: Project[];
  projectId: string;
  /** The views the rail shows (and Settings), so a hidden one is not listed. */
  views: { id: View; label: string }[];
  onPick: (target: QuickTarget) => void;
  onClose: () => void;
}) {
  const t = useT();
  const core = useCore();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Read before the dialog takes the focus: it goes back there on close.
  const [before] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
    input.current?.focus();
    // A view that is hidden by now does not take it; the chat then focuses its message box itself.
    return () => before?.focus?.();
  }, [before]);

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    core.call("conversation.list", { projectId }).then(
      (c) => live && setChats(c),
      () => live && setFailed(true),
    );
    return () => { live = false; };
  }, [core, projectId]);

  const groups = quickGroups(query, {
    chat: chats.filter((c) => c.projectId === projectId).map((c) => ({ kind: "chat", id: c.id, label: c.title })),
    project: projects.map((p) => ({ kind: "project", id: p.id, label: p.name })),
    view: views.map((v) => ({ kind: "view", id: v.id, label: v.label })),
  });
  const items = groups.flatMap((g) => g.items);
  const active = Math.min(at, items.length - 1);

  useEffect(() => {
    list.current?.querySelector?.("[aria-selected=true]")?.scrollIntoView?.({ block: "nearest" });
  }, [active, query]);

  const onKey = (e: KeyboardEvent) => {
    // The keys stay here: the chat's shortcuts (stop, new chat) do not act behind the dialog.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const again = appShortcut(e, { mac: isMac(), shell: false })?.kind === "quick";
    if (e.key === "Escape" || again) {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      // The box is the only stop; the rows are picked with the arrows.
      e.preventDefault();
      input.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setAt((active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[active];
      if (item) onPick(item);
    }
  };

  let n = 0;
  return (
    <dialog ref={dialog} className="proj-dialog quick-dialog" aria-label={t("quick.title")} onKeyDown={onKey}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quick-body">
        <input ref={input} type="text" className="t3-input" role="combobox" aria-expanded={items.length > 0} aria-controls="quick-list" aria-autocomplete="list"
          {...(items[active] ? { "aria-activedescendant": `quick-${active}` } : {})}
          aria-label={t("quick.placeholder")} placeholder={t("quick.placeholder")} value={query} maxLength={200}
          onChange={(e) => { setQuery(e.target.value); setAt(0); }} />
        <div ref={list} id="quick-list" className="quick-list" role="listbox" aria-label={t("quick.title")}>
          {groups.map((g) => (
            <div key={g.id} role="group" aria-label={t(HEADING[g.id])}>
              <div className="t3-label quick-head" aria-hidden="true">{t(HEADING[g.id])}</div>
              {g.items.map((item) => {
                const i = n++;
                return (
                  <div key={item.id} id={`quick-${i}`} role="option" aria-selected={i === active} className="item quick-item"
                    onMouseDown={(e) => e.preventDefault()} onMouseMove={() => i !== active && setAt(i)} onClick={() => onPick(item)}>
                    <span className="item-title">{item.label}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {items.length === 0 && <p className="t3-muted quick-note" role="status">{t("quick.none")}</p>}
        {failed && <p className="hint err quick-note" role="alert">{t("quick.chatError")}</p>}
      </div>
    </dialog>
  );
}
