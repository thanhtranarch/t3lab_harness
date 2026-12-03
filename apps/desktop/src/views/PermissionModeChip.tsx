import { capMode, PERMISSION_MODES, type PermissionMode, type PermissionPolicy } from "@t3lab/protocol";
import { useT } from "../i18n";
import { modeHint, modeLabel } from "../i18n/labels";

export interface PermissionModeChipProps {
  /** The chat's mode after the IT policy cap (its own, its project's default, the default). */
  mode: PermissionMode;
  policy: PermissionPolicy;
  /** A run is going: the Auto-approve chip offers Stop. */
  running?: boolean;
  onPick: (mode: PermissionMode) => void;
  onStop: () => void;
}

/**
 * The permission mode of one chat, in the composer (9.3): Ask, Read-only or Auto-approve, the same
 * for every agent (the Assistant, presets, Codex, Claude Code …). Modes the IT policy does not allow
 * are disabled. While Auto-approve is on, a chip says so, with Stop for the run.
 * Never labelled just "Auto": that names the model choice.
 */
export function PermissionModeChip({ mode, policy, running = false, onPick, onStop }: PermissionModeChipProps) {
  const t = useT();
  return (
    <span className="perm-mode-pick">
      <select aria-label={t("autoApprove.chipLabel")} value={mode} title={modeHint(mode)} onChange={(e) => onPick(e.target.value as PermissionMode)}>
        {/* Ask first: the default for new chats. */}
        {(["ask", ...PERMISSION_MODES.filter((m) => m !== "ask")] as PermissionMode[]).map((m) => {
          const capped = capMode(m, policy) !== m;
          return (
            <option key={m} value={m} disabled={capped && m !== mode} title={capped ? t("autoApprove.capped") : modeHint(m)}>
              {modeLabel(m)}{capped ? ` (${t("autoApprove.capped")})` : ""}
            </option>
          );
        })}
      </select>
      {mode === "auto-approve" && (
        <span className="t3-chip auto-approve-on" role="status" title={t("autoApprove.onTitle")}>
          {t("autoApprove.on")}
          {running && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("autoApprove.stopTitle")} onClick={onStop}>{t("autoApprove.stop")}</button>}
        </span>
      )}
    </span>
  );
}
