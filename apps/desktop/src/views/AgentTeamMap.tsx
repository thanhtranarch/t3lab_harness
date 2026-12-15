/**
 * Builder → Team: the map of one team (roadmap/n-agent-teams-plan.md NP.1.4, NP.2.1). The lead card
 * sits on top, the member cards below it, joined by lines. A card moves by drag, or by keys when it
 * has the focus: Alt + ← / → among the members, L to make it the lead. The moves are
 * `core/agentTeamMap.ts`; this component only turns events into actions.
 */
import type { AgentDescriptor, AgentTeamMemberInfo, TeamMemberStatus } from "@t3lab/protocol";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { dropAction, leadOf, otherMembers, teamKeyAction, type TeamAction, type TeamDraft } from "../core/agentTeamMap";
import { useT, type T } from "../i18n";
import { subagentAvatar } from "./subagentAvatar";
import { memberStateKey } from "./TeamChatParts";
import { DOT } from "./Dots";

/** What a card shows about its agent. */
export interface TeamCardInfo {
  name: string;
  vendor?: string;
  /** The status line under the role. */
  status: string;
  tone: "ok" | "warn";
}

const PROBLEM_TEXT = {
  missing: "ateam.problemMissing",
  unavailable: "ateam.problemUnavailable",
  policy: "ateam.problemPolicy",
  not_delegatable: "ateam.problemNotDelegatable",
  google_login: "ateam.problemGoogleLogin",
} as const;

/**
 * The card of one member from the live agent list (fresher than the saved team), else from what the
 * Core said about the saved team, else "Missing agent".
 */
export function cardInfo(t: T, agentId: string, agent: AgentDescriptor | undefined, saved: AgentTeamMemberInfo | undefined): TeamCardInfo {
  const vendor = (agent?.vendor ?? saved?.vendor) || undefined;
  const base = { name: agent?.name ?? saved?.name ?? agentId, ...(vendor ? { vendor } : {}) };
  if (!agent) return { ...base, status: t(PROBLEM_TEXT[saved?.problem && saved.problem !== "unavailable" ? saved.problem : "missing"]), tone: "warn" };
  if (agent.googleLogin) return { ...base, status: t(PROBLEM_TEXT.google_login), tone: "warn" };
  if (agent.status !== "ready") return { ...base, status: agent.detail ? `${t("ateam.agentNotReady")}${DOT}${agent.detail}` : t("ateam.agentNotReady"), tone: "warn" };
  return { ...base, status: t("ateam.agentReady"), tone: "ok" };
}

export interface AgentTeamMapProps {
  draft: TeamDraft;
  /** By agent id. */
  cards: Record<string, TeamCardInfo>;
  /** The member whose form is open. */
  selected?: string;
  /** Core errors that name a member, by agent id. */
  errors?: Record<string, string>;
  /** No moves and no buttons (the IT policy turned teams off). */
  readOnly?: boolean;
  /** The live status of the members in the chosen team chat, by agent id (N02e). None: no live line. */
  live?: Record<string, TeamMemberStatus>;
  /** A click on a card's live line opens that member's chat. */
  onOpenChat?: (conversationId: string) => void;
  onSelect: (agentId: string) => void;
  onAction: (a: TeamAction) => void;
}

/** The live line of a card: the state word and the tool in use (or the last one); a button when the member has a chat. */
function LiveLine({ m, onOpen }: { m: TeamMemberStatus; onOpen: ((conversationId: string) => void) | undefined }) {
  const t = useT();
  const meta = m.tool ? t("tchat.chipNow", { tool: m.tool.name }) : m.state === "idle" && m.lastTool ? t("tchat.chipLast", { tool: m.lastTool.name }) : "";
  const body = (
    <>
      <span className="ateam-live-state">{t(memberStateKey(m.state))}</span>
      {meta && <span className="t3-data t3-faint ateam-live-tool">{meta}</span>}
    </>
  );
  const detail = m.detail ? ` ${m.detail}` : "";
  if (!m.conversationId || !onOpen) return <span className="ateam-live" data-state={m.state} {...(detail ? { title: detail.trim() } : {})}>{body}</span>;
  return (
    <button type="button" className="ateam-live ateam-live-btn" data-state={m.state} title={t("ateam.liveOpen", { name: m.name }) + detail}
      onClick={(e) => { e.stopPropagation(); onOpen(m.conversationId!); }} onKeyDown={(e) => e.stopPropagation()}>{body}</button>
  );
}

function Card({ agentId, draft, info, live, onOpenChat, selected, error, readOnly, dragging, over, onSelect, onAction, onKey, onDragStart, onDragOver, onDrop, onDragEnd }: {
  agentId: string;
  draft: TeamDraft;
  info: TeamCardInfo | undefined;
  live: TeamMemberStatus | undefined;
  onOpenChat: ((conversationId: string) => void) | undefined;
  selected: boolean;
  error: string | undefined;
  readOnly: boolean;
  dragging: boolean;
  over: boolean;
  onSelect: () => void;
  onAction: (a: TeamAction) => void;
  onKey: (e: KeyboardEvent<HTMLElement>) => void;
  onDragStart: (e: DragEvent<HTMLElement>) => void;
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}) {
  const t = useT();
  const member = draft.members.find((m) => m.agentId === agentId)!;
  const isLead = agentId === draft.leadAgentId;
  const others = otherMembers(draft);
  const at = others.findIndex((m) => m.agentId === agentId);
  const name = info?.name ?? agentId;
  const av = subagentAvatar({ label: name, ...(info?.vendor ? { vendor: info.vendor } : {}) });
  return (
    <div
      className="ateam-card t3-card"
      data-agent={agentId}
      data-lead={isLead || undefined}
      data-selected={selected || undefined}
      data-dragging={dragging || undefined}
      data-over={over || undefined}
      tabIndex={0}
      draggable={!readOnly}
      aria-label={`${name}, ${member.role.trim() || t("ateam.noRole")}`}
      aria-current={selected}
      aria-keyshortcuts={readOnly ? undefined : "Alt+ArrowLeft Alt+ArrowRight L"}
      onClick={onSelect}
      onKeyDown={onKey}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className="ateam-card-head">
        <span className="ateam-avatar" style={{ ["--c" as string]: av.colour }} aria-hidden="true">{av.letter}</span>
        <span className="ateam-card-text">
          <b className="ateam-card-name">{name}</b>
          <span className={member.role.trim() ? "ateam-card-role" : "ateam-card-role t3-faint"}>{member.role.trim() || t("ateam.noRole")}</span>
        </span>
        {isLead && <span className="t3-tag ateam-lead-tag">{t("ateam.leadTag")}</span>}
      </div>
      <span className={`t3-status ${info?.tone === "ok" ? "t3-status--ok" : "t3-status--warn"} ateam-card-status`}>{info?.status ?? ""}</span>
      {live && <LiveLine m={live} onOpen={onOpenChat} />}
      {error && <p className="hint err ateam-card-error" role="alert">{error}</p>}
      {!readOnly && (
        <div className="ateam-card-actions" onClick={(e) => e.stopPropagation()}>
          {!isLead && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onAction({ type: "makeLead", agentId })}>{t("ateam.makeLead")}</button>}
          {!isLead && (
            <>
              <button type="button" className="t3-icon-btn" title={t("ateam.moveLeft")} aria-label={t("ateam.moveLeft")} disabled={at <= 0} onClick={() => onAction({ type: "shift", agentId, by: -1 })}><i className="codicon codicon-arrow-left" aria-hidden="true" /></button>
              <button type="button" className="t3-icon-btn" title={t("ateam.moveRight")} aria-label={t("ateam.moveRight")} disabled={at < 0 || at >= others.length - 1} onClick={() => onAction({ type: "shift", agentId, by: 1 })}><i className="codicon codicon-arrow-right" aria-hidden="true" /></button>
            </>
          )}
          <span className="grow" />
          <button type="button" className="t3-icon-btn" title={t("ateam.removeMember", { name })} aria-label={t("ateam.removeMember", { name })} onClick={() => onAction({ type: "remove", agentId })}><i className="codicon codicon-close" aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}

export function AgentTeamMap({ draft, cards, live, onOpenChat, selected, errors = {}, readOnly = false, onSelect, onAction }: AgentTeamMapProps) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState<string>();
  const [overId, setOverId] = useState<string>();
  // A card that moved is another element after the render (the lead card, or a new place): give it the focus back.
  const refocus = useRef<string>();
  useEffect(() => {
    const id = refocus.current;
    refocus.current = undefined;
    if (id) root.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`)?.focus();
  });

  const lead = leadOf(draft);
  const others = otherMembers(draft);

  const cardProps = (agentId: string) => ({
    agentId,
    draft,
    info: cards[agentId],
    live: live?.[agentId],
    onOpenChat,
    selected: selected === agentId,
    error: errors[agentId],
    readOnly,
    dragging: dragId === agentId,
    over: overId === agentId && dragId !== agentId,
    onSelect: () => onSelect(agentId),
    onAction: (a: TeamAction) => {
      refocus.current = agentId;
      onAction(a);
    },
    onKey: (e: KeyboardEvent<HTMLElement>) => {
      // Keys typed in a button or field of the card are theirs; Enter and Space on the card open its form.
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(agentId);
        return;
      }
      if (readOnly) return;
      const action = teamKeyAction(draft, agentId, e);
      if (!action) return;
      e.preventDefault();
      refocus.current = agentId;
      onAction(action);
    },
    onDragStart: (e: DragEvent<HTMLElement>) => {
      setDragId(agentId);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", agentId);
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragId || !dropAction(draft, dragId, agentId)) return;
      e.preventDefault();
      setOverId(agentId);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      const a = dragId ? dropAction(draft, dragId, agentId) : undefined;
      setDragId(undefined);
      setOverId(undefined);
      if (a && dragId) {
        refocus.current = dragId;
        onAction(a);
      }
    },
    onDragEnd: () => {
      setDragId(undefined);
      setOverId(undefined);
    },
  });

  if (!lead) return <p className="t3-muted ateam-map-empty">{t("ateam.mapEmpty")}</p>;
  return (
    <div ref={root} className="ateam-map" aria-label={t("ateam.mapLabel")}>
      <div className="ateam-tier ateam-tier--lead" role="list" aria-label={t("ateam.leadTier")}>
        <div role="listitem"><Card {...cardProps(lead.agentId)} /></div>
      </div>
      {others.length > 0 && (
        <>
          <span className="ateam-trunk" aria-hidden="true" />
          <div className="ateam-tier ateam-tier--members" role="list" aria-label={t("ateam.membersTier")}>
            {others.map((m) => (
              <div key={m.agentId} role="listitem" className="ateam-slot"><Card {...cardProps(m.agentId)} /></div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
