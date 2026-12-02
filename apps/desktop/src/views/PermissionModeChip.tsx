import { AUTO_APPROVE_LIMITS, capMode, PERMISSION_MODES, type PermissionMode, type PermissionPolicy } from "@t3lab/protocol";
import { useT } from "../i18n";
import { modeHint, modeLabel } from "../i18n/labels";

export interface PermissionModeChipProps {
  /** The chat's mode after the IT policy cap (its own, its project's default, the default). */
  mode: PermissionMode;
  policy: PermissionPolicy;
  /** The chat's agent is an external agent (Codex, Claude Code …): it always asks, so Auto-approve is not offered. */
  external?: boolean;
  /** A run is going: the Auto-approve chip offers Stop. */
  running?: boolean;
  onPick: (mode: PermissionMode) => void;
  onStop: () => void;
}

/**
 * The permission mode of one chat, in the composer (9.3): Ask, Read-only or Auto-approve. Modes the IT
 * policy does not allow are disabled. While Auto-approve is on, a chip says so, with Stop for the run.
 * Never labelled just "Auto": that names the model choice.
 */
export function PermissionModeChip({ mode, policy, external = false, running = false, onPick, onStop }: PermissionModeChipProps) {
  const t = useT();
  const autoOn = mode === "auto-approve" && !external;
  return (
    <span className="perm-mode-pick">
      <select aria-label={t("autoApprove.chipLabel")} value={mode} title={external && mode === "auto-approve" ? t("autoApprove.externalAgent") : modeHint(mode)} onChange={(e) => onPick(e.target.value as PermissionMode)}>
        {/* Ask first: the default for new chats. */}
        {(["ask", ...PERMISSION_MODES.filter((m) => m !== "ask")] as PermissionMode[]).map((m) => {
          const capped = capMode(m, policy) !== m;
          const off = capped || (external && m === "auto-approve");
          return (
            <option key={m} value={m} disabled={off && m !== mode} title={capped ? t("autoApprove.capped") : off ? t("autoApprove.externalAgent") : modeHint(m)}>
              {modeLabel(m)}{capped ? ` (${t("autoApprove.capped")})` : ""}
            </option>
          );
        })}
      </select>
      {autoOn && (
        <span className="t3-chip auto-approve-on" role="status" title={t("autoApprove.onTitle", { budget: AUTO_APPROVE_LIMITS.budget })}>
          {t("autoApprove.on")}
          {running && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("autoApprove.stopTitle")} onClick={onStop}>{t("autoApprove.stop")}</button>}
        </span>
      )}
      {external && mode === "auto-approve" && <span className="t3-faint hint agent-note">{t("autoApprove.externalAgent")}</span>}
    </span>
  );
}
