import { capMode, policyLocksMode, policyMaxMode, USER_PERMISSION_MODES, type PermissionMode, type PermissionPolicy, type UserPermissionMode } from "@t3lab/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useT } from "../i18n";
import { modeHint, modeLabel } from "../i18n/labels";

export interface PermissionModeChipProps {
  /** The chat's mode after the IT policy cap (its own, its project's default, the default). */
  mode: PermissionMode;
  policy: PermissionPolicy;
  /** A run is going: in Auto the chip offers Stop. */
  running?: boolean;
  onPick: (mode: UserPermissionMode) => void;
  onStop: () => void;
  /** Start with the menu open (tests). */
  defaultOpen?: boolean;
}

/**
 * The mode a number key picks while the menu is open (1 Accept edits, 2 Auto), or undefined: another
 * key, or a mode the IT policy does not allow.
 */
export function modeForKey(key: string, policy: PermissionPolicy): UserPermissionMode | undefined {
  if (!/^[1-9]$/.test(key)) return undefined;
  const m = USER_PERMISSION_MODES[Number(key) - 1];
  return m && capMode(m, policy) === m ? m : undefined;
}

/** The icon of each level: a pencil for Accept edits, a bolt for Auto, a lock for a level the policy sets. */
const ICON: Record<PermissionMode, string> = { "accept-edits": "edit", auto: "zap", ask: "lock", "read-only": "lock" };

/**
 * The permission mode of one chat, in the composer (9.3), as in Claude: a compact chip with the mode's
 * name and icon. It opens a menu, "Permission mode", with Accept edits and Auto, each with a line on
 * what it does, a check on the current one and its number (1, 2: the keys pick it while the menu is
 * open). The mode is the same for every agent (the Assistant, presets, Codex, Claude Code …). A mode
 * the IT policy does not allow is disabled; when the policy holds every chat at a stricter level (Ask,
 * Read-only) the chip shows that level, locked, and names the policy file. In Auto, while a run goes,
 * Stop ends it.
 * "Auto" here is the permission mode; the model choice is always "Auto model".
 */
export function PermissionModeChip({ mode, policy, running = false, onPick, onStop, defaultOpen = false }: PermissionModeChipProps) {
  const t = useT();
  const locked = policyLocksMode(policy);
  const [open, setOpen] = useState(defaultOpen && !locked);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const capped = (m: UserPermissionMode) => capMode(m, policy) !== m;

  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  const pick = (m: UserPermissionMode) => {
    if (capped(m)) return;
    if (m !== mode) onPick(m);
    close();
  };

  // Opening puts the focus on the current mode; a click outside closes the menu.
  useEffect(() => {
    if (!open) return;
    (menu.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? menu.current?.querySelector<HTMLElement>("[role=menuitemradio]"))?.focus();
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => (e.preventDefault(), items[(n + items.length) % items.length]?.focus());
    const byKey = /^[1-9]$/.test(e.key) ? modeForKey(e.key, policy) : undefined;
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      if (byKey) pick(byKey);
    } else if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      close(e.key === "Escape");
    }
  };

  const source = policy.source ?? "policy.json";
  // A Viewer's cap comes from the team's roles file, not from IT.
  const title = locked ? (policy.roleCap ? t("autoApprove.viewerReads", { mode: modeLabel(policyMaxMode(policy)) }) : t("autoApprove.locked", { mode: modeLabel(policyMaxMode(policy)), source })) : `${t("autoApprove.chipLabel")}: ${modeLabel(mode)}. ${modeHint(mode)}`;
  return (
    <span ref={wrap} className="perm-mode-pick">
      <button ref={button} type="button" className={`perm-chip perm-chip--${mode}`} aria-haspopup="menu" aria-expanded={open}
        aria-label={`${t("autoApprove.chipLabel")}: ${modeLabel(mode)}`} title={title} aria-disabled={locked || undefined}
        onClick={() => !locked && setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === "ArrowUp" && !locked) (e.preventDefault(), setOpen(true)); }}>
        <i className={`codicon codicon-${ICON[mode]}`} aria-hidden="true" />
        <span className="perm-chip-name">{modeLabel(mode)}</span>
        {!locked && <i className="codicon codicon-chevron-down perm-chip-chev" aria-hidden="true" />}
      </button>
      {open && (
        <div ref={menu} className="crumb-pop perm-menu" role="menu" aria-label={t("autoApprove.menuTitle")} onKeyDown={onMenuKey}>
          <div className="perm-menu-title t3-label">{t("autoApprove.menuTitle")}</div>
          {USER_PERMISSION_MODES.map((m, i) => {
            const off = capped(m);
            return (
              <button key={m} type="button" role="menuitemradio" aria-checked={m === mode} className="perm-menu-item" tabIndex={-1} disabled={off}
                title={off ? t("autoApprove.capped") : undefined} onClick={() => pick(m)}>
                <i className={`codicon codicon-${ICON[m]} perm-menu-icon`} aria-hidden="true" />
                <span className="perm-menu-text">
                  <span className="perm-menu-name">{modeLabel(m)}</span>
                  <span className="perm-menu-hint">{off ? t("autoApprove.capped") : modeHint(m)}</span>
                </span>
                <i className={`codicon ${m === mode ? "codicon-check" : "codicon-blank"} perm-menu-check`} aria-hidden="true" />
                <kbd className="t3-kbd" aria-hidden="true">{i + 1}</kbd>
              </button>
            );
          })}
        </div>
      )}
      {mode === "auto" && running && (
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost perm-stop" title={t("autoApprove.stopTitle")} onClick={onStop}>{t("autoApprove.stop")}</button>
      )}
    </span>
  );
}
