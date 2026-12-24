import type { PersonRole, RoleAction, TeamRolesState } from "@t3lab/protocol";
import { useContext } from "react";
import { AppStateContext } from "../core/appState";
import { useRoleLock, useTeamRoles } from "../core/roles";
import { useT, type MessageKey } from "../i18n";
import { DOT } from "./Dots";

export const ROLE_LABEL: Record<PersonRole, MessageKey> = { owner: "team.roleOwner", lead: "team.roleLead", member: "team.roleMember", viewer: "team.roleViewer" };

/** "Lead · MEP" beside the account name. No roles file: nothing. */
export function RoleChipView({ state, onSignIn }: { state: TeamRolesState | undefined; onSignIn?: (() => void) | undefined }) {
  const t = useT();
  if (!state?.inForce) return null;
  const teams = state.role === "lead" ? state.teams.map((x) => x.toUpperCase()).join(", ") : "";
  return (
    <>
      <span className="t3-tag" title={t("team.roleFrom")}>{t(ROLE_LABEL[state.role])}{teams && `${DOT}${teams}`}</span>
      {!state.account && onSignIn && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onSignIn}>{t("team.signIn")}</button>}
    </>
  );
}

export function RoleChip() {
  const state = useTeamRoles();
  const app = useContext(AppStateContext);
  return <RoleChipView state={state} onSignIn={app ? () => app.setView("connections") : undefined} />;
}

/** A lock and two words beside an action the role does not allow. */
export function LockText({ lock }: { lock: MessageKey | undefined }) {
  const t = useT();
  return lock ? <span className="t3-muted"><i className="codicon codicon-lock" aria-hidden="true" /> {t(lock)}</span> : null;
}

export function RoleLock({ action }: { action: RoleAction }) {
  return <LockText lock={useRoleLock(action)} />;
}
