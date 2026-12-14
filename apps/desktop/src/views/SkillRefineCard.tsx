/**
 * Refine a skill while in use (roadmap/q-local-model.md Q.7.1, LM24): a small card at the end of
 * the chat after the user corrects an answer that used a skill. "Propose a fix" asks the chat's own
 * model for a patch (skills.refine); the patch arrives as an ordinary skill proposal in the chat,
 * with its diff, Apply (or "Save as my copy" for a skill shared from the team) and Reject. Nothing
 * is written before that click. "Not now" hides the card for this correction.
 */
import type { SkillRefineCandidate } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

const DISMISSED = "t3.skillRefine.dismissed";

function dismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function dismiss(messageId: string): void {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify([...dismissed().filter((x) => x !== messageId), messageId].slice(-50)));
  } catch {
    // storage full or off: hidden for this view only
  }
}

/**
 * `messages` and `running` only say when to look again: after each new message, once the run that
 * answers the correction has ended.
 */
export function SkillRefineCard({ conversationId, messages, running }: { conversationId: string; messages: number; running: boolean }) {
  const core = useCore();
  const [cand, setCand] = useState<SkillRefineCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [hidden, setHidden] = useState<string>();
  useEffect(() => {
    if (running) return;
    let live = true;
    core.call("skills.refineCandidate", { conversationId }).then((c) => live && setCand(c), () => live && setCand(null));
    return () => {
      live = false;
    };
  }, [core, conversationId, messages, running]);
  useEffect(() => setError(undefined), [cand?.messageId]);
  // Once proposed, the proposal card in the chat takes over.
  if (!cand || cand.proposal || hidden === cand.messageId || dismissed().includes(cand.messageId)) return null;
  const propose = () => {
    setBusy(true);
    setError(undefined);
    core.call("skills.refine", { conversationId, messageId: cand.messageId, skillId: cand.skillId })
      .then((p) => setCand({ ...cand, proposal: { id: p.id, status: p.status } }), (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return <SkillRefineCardView cand={cand} busy={busy} {...(error ? { error } : {})} onPropose={propose} onDismiss={() => (dismiss(cand.messageId), setHidden(cand.messageId))} />;
}

/** The card itself: what was corrected, Propose a fix and Not now. */
export function SkillRefineCardView({ cand, busy, error, onPropose, onDismiss }: { cand: SkillRefineCandidate; busy: boolean; error?: string; onPropose: () => void; onDismiss: () => void }) {
  const t = useT();
  return (
    <div className="turn">
      <section className="t3-card remember proposal skill-refine" aria-label={t("learn.refineTitle")}>
        <div className="perm-head">
          <span className="t3-label">{t("learn.refineTitle")}</span>
          <span className="t3-data">/{cand.slug}</span>
          {cand.shared && <span className="t3-tag" title={t("learn.teamNote")}>{t("learn.teamTag")}</span>}
        </div>
        <p>{t("learn.refineOffer", { slug: cand.slug })}</p>
        <p className="t3-faint hint">{cand.shared ? t("learn.refineShared") : t("learn.refineHint")}</p>
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onPropose}>{busy ? t("learn.refineProposing") : t("learn.refinePropose")}</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onDismiss}>{t("learn.refineNotNow")}</button>
        </div>
        {error && <p className="hint err" role="alert">{error}</p>}
      </section>
    </div>
  );
}
