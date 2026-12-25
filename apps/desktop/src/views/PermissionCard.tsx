import { DENY_REASON_MAX, offersRemember, type DeleteConsentSummary, type PermissionDecision, type ToolRisk } from "@t3lab/protocol";
import { useId, useState, type KeyboardEvent } from "react";
import { kvRows, objectNoun, stepSay, type StepSay } from "../core/steps";
import { handoffTarget, type ThreadTool } from "../core/thread";
import { formatNumber, useT, type T } from "../i18n";
import { riskLabel } from "../i18n/labels";
import { Disclose, KeyValues, RawJson, StepSentence } from "./RunSteps";

/** How many titles of an issues.add call the approval card names. */
const SHOWN_TITLES = 3;

/**
 * issues.add files up to 50 issues in one call and asks once for all of them: the card says how
 * many and names the first titles. Undefined for any other tool.
 */
export function issuesAddSummary(tool: { server?: string; name: string; args: unknown }): { count: number; titles: string; more: number } | undefined {
  if (tool.server !== "issues" || tool.name !== "add") return undefined;
  const list = (tool.args as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(list)) return undefined;
  const titles = list.map((i) => (typeof (i as { title?: unknown } | null)?.title === "string" ? (i as { title: string }).title.trim() : "")).filter(Boolean);
  const shown = titles.slice(0, SHOWN_TITLES);
  return { count: list.length, titles: shown.map((t) => `“${t.length > 80 ? `${t.slice(0, 79)}…` : t}”`).join(", "), more: Math.max(0, list.length - shown.length) };
}

/** What a tasks.add call would make (TK17): the title, the due date and the zone, in sight before the answer. Undefined for any other tool. */
export function taskAddSummary(tool: { server?: string; name: string; args: unknown }): { title: string; due?: string; zone?: string } | undefined {
  if (tool.server !== "tasks" || tool.name !== "add") return undefined;
  const a = (tool.args ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const title = str(a.title);
  const due = str(a.due);
  const zone = str(a.zone);
  return title ? { title, ...(due ? { due } : {}), ...(zone ? { zone } : {}) } : undefined;
}

/**
 * The card's keys, only while it or a button in it has focus: A allows once, D denies. Never
 * Enter, so a message typed in the composer can never approve a call. Nothing with a modifier,
 * a held key, or a key typed in a field.
 */
export function approvalKey(e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; repeat?: boolean; target?: unknown }): PermissionDecision | undefined {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return undefined;
  const el = e.target as { tagName?: unknown; isContentEditable?: unknown } | null | undefined;
  const tag = typeof el?.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable === true) return undefined;
  const k = e.key.toLowerCase();
  return k === "a" ? "allow_once" : k === "d" ? "deny" : undefined;
}

/** The scope of a model call, in mono: the instance, its port, how many elements, the level and the view. */
export function scopeParts(t: T, say: StepSay | undefined): string[] {
  if (!say?.app) return [];
  const count = say.count !== undefined
    ? t("steps.countOf", { n: formatNumber(say.count, t.lang), object: say.category ? objectNoun(say.category, say.count, t.lang) : t("steps.elements", { count: say.count }) })
    : "";
  return [say.where ?? say.app, say.port !== undefined ? t("chat.scopePort", { port: say.port }) : "", count, say.level ?? "", say.view ?? ""].filter(Boolean);
}

/** "2 Doors, 1 Windows" (the categories of a delete_needs_consent refusal, most first; at most 6 named). */
export function deleteList(d: DeleteConsentSummary): string {
  const shown = d.byCategory.slice(0, 6).map((c) => `${c.count} ${c.category}`);
  const rest = d.byCategory.slice(6).reduce((a, c) => a + c.count, 0);
  return rest ? `${shown.join(", ")}, +${rest}` : shown.join(", ") || String(d.total);
}

/**
 * An approval in the chat, the dock and the Inbox, readable in two seconds: the tags (needs
 * approval, risk, who asks), what the call does in one sentence ("Edits 6 elements in Revit 2. You
 * can undo it in Revit."), its scope in mono, the buttons, and the args under Details. No coloured
 * border round the card (DESIGN.md): only the tag carries the warning colour. With focus on the
 * card, A allows once and D denies; nothing is focused by itself, so Enter never approves.
 */
export function PermissionCard({ tool, onDecide, where, inProject = true }: { tool: Pick<ThreadTool, "server" | "name" | "args"> & { via?: string | { label: string }; risk?: ToolRisk; reason?: string; remote?: { caller: string; agent: string }; web?: { connection: string }; alwaysAsk?: boolean; deletes?: DeleteConsentSummary }; /** `reason`: what the user typed for the agent when they denied (Deny with reason). */ onDecide: (d: PermissionDecision, reason?: string) => void; where?: string; /** Offer "Always allow in this project" (the desktop, in a chat of a project). */ inProject?: boolean }) {
  const t = useT();
  const titleId = useId();
  const detailsId = useId();
  const [details, setDetails] = useState(false);
  const [reason, setReason] = useState("");
  const why = reason.trim();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const d = approvalKey(e);
    if (!d) return;
    e.preventDefault();
    if (d === "deny" && why) onDecide("deny", why);
    else onDecide(d);
  };
  const handoff = handoffTarget(tool);
  if (handoff) {
    // A handoff (Hub 2): asked every time, so there is no "Allow for this chat".
    return (
      <section className="perm t3-card" role="alertdialog" aria-labelledby={titleId} tabIndex={0} onKeyDown={onKeyDown}>
        <div className="perm-head">
          <span className="t3-label">{t("chat.handoffTitle")}</span>
          <span className="t3-tag">{t("chat.handoffTag")}</span>
        </div>
        <p id={titleId} className="perm-title">{t.rich("chat.handoffText", { who: where ?? t("common.theAssistant"), agent: <b>{handoff.label}</b> })}</p>
        {handoff.note && <p className="t3-muted">{t("chat.note", { note: handoff.note })}</p>}
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" aria-keyshortcuts="A" onClick={() => onDecide("allow_once")}>{t("chat.handOff")}</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" aria-keyshortcuts="D" onClick={() => onDecide("deny")}>{t("chat.keepHere")}</button>
        </div>
      </section>
    );
  }
  const issues = issuesAddSummary(tool);
  const task = taskAddSummary(tool);
  const say = stepSay(tool);
  const scope = scopeParts(t, say);
  const args = kvRows(tool.args);
  const remember = offersRemember(tool.risk ?? "write", tool.alwaysAsk) && !tool.remote && !tool.web;
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby={titleId} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="perm-head">
        <span className="t3-tag tag-write">{t("chat.approvalNeeded")}</span>
        <span className="t3-tag">{tool.risk && tool.risk !== "write" ? riskLabel(tool.risk) : t("chat.changesData")}</span>
        {tool.via && <span className="t3-tag tag-via">{t("chat.via", { name: typeof tool.via === "string" ? tool.via : tool.via.label })}</span>}
        {tool.remote && <span className="t3-tag tag-write">{t("chat.remoteCaller", { caller: tool.remote.caller, agent: tool.remote.agent })}</span>}
        {/* A website asked through the web connector (F.4.3); the connection's name is the user's own. */}
        {tool.web && <span className="t3-tag tag-write">{t("chat.webCaller", { name: tool.web.connection })}</span>}
        <span className="perm-who">{t.rich("chat.wantsToRun", { who: where ?? t("common.theAssistant"), tool: <span className="t3-data">{tool.server ? t("chat.toolOnServer", { name: tool.name, server: tool.server }) : tool.name}</span> })}</span>
        {tool.deletes && <span className="t3-tag tag-destructive">{t("chat.deletesTag")}</span>}
      </div>
      <p id={titleId} className="perm-title">
        <StepSentence tool={tool} tense="present" />.
        {say?.undo && say.app ? ` ${t("chat.undoIn", { app: say.app })}` : null}
      </p>
      {scope.length > 0 && (
        <p className="perm-scope">
          <span className="t3-label">{t("chat.scope")}</span>
          {scope.map((x, i) => <span key={i} className="t3-data">{x}</span>)}
        </p>
      )}
      {tool.reason && <p className="t3-faint hint perm-why">{tool.reason}</p>}
      {/* The add-in's delete guard (delete_needs_consent): what the call would also delete, by category. */}
      {tool.deletes && <p className="perm-summary">{t("chat.deletesSummary", { count: tool.deletes.total, list: deleteList(tool.deletes) })} <span className="t3-muted">{t("chat.deletesNote")}</span></p>}
      {task && (
        <p className="perm-summary">
          {t.rich("chat.taskAdd", { title: <b>{task.title}</b>, due: task.due ? <span className="t3-data">{task.due}</span> : t("chat.taskNoDue"), zone: task.zone ? <span className="t3-data">{task.zone}</span> : t("chat.taskAutoZone") })}
        </p>
      )}
      {issues && <p className="perm-summary">{t("issues.approveAdd", { count: issues.count, titles: issues.titles })}{issues.more > 0 && <span className="t3-muted"> {t("issues.approveMore", { count: issues.more })}</span>}</p>}
      <div className="perm-details">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost perm-details-btn" aria-expanded={details} aria-controls={detailsId} onClick={() => setDetails((x) => !x)}>
          {t("steps.details")} <i className={`codicon codicon-chevron-${details ? "up" : "down"}`} aria-hidden="true" />
        </button>
        <Disclose open={details} id={detailsId}>
          <div className="perm-details-body">
            {args && <KeyValues rows={args} />}
            <RawJson args={tool.args} />
          </div>
        </Disclose>
      </div>
      {/* Deny with reason: the agent reads these words with the refusal. Enter here denies, never allows. */}
      <input
        className="t3-input perm-reason"
        maxLength={DENY_REASON_MAX}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && why) {
            e.preventDefault();
            onDecide("deny", why);
          }
        }}
        placeholder={t("chat.denyReasonPh")}
        aria-label={t("chat.denyReason")}
      />
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" aria-keyshortcuts="A" onClick={() => onDecide("allow_once")}>{t("chat.allowOnce")}</button>
        {/* No autoFocus: Enter in the composer must never approve a tool call. */}
        {/* Destructive, execute, network and other always-ask calls ask every time (9.3): nothing to remember. */}
        {/* A remote caller's (A2A) or a website's request is answered once: nothing is remembered from it. */}
        {remember && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_conversation")}>{t("chat.allowChat")}</button>}
        {remember && inProject && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>{t("chat.allowProject")}</button>}
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--danger" aria-keyshortcuts="D" onClick={() => (why ? onDecide("deny", why) : onDecide("deny"))}>{why ? t("chat.denyWithReason") : t("common.deny")}</button>
      </div>
    </section>
  );
}
