/**
 * Draft reply, Make issue and Make task on an assistant card (BA48), in Today's card detail and the
 * Inbox. The draft is built by rules in the Core from the card's own lines and is only text to copy:
 * nothing here sends it. Hidden while the `assistant.replyDraft` switch is off.
 */
import { offInProject, type AssistantCard } from "@t3lab/protocol";
import { useContext, useState } from "react";
import { useFeatureOff } from "../core/features";
import { useProjectOff } from "../core/projectDefaults";
import { useRoleLock } from "../core/roles";
import { isOpenCard, isTask } from "../core/today";
import { CoreContext, useCore } from "../core/useCore";
import { useLang, useT } from "../i18n";
import { LockText } from "./RoleChip";

/** The newest line asks something: the same rule as `lineToAnswer` in the Core (the card's own issue is not a message). */
export function asksReply(card: AssistantCard): boolean {
  const newest = card.timeline.filter((l) => l.source !== "issue").reduce<AssistantCard["timeline"][number] | undefined>((a, l) => (a && Date.parse(a.time) >= Date.parse(l.time) ? a : l), undefined);
  return newest?.kind === "question" || newest?.kind === "request";
}

/** `onChanged`: the view reads the card again after Make issue or Make task (the Core also tells every open view). */
export function CardReply({ card, onChanged }: { card: AssistantCard; onChanged?: () => void }) {
  const core = useContext(CoreContext);
  const task = isTask(card) ? card : undefined;
  const reply = isOpenCard(card) && asksReply(card);
  const issue = !!task && isOpenCard(task) && !!task.projectId && !task.links?.issueId;
  if (!core || (!reply && !issue && task)) return null;
  return <ReplyActions card={card} reply={reply} issue={issue} toTask={!task} {...(onChanged ? { onChanged } : {})} />;
}

function ReplyActions({ card, reply, issue, toTask, onChanged }: { card: AssistantCard; reply: boolean; issue: boolean; toTask: boolean; onChanged?: () => void }) {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const off = useFeatureOff("assistant.replyDraft");
  const offHere = offInProject("assistant.replyDraft", useProjectOff(card.projectId ?? undefined));
  const lock = useRoleLock("workCards");
  const [draft, setDraft] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  if (off || offHere) return null;
  const run = async (fn: () => Promise<unknown>, changes = false) => {
    setBusy(true);
    setErr(undefined);
    try {
      await fn();
      if (changes) onChanged?.();
    } catch (e) {
      setErr(t("today.actionFailed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="today-inline">
        {reply && (
          <button
            type="button" className="t3-btn t3-btn--sm" disabled={busy} aria-expanded={draft !== undefined}
            onClick={() => (draft !== undefined ? setDraft(undefined) : void run(async () => { setCopied(false); setDraft((await core.call("assistant.replyDraft", { id: card.id, lang })).text); }))}
          >{t("today.draftReply")}</button>
        )}
        {issue && <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !!lock} onClick={() => void run(() => core.call("assistant.makeIssue", { id: card.id }), true)}>{t("today.makeIssue")}</button>}
        {toTask && <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !!lock} onClick={() => void run(() => core.call("assistant.makeTask", { id: card.id }), true)}>{t("today.makeTask")}</button>}
        {(issue || toTask) && <LockText lock={lock} />}
      </div>
      {reply && draft !== undefined && (
        <div className="today-inline">
          <textarea className="t3-textarea" rows={4} value={draft} aria-label={t("today.draftReply")} onChange={(e) => { setDraft(e.target.value); setCopied(false); }} />
          <button type="button" className="t3-btn t3-btn--sm" onClick={() => void navigator.clipboard?.writeText(draft).then(() => setCopied(true), () => undefined)}>{t(copied ? "common.copied" : "common.copy")}</button>
          <span className="t3-muted">{t("today.replyNotSent")}</span>
        </div>
      )}
      {err && <p className="hint err" role="alert">{err}</p>}
    </>
  );
}
