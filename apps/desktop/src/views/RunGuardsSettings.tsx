import type { AgentDescriptor, GuardSettings, ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";

/** A number field in seconds or minutes for a setting kept in milliseconds. 0 turns the guard off. */
function MsField({ label, value, unit, onChange }: { label: string; value: number; unit: "s" | "min"; onChange: (ms: number) => void }) {
  const per = unit === "s" ? 1000 : 60_000;
  return (
    <span className="guard-num">
      <input className="t3-input t3-data" type="number" min={0} step={unit === "s" ? 5 : 1} aria-label={label} value={Math.round((value / per) * 10) / 10} onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value) * per) || 0))} />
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
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.kind !== "native"))).catch(() => {});
  }, [core]);

  if (!draft) return status ? <p className="hint err" role="alert">{status.text}</p> : <p className="t3-faint hint">Loading…</p>;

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
        setStatus({ ok: true, text: "Saved. New runs use these limits." });
      },
      (e: Error) => setStatus({ ok: false, text: e.message }),
    );

  const rows: { name: string; rule: string; control: ReactNode }[] = [
    { name: "Tool loop", rule: "The same tool with the same input 3 times in a row, or the same failing call twice", control: <Switch label="Tool loop" on={draft.toolLoop} onChange={(v) => set({ toolLoop: v })} /> },
    { name: "Repeating text", rule: "The model writes the same block of text over and over", control: <Switch label="Repeating text" on={draft.repeatOutput} onChange={(v) => set({ repeatOutput: v })} /> },
    {
      name: "Reasoning without answer",
      rule: "Reasoning in one turn passes this many characters with no text and no tool call",
      control: (
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={0} step={1000} aria-label="Reasoning limit" value={draft.noAnswerChars} onChange={(e) => set({ noAnswerChars: Math.max(0, Math.round(Number(e.target.value)) || 0) })} />
          <span className="t3-faint">chars</span>
        </span>
      ),
    },
    { name: "Idle, before the first token", rule: "No data from the model (a local model may load or read a long context first)", control: <MsField label="Idle before the first token" unit="s" value={draft.idleFirstMs} onChange={(v) => set({ idleFirstMs: v })} /> },
    { name: "Idle, after the first token", rule: "No data from the model, or no update from an external agent", control: <MsField label="Idle after the first token" unit="s" value={draft.idleNextMs} onChange={(v) => set({ idleNextMs: v })} /> },
    { name: "Tool timeout", rule: "One tool call runs longer than this", control: <MsField label="Tool timeout" unit="s" value={draft.toolTimeoutMs} onChange={(v) => set({ toolTimeoutMs: v })} /> },
    { name: "Revit tool timeout", rule: "The same for Revit tools, which can take longer on big models", control: <MsField label="Revit tool timeout" unit="s" value={draft.revitToolTimeoutMs} onChange={(v) => set({ revitToolTimeoutMs: v })} /> },
    {
      name: "Token budget",
      rule: "Tokens in and out of one run. Empty means no budget",
      control: (
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={0} step={10000} aria-label="Token budget" placeholder="Off" value={draft.budgetTokens ?? ""} onChange={(e) => set({ budgetTokens: Math.round(Number(e.target.value)) > 0 ? Math.round(Number(e.target.value)) : null })} />
          <span className="t3-faint">tokens</span>
        </span>
      ),
    },
    { name: "Run time", rule: "The whole run. Time spent waiting for your approval or in a server queue is not counted", control: <MsField label="Run time" unit="min" value={draft.runTimeoutMs} onChange={(v) => set({ runTimeoutMs: v })} /> },
  ];

  const targets = [...accounts.map((a) => ({ id: a.id, label: a.label, kind: "Provider account" })), ...agents.map((a) => ({ id: a.id, label: a.name, kind: "External agent" }))];

  return (
    <>
      <p className="t3-muted lead">
        The watchdog stops a run when a model loops, repeats itself, stops answering or runs too long, so it does not hold the GPU or
        spend tokens. It never retries by itself: the chat shows why it stopped, with Continue and Choose another model. A value of 0
        turns that guard off. External agents get the idle, tool timeout and run time guards only.
      </p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Guard</th>
            <th>Stops the run when</th>
            <th>Setting</th>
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
            <td>Step limit</td>
            <td className="t3-muted">Model turns per run. Set it in the agent profile (Improve)</td>
            <td><span className="t3-faint">Always on</span></td>
          </tr>
        </tbody>
      </table>

      {targets.length > 0 && (
        <>
          <h3 className="t3-title guard-sub">Model guards per account</h3>
          <p className="t3-faint hint note">Turn them off only for an unusual server that streams in long bursts or repeats itself on purpose. Tool timeouts, run time and the step limit still apply.</p>
          <table className="t3-table">
            <tbody>
              {targets.map((t) => (
                <tr key={t.id}>
                  <td>{t.label}</td>
                  <td className="t3-muted">{t.kind}</td>
                  <td className="guard-switch">
                    <Switch label={`Model guards for ${t.label}`} on={guardsOn(t.id)} onChange={(v) => setGuardsOn(t.id, v)} />
                    <span className="t3-faint">{guardsOn(t.id) ? "On" : "Off"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="perm-actions guard-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()} disabled={!changed}>Save run guards</button>
        {defaults && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => set(defaults)}>Use the defaults</button>}
        {status && <span className={`hint${status.ok ? " t3-muted" : " err"}`} role={status.ok ? "status" : "alert"}>{status.text}</span>}
      </div>
    </>
  );
}
