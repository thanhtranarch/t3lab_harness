import { PERSON_ROLES, roleAllows, type PersonRole, type SetPerson, type TeamRolesState } from "@t3lab/protocol";
import { useContext, useState } from "react";
import { publishRoles, useTeamRoles } from "../core/roles";
import { CoreContext } from "../core/useCore";
import { useT } from "../i18n";
import { ROLE_LABEL } from "./RoleChip";

/** The discipline profiles that ship (AJ.7); a file may name others. */
const TEAMS = ["arc", "cns", "mep", "prefab"];

export interface TeamPeopleViewProps {
  state: TeamRolesState | undefined;
  busy?: boolean;
  error?: string | undefined;
  onSet: (change: SetPerson) => void;
}

/** Settings → Team → People: who is named in roles.json. Only the Owner changes it. */
export function TeamPeopleView({ state, busy, error, onSet }: TeamPeopleViewProps) {
  const t = useT();
  const [who, setWho] = useState("");
  const [role, setRole] = useState<PersonRole>("lead");
  const [team, setTeam] = useState(TEAMS[0]!);
  // The Core's note starts with a fixed sentence; the reason after it (a field name, a failed test) stays as written.
  if (!state?.inForce) return state?.note ? <p className="hint warn" role="status">{t("team.rolesNotUsed", { why: state.note.replace(/^The roles file is not used, so everyone is a Member: /, "") })}</p> : null;
  const edit = roleAllows(state.role, "editRoles");
  const teams = [...new Set([...TEAMS, ...(state.people ?? []).flatMap((p) => p.teams)])];
  const roleSelect = (value: PersonRole, label: string, onChange: (r: PersonRole) => void) => (
    <select className="t3-select" aria-label={label} value={value} disabled={busy} onChange={(e) => onChange(e.target.value as PersonRole)}>
      {PERSON_ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
    </select>
  );
  const teamSelect = (value: string, label: string, onChange: (id: string) => void) => (
    <select className="t3-select" aria-label={label} value={value} disabled={busy} onChange={(e) => onChange(e.target.value)}>
      {teams.map((id) => <option key={id} value={id}>{id.toUpperCase()}</option>)}
    </select>
  );

  const add = () => {
    if (!who.trim()) return;
    onSet({ who: who.trim(), role, ...(role === "lead" ? { team } : {}) });
    setWho("");
  };

  return (
    <>
      <h3 className="t3-label subsection">{t("team.people")}</h3>
      <table className="t3-table team-people">
        <thead><tr><th>{t("team.peopleName")}</th><th>{t("team.peopleTeam")}</th><th>{t("team.peopleRole")}</th></tr></thead>
        <tbody>
          {(state.people ?? []).map((p) => (
            <tr key={p.who}>
              <td className="t3-data">{p.who}</td>
              <td>{edit && p.role === "lead" && p.teams.length === 1 ? teamSelect(p.teams[0]!, `${t("team.peopleTeam")}: ${p.who}`, (id) => onSet({ who: p.who, role: "lead", team: id })) : p.teams.map((x) => x.toUpperCase()).join(", ")}</td>
              <td>{edit ? roleSelect(p.role, `${t("team.peopleRole")}: ${p.who}`, (r) => onSet({ who: p.who, role: r, ...(r === "lead" ? { team: p.teams[0] ?? TEAMS[0]! } : {}) })) : t(ROLE_LABEL[p.role])}</td>
            </tr>
          ))}
          {edit && (
            <tr>
              <td><input className="t3-input t3-data" aria-label={t("team.peopleName")} placeholder="name@company.com" value={who} onChange={(e) => setWho(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} /></td>
              <td>{role === "lead" && teamSelect(team, t("team.peopleTeam"), setTeam)}</td>
              <td><span className="team-people-add">{roleSelect(role, t("team.peopleRole"), setRole)} <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !who.trim()} onClick={add}>{t("common.add")}</button></span></td>
            </tr>
          )}
        </tbody>
      </table>
      {!edit && <p className="t3-muted hint"><i className="codicon codicon-lock" aria-hidden="true" /> {t("team.ownerOnly")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );
}

export function TeamPeople() {
  const core = useContext(CoreContext);
  const state = useTeamRoles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const onSet = (change: SetPerson) => {
    if (!core) return;
    setBusy(true);
    setError(undefined);
    core.call("team.setPerson", change).then(
      (s) => (publishRoles(core, s), setBusy(false)),
      (e: Error) => (setError(e.message), setBusy(false)),
    );
  };
  return <TeamPeopleView state={state} busy={busy} error={error} onSet={onSet} />;
}
