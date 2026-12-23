import type { LinkBanner } from "../core/appState";
import { resolveLinkTeam, type LinkNote, type LinkRefusal } from "../core/promptLink";
import { useT, type MessageKey } from "../i18n";

const REFUSED: Record<LinkRefusal, MessageKey> = {
  "not-a-link": "promptLink.refusedNotALink",
  "unknown-action": "promptLink.refusedUnknownAction",
  "too-long": "promptLink.refusedTooLong",
  "empty-prompt": "promptLink.refusedEmpty",
  malformed: "promptLink.refusedMalformed",
};

/** One note about a part of the link that was cut or ignored. */
export function noteText(t: ReturnType<typeof useT>, n: LinkNote): string {
  switch (n.code) {
    case "prompt-truncated": return t("promptLink.noteTruncated", { limit: n.limit });
    case "project-unknown": return t("promptLink.noteProjectUnknown", { value: n.value });
    case "project-ambiguous": return t("promptLink.noteProjectAmbiguous", { value: n.value });
    case "agent-invalid": return t("promptLink.noteAgentInvalid");
    case "team-unknown": return t("tchat.linkTeamUnknown", { value: n.value });
    case "team-ambiguous": return t("tchat.linkTeamAmbiguous", { value: n.value });
  }
}

/**
 * Above the composer when its draft came from a `t3lab://new?prompt=…` link (F04): the text is
 * somebody else's, so it says so, says nothing was sent or changed, and lists what was ignored.
 * `agentName` is the name of the suggested agent when this app knows it.
 */
/** What the banner needs to offer a link's `team` hint: the saved teams (undefined while loading), the team already picked for the new chat, and the two actions. A hint only: nothing is attached until the user presses the button. */
export interface LinkTeamHint {
  teams: readonly { id: string; name: string }[] | undefined;
  picked?: string | undefined;
  onUse: (team: { id: string; name: string }) => void;
  onUndo: () => void;
}

export function PromptLinkBanner({ banner, agentName, teamHint, onDismiss }: { banner: LinkBanner; agentName?: string | undefined; teamHint?: LinkTeamHint | undefined; onDismiss: () => void }) {
  const t = useT();
  if (banner.kind === "refused") {
    return (
      <div className="link-banner link-banner--refused" role="alert">
        <i className="codicon codicon-warning" aria-hidden="true" />
        <p>{t("promptLink.refused", { reason: t(REFUSED[banner.reason]) })}</p>
        <button type="button" className="t3-icon-btn" title={t("promptLink.dismiss")} aria-label={t("promptLink.dismiss")} onClick={onDismiss}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
    );
  }
  if (banner.kind === "task") {
    // Start task on a Today card (BA09): the draft holds the card's sources as quoted data.
    return (
      <div className="link-banner" role="status" data-testid="task-draft-banner">
        <i className={`codicon codicon-${banner.from === "knowledge" ? "book" : "checklist"}`} aria-hidden="true" />
        <div className="link-banner-text">
          <strong>{t(banner.from === "knowledge" ? "kb.askBannerTitle" : "today.bannerTitle")}</strong>
          <p className="t3-muted">{banner.title}</p>
          <p className="t3-muted">{t(banner.from === "knowledge" ? "kb.askBannerBody" : "today.bannerBody")}</p>
        </div>
        <button type="button" className="t3-icon-btn" title={t("promptLink.dismiss")} aria-label={t("promptLink.dismiss")} onClick={onDismiss}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
    );
  }
  const hint = banner.team && teamHint?.teams ? resolveLinkTeam(banner.team, teamHint.teams) : undefined;
  const picked = !!hint && "team" in hint && teamHint?.picked === hint.team.id;
  return (
    <div className="link-banner" role="status" data-testid="prompt-link-banner">
      <i className="codicon codicon-link" aria-hidden="true" />
      <div className="link-banner-text">
        <strong>{t("promptLink.banner")}</strong>
        <p className="t3-muted">{t("promptLink.bannerBody")}</p>
        {banner.agent && <p className="t3-muted">{t("promptLink.agentHint", { agent: agentName ?? banner.agent })}</p>}
        {hint && "team" in hint && (
          <p className="t3-muted link-team">
            {picked ? t("tchat.linkTeamPicked", { team: hint.team.name }) : t("tchat.linkTeamHint", { team: hint.team.name })}
            {picked
              ? <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={teamHint!.onUndo}>{t("tchat.linkTeamUndo")}</button>
              : <button type="button" className="t3-btn t3-btn--sm" onClick={() => teamHint!.onUse(hint.team)}>{t("tchat.linkUseTeam")}</button>}
          </p>
        )}
        {hint && "note" in hint && <p className="t3-muted">{noteText(t, hint.note)}</p>}
        {banner.notes.map((n, i) => <p key={i} className="t3-muted">{noteText(t, n)}</p>)}
      </div>
      <button type="button" className="t3-icon-btn" title={t("promptLink.dismiss")} aria-label={t("promptLink.dismiss")} onClick={onDismiss}>
        <i className="codicon codicon-close" aria-hidden="true" />
      </button>
    </div>
  );
}
