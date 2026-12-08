import type { AgentDescriptor, GuardSettings, ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Lead } from "./Sections";

/** A number field in seconds or minutes for a setting kept in milliseconds. 0 turns the guard off. */
function MsField({ label, value, unit, onChange }: { label: string; value: number; unit: "s" | "min"; onChange: (ms: number) => void }) {
  const per = unit === "s" ? 1000 : 60_000;
  return (
    <span className="guard-num">
      <input className="t3-input t3-data" type="number" min={0} step={unit === "s" ? 5 : 1} aria-label={label} value={Number.isFinite(value) ? Math.round((value / per) * 10) / 10 : ""} onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value) * per) || 0))} />
      <span className="t3-faint">{unit}</span>
    </span>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

/**
 * Settings → Run guards (docs/architecture.md 5.6): the limits of the watchdog that stops
 * a run when a model loops, repeats itself, hangs or runs too long.
 */
export function RunGuardsSettings() {
  const t = useT();
  const core = useCore();
  const [draft, setDraft] = useState<GuardSettings>();
  const [defaults, setDefaults] = useState<GuardSettings>();
  const [saved, setSaved] = useState<GuardSettings>();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    core.call("guards.get", {}).then((r) => {
      setDraft(r.settings);
      setSaved(r.settings);
      setDefaults(r.defaults);
    }).catch((e: Error) => setStatus({ ok: false, text: e.message }));
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.id !== "native"))).catch(() => {});
  }, [core]);

  if (!draft) return status ? <p className="hint err" role="alert">{status.text}</p> : <p className="t3-faint hint">{t("guards.loading")}</p>;

  const set = (patch: Partial<GuardSettings>) => {
    setDraft({ ...draft, ...patch });
    setStatus(undefined);
  };
  const guardsOn = (id: string) => !draft.disabledAccounts.includes(id);
  const setGuardsOn = (id: string, on: boolean) => set({ disabledAccounts: on ? draft.disabledAccounts.filter((x) => x !== id) : [...draft.disabledAccounts, id] });
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = () =>
    core.call("guards.set", { settings: draft }).then(
      (s) => {
        setDraft(s);
        setSaved(s);
        setStatus({ ok: true, text: t("guards.saved") });
      },
      (e: Error) => setStatus({ ok: false, text: e.message }),
    );

  const rows: { name: string; rule: string; control: ReactNode }[] = [
    { name: t("guards.toolLoop"), rule: t("guards.toolLoopRule"), control: <Switch label={t("guards.toolLoop")} on={draft.toolLoop} onChange={(v) => set({ toolLoop: v })} /> },
    { name: t("guards.repeat"), rule: t("guards.repeatRule"), control: <Switch label={t("guards.repeat")} on={draft.repeatOutput} onChange={(v) => set({ repeatOutput: v })} /> },
    {
      name: t("guards.noAnswer"),
      rule: t("guards.noAnswerRule"),
      control: (
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={0} step={1000} aria-label={t("guards.reasoningLimit")} value={draft.noAnswerChars} onChange={(e) => set({ noAnswerChars: Math.max(0, Math.round(Number(e.target.value)) || 0) })} />
          <span className="t3-faint">{t("guards.chars")}</span>
        </span>
      ),
    },
    { name: t("guards.idleFirst"), rule: t("guards.idleFirstRule"), control: <MsField label={t("guards.idleFirst")} unit="s" value={draft.idleFirstMs} onChange={(v) => set({ idleFirstMs: v })} /> },
    { name: t("guards.idleNext"), rule: t("guards.idleNextRule"), control: <MsField label={t("guards.idleNext")} unit="s" value={draft.idleNextMs} onChange={(v) => set({ idleNextMs: v })} /> },
    { name: t("guards.toolTimeout"), rule: t("guards.toolTimeoutRule"), control: <MsField label={t("guards.toolTimeout")} unit="s" value={draft.toolTimeoutMs} onChange={(v) => set({ toolTimeoutMs: v })} /> },
    { name: t("guards.revitTimeout"), rule: t("guards.revitTimeoutRule"), control: <MsField label={t("guards.revitTimeout")} unit="s" value={draft.revitToolTimeoutMs} onChange={(v) => set({ revitToolTimeoutMs: v })} /> },
    { name: t("guards.agentIdle"), rule: t("guards.agentIdleRule"), control: <MsField label={t("guards.agentIdle")} unit="min" value={draft.agentIdleMs} onChange={(v) => set({ agentIdleMs: v })} /> },
    { name: t("guards.agentTool"), rule: t("guards.agentToolRule"), control: <MsField label={t("guards.agentTool")} unit="min" value={draft.agentToolTimeoutMs} onChange={(v) => set({ agentToolTimeoutMs: v })} /> },
    {
      name: t("guards.budget"),
      rule: t("guards.budgetRule"),
      control: (
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={0} step={10000} aria-label={t("guards.budget")} placeholder={t("common.off")} value={draft.budgetTokens ?? ""} onChange={(e) => set({ budgetTokens: Math.round(Number(e.target.value)) > 0 ? Math.round(Number(e.target.value)) : null })} />
          <span className="t3-faint">{t("memory.tokensUnit")}</span>
        </span>
      ),
    },
    {
      name: t("guards.budgetCost"),
      rule: t("guards.budgetCostRule"),
      control: (
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={0} step="any" aria-label={t("guards.budgetCost")} placeholder={t("common.off")} value={draft.budgetCost ?? ""} onChange={(e) => set({ budgetCost: Number(e.target.value) > 0 ? Number(e.target.value) : null })} />
        </span>
      ),
    },
    { name: t("guards.runTime"), rule: t("guards.runTimeRule"), control: <MsField label={t("guards.runTime")} unit="min" value={draft.runTimeoutMs} onChange={(v) => set({ runTimeoutMs: v })} /> },
  ];

  const targets = [...accounts.map((a) => ({ id: a.id, label: a.label, kind: t("guards.providerAccount") })), ...agents.map((a) => ({ id: a.id, label: a.name, kind: t("guards.externalAgent") }))];

  return (
    <>
      <Lead text={t("guards.lead")} />
      <table className="t3-table">
        <thead>
          <tr>
            <th>{t("guards.guard")}</th>
            <th>{t("guards.stopsWhen")}</th>
            <th>{t("guards.setting")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td className="t3-muted">{r.rule}</td>
              <td>{r.control}</td>
            </tr>
          ))}
          <tr>
            <td>{t("guards.stepLimit")}</td>
            <td className="t3-muted">{t("guards.stepRule")}</td>
            <td><span className="t3-faint">{t("guards.alwaysOn")}</span></td>
          </tr>
        </tbody>
      </table>

      {targets.length > 0 && (
        <>
          <h3 className="t3-title guard-sub">{t("guards.perAccount")}</h3>
          <p className="t3-faint hint note">{t("guards.perAccountHint")}</p>
          <table className="t3-table">
            <tbody>
              {targets.map((tg) => (
                <tr key={tg.id}>
                  <td>{tg.label}</td>
                  <td className="t3-muted">{tg.kind}</td>
                  <td className="guard-switch">
                    <Switch label={t("guards.forLabel", { label: tg.label })} on={guardsOn(tg.id)} onChange={(v) => setGuardsOn(tg.id, v)} />
                    <span className="t3-faint">{guardsOn(tg.id) ? t("common.on") : t("common.off")}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="perm-actions guard-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()} disabled={!changed}>{t("guards.saveGuards")}</button>
        {defaults && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => set(defaults)}>{t("guards.useDefaults")}</button>}
        {status && <span className={`hint${status.ok ? " t3-muted" : " err"}`} role={status.ok ? "status" : "alert"}>{status.text}</span>}
      </div>
    </>
  );
}
