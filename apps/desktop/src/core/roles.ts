import { useContext, useEffect, useState } from "react";
import { roleAllows, roleRefusal, type RoleAction, type TeamRolesState } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";
import type { CoreClient } from "./client";
import { CoreContext } from "./useCore";

const listeners = new WeakMap<CoreClient, Set<(s: TeamRolesState | undefined) => void>>();
const inFlight = new WeakMap<CoreClient, Promise<void>>();
/** The last answer, so a screen that opens later shows its locks at once and a list of rows asks once. */
const last = new WeakMap<CoreClient, { state: TeamRolesState | undefined; at: number }>();
const FRESH_MS = 5000;

/** Asks the Core again and tells every screen that shows a role (also after a change of the team settings). */
export function reloadRoles(core: CoreClient): Promise<void> {
  let p = inFlight.get(core);
  if (!p) {
    // A device token cannot read it (UI token only): no chip and no locks there.
    p = Promise.resolve(core.call("team.roles", {}))
      .catch(() => undefined)
      .then((s) => {
        inFlight.delete(core);
        publishRoles(core, s);
      });
    inFlight.set(core, p);
  }
  return p;
}

export function publishRoles(core: CoreClient, s: TeamRolesState | undefined): void {
  last.set(core, { state: s, at: Date.now() });
  for (const l of listeners.get(core) ?? []) l(s);
}

/** This PC's user in the team, or undefined while loading. */
export function useTeamRoles(): TeamRolesState | undefined {
  const core = useContext(CoreContext);
  const [state, setState] = useState<TeamRolesState | undefined>(() => (core ? last.get(core)?.state : undefined));
  useEffect(() => {
    if (!core) return;
    let set = listeners.get(core);
    if (!set) listeners.set(core, (set = new Set()));
    set.add(setState);
    const known = last.get(core);
    if (known) setState(known.state);
    if (!known || Date.now() - known.at > FRESH_MS) void reloadRoles(core);
    return () => void set.delete(setState);
  }, [core]);
  return state;
}

const REFUSAL: Record<string, MessageKey> = { "Lead only": "team.leadOnly", "Owner only": "team.ownerOnly", "Member only": "team.memberOnly" };

/** The two words for a locked action, or undefined when the role allows it (always without a roles file). */
export function roleLock(state: TeamRolesState | undefined, action: RoleAction): MessageKey | undefined {
  return state?.inForce && !roleAllows(state.role, action) ? REFUSAL[roleRefusal(action)] : undefined;
}

export const useRoleLock = (action: RoleAction): MessageKey | undefined => roleLock(useTeamRoles(), action);
