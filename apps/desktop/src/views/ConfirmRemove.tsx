import { useState } from "react";
import { useT } from "../i18n";

/**
 * Connections: every Remove asks once. The first press turns the button into "Remove {name}" and
 * "Keep" side by side, in place, so the row keeps its height; only the second press removes.
 * The same two words on every panel (Design apps, MCP servers, agents, Teams, Desktop remote).
 */
export function ConfirmRemove({ name, onRemove, disabled, busy }: {
  /** What goes, as the row names it: the confirm button reads "Remove {name}". */
  name: string;
  onRemove: () => void;
  disabled?: boolean;
  /** Shown on the confirm button while the removal runs. */
  busy?: string;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (busy) return <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" disabled>{busy}</button>;
  if (!asking) {
    return <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={disabled} onClick={() => setAsking(true)}>{t("common.remove")}</button>;
  }
  return (
    <span className="confirm-remove" role="group" aria-label={t("composer.removeName", { name })}>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" disabled={disabled} onClick={() => { setAsking(false); onRemove(); }}>{t("composer.removeName", { name })}</button>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setAsking(false)}>{t("conn.keep")}</button>
    </span>
  );
}
