import type { LinkBanner } from "../core/appState";
import type { LinkNote, LinkRefusal } from "../core/promptLink";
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
  }
}

/**
 * Above the composer when its draft came from a `t3lab://new?prompt=…` link (F04): the text is
 * somebody else's, so it says so, says nothing was sent or changed, and lists what was ignored.
 * `agentName` is the name of the suggested agent when this app knows it.
 */
export function PromptLinkBanner({ banner, agentName, onDismiss }: { banner: LinkBanner; agentName?: string | undefined; onDismiss: () => void }) {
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
  return (
    <div className="link-banner" role="status" data-testid="prompt-link-banner">
      <i className="codicon codicon-link" aria-hidden="true" />
      <div className="link-banner-text">
        <strong>{t("promptLink.banner")}</strong>
        <p className="t3-muted">{t("promptLink.bannerBody")}</p>
        {banner.agent && <p className="t3-muted">{t("promptLink.agentHint", { agent: agentName ?? banner.agent })}</p>}
        {banner.notes.map((n, i) => <p key={i} className="t3-muted">{noteText(t, n)}</p>)}
      </div>
      <button type="button" className="t3-icon-btn" title={t("promptLink.dismiss")} aria-label={t("promptLink.dismiss")} onClick={onDismiss}>
        <i className="codicon codicon-close" aria-hidden="true" />
      </button>
    </div>
  );
}
