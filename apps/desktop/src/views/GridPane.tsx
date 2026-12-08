/**
 * One pane of the Grid view (roadmap/n-agent-teams-plan.md NP.2.9): the phone's chat pane
 * (`RemoteChat`, with read + approve + send) under a header with the chat's state, title and
 * actions. The pane has its own `OpenChatContext` (a chat opened from inside it replaces its
 * own), shows the approvals other chats hold for it (`via.conversationId`), and is outlined when
 * it has the keys.
 */
import type { Conversation, DeviceScope, PermissionDecision } from "@t3lab/protocol";
import { useEffect, useMemo, useState } from "react";
import { OpenChatContext } from "../core/useCore";
import { useInbox } from "../core/inboxState";
import type { InboxItem } from "../core/inbox";
import { emptyThread, pendingPermission, type ThreadState } from "../core/thread";
import { RemoteChat } from "../remote/RemoteChat";
import { useT } from "../i18n";
import { PermissionCard } from "./PermissionCard";

/** What a pane may do: read, answer approvals, send. */
export const PANE_SCOPES: DeviceScope[] = ["read", "approve", "send"];

export type PaneState = "idle" | "working" | "waiting" | "failed";

/** The pane's state from the chat's own events: an open approval, a run in progress, a failed last run. */
export function paneState(thread: ThreadState, viaWaiting: number): PaneState {
  if (viaWaiting > 0 || pendingPermission(thread)) return "waiting";
  if (thread.activeRun) return "working";
  return thread.lastError ? "failed" : "idle";
}

const STATE_CLASS: Record<PaneState, string> = { idle: "t3-status--ring", working: "t3-status--run", waiting: "t3-status--warn", failed: "t3-status--err" };

type ApprovalItem = Extract<InboxItem, { kind: "approval" }>;

/**
 * The approvals other chats hold for this chat: items of the app's waiting list whose
 * `via.conversationId` is this chat. A request in this chat's own thread is the chat's own card
 * (RemoteChat shows it), so it is left out here.
 */
export function approvalsVia(items: readonly InboxItem[], chatId: string): ApprovalItem[] {
  return items.filter((i): i is ApprovalItem => i.kind === "approval" && i.event.payload.via?.conversationId === chatId && i.conversationId !== chatId);
}

/** The cards of those approvals; the first answer wins and the card leaves every pane that shows it. */
export function ApprovalStrip({ items, onDecide }: { items: readonly ApprovalItem[]; onDecide: (requestId: string, decision: PermissionDecision) => void }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <div className="gp-approvals" role="region" aria-label={t("grid.approvalsFor")}>
      {items.map((i) => (
        <PermissionCard key={i.event.payload.requestId} tool={i.event.payload} inProject={false} onDecide={(d) => onDecide(i.event.payload.requestId, d)} />
      ))}
    </div>
  );
}

/** A key typed into a field of a pane that does not have the keys is held back (typing goes only to the focused pane). */
export function typingHeld(focused: boolean, target: Pick<Element, "matches"> | null): boolean {
  return !focused && !!target?.matches?.("input, textarea, select, [contenteditable='true']");
}

export interface GridPaneProps {
  index: number;
  chatId: string;
  /** The chat's record; undefined until the list has answered. */
  conversation: Conversation | undefined;
  /** The list has answered and the chat is not in it: it was deleted. */
  gone: boolean;
  focused: boolean;
  /** Not on screen (a narrow window shows one pane); the pane stays mounted with its draft. */
  hidden?: boolean;
  onFocus: () => void;
  onChange: () => void;
  onClose: () => void;
  /** A chat opened from inside the pane (an orchestration card) takes this pane. */
  onReplace: (id: string) => void;
  onOpenInChat: () => void;
}

const STATE_KEY = { idle: "grid.stateIdle", working: "grid.stateWorking", waiting: "grid.stateWaiting", failed: "grid.stateFailed" } as const;

export function GridPane({ index, chatId, conversation, gone, focused, hidden, onFocus, onChange, onClose, onReplace, onOpenInChat }: GridPaneProps) {
  const t = useT();
  const inbox = useInbox();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  // A new chat in the pane starts from an empty thread (RemoteChat is keyed by the chat and starts empty too).
  useEffect(() => setThread(emptyThread), [chatId]);
  const via = useMemo(() => approvalsVia(inbox.items, chatId), [inbox.items, chatId]);
  const state = paneState(thread, via.length);
  const title = conversation?.title || t("grid.untitled");
  const openChat = useMemo<[string | undefined, (id: string | undefined) => void]>(() => [chatId, (id) => id && onReplace(id)], [chatId, onReplace]);
  return (
    <OpenChatContext.Provider value={openChat}>
      <section
        className="gp"
        data-pane={index}
        data-focused={focused ? "" : undefined}
        data-state={gone ? "gone" : state}
        hidden={hidden}
        aria-label={t("grid.paneLabel", { n: index + 1, title })}
        onFocusCapture={onFocus}
        onMouseDownCapture={onFocus}
        // Typing goes only to the focused pane: the focus event above has already made this pane the
        // focused one, so a key that still arrives here from an unfocused pane is held back.
        onKeyDownCapture={(e) => {
          if (typingHeld(focused, e.target as HTMLElement)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <header className="gp-head">
          <span className="gp-num t3-data" aria-hidden="true">{index + 1}</span>
          <h2 className="gp-title" title={title}>{title}</h2>
          {!gone && <span className={`t3-status ${STATE_CLASS[state]}`}>{t(STATE_KEY[state])}</span>}
          <span className="grow" />
          {!gone && (
            <button type="button" className="t3-icon-btn" title={t("grid.openInChat")} onClick={onOpenInChat}>
              <i className="codicon codicon-link-external" aria-hidden="true" />
              <span className="sr-only">{t("grid.openInChat")}</span>
            </button>
          )}
          <button type="button" className="t3-icon-btn" title={t("grid.change")} onClick={onChange}>
            <i className="codicon codicon-arrow-swap" aria-hidden="true" />
            <span className="sr-only">{t("grid.change")}</span>
          </button>
          <button type="button" className="t3-icon-btn" title={t("common.close")} onClick={onClose}>
            <i className="codicon codicon-close" aria-hidden="true" />
            <span className="sr-only">{t("common.close")}</span>
          </button>
        </header>
        {gone ? (
          <div className="gp-gone">
            <p><b>{t("grid.gone")}</b></p>
            <p className="t3-muted">{t("grid.goneNote")}</p>
            <button type="button" className="t3-btn t3-btn--sm" onClick={onClose}>{t("common.close")}</button>
          </div>
        ) : (
          <div className="gp-body">
            <ApprovalStrip items={via} onDecide={inbox.approve} />
            <RemoteChat key={chatId} conversationId={chatId} scopes={PANE_SCOPES} onThread={setThread} />
          </div>
        )}
      </section>
    </OpenChatContext.Provider>
  );
}

/** A pane with no chat: pick one. */
export function EmptyPane({ index, focused, hidden, onFocus, onPick }: { index: number; focused: boolean; hidden?: boolean; onFocus: () => void; onPick: () => void }) {
  const t = useT();
  return (
    <section className="gp gp--empty" data-pane={index} data-focused={focused ? "" : undefined} data-state="empty" hidden={hidden} aria-label={t("grid.paneEmptyLabel", { n: index + 1 })} onFocusCapture={onFocus} onMouseDownCapture={onFocus}>
      <header className="gp-head">
        <span className="gp-num t3-data" aria-hidden="true">{index + 1}</span>
        <h2 className="gp-title t3-muted">{t("grid.emptyPane")}</h2>
      </header>
      <div className="gp-gone">
        <p className="t3-muted">{t("grid.emptyLead")}</p>
        <button type="button" className="t3-btn t3-btn--sm" onClick={onPick}>{t("grid.pickChat")}</button>
      </div>
    </section>
  );
}
