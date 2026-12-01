/**
 * Connections → Agents, Hub 2: the delegate model (which provider account and model native
 * children of delegate, pipeline and parallel runs use) and the pipeline editor. Pipelines are
 * data (pipelines.json); "Run" starts one in the open chat.
 */
import { HUB2_DEFAULTS } from "@t3lab/protocol";
import type { AgentDescriptor, HubSettings, ModelChoice, ModelInfo, Pipeline, PipelineStep, ProviderAccount } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { usableAgents } from "./Hub2Parts";
import { useT } from "../i18n";
import { Lead } from "./Sections";

/** Provider account + model from the provider's live list; "" means "same as the parent". */
function ModelPick({ value, accounts, onChange, label }: { value: ModelChoice | null | undefined; accounts: ProviderAccount[]; onChange: (m: ModelChoice | null) => void; label: string }) {
  const t = useT();
  const core = useCore();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [error, setError] = useState<string>();
  const accountId = value?.accountId ?? "";
  useEffect(() => {
    setModels([]);
    setError(undefined);
    if (!accountId) return;
    // Models always come from the provider at run time, never from a list in the code.
    let current = true;
    void core.call("provider.models", { accountId }).then(
      (list) => { if (current) setModels(list); },
      (e: Error) => { if (current) setError(e.message); },
    );
    return () => { current = false; };
  }, [core, accountId]);
  return (
    <span className="hub-model">
      <select className="t3-select" aria-label={t("pipe.labelProvider", { label })} value={accountId} onChange={(e) => onChange(e.target.value ? { accountId: e.target.value, model: "" } : null)}>
        <option value="">{t("pipe.sameParent")}</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
      {accountId && (
        <select className="t3-select" aria-label={t("pipe.labelModel", { label })} value={value?.model ?? ""} onChange={(e) => onChange({ accountId, model: e.target.value })} disabled={!models.length}>
          <option value="">{error ? t("chat.notReachable") : models.length ? t("pipe.chooseModel") : t("chat.loadingModels")}</option>
          {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
      )}
    </span>
  );
}

function DelegateModel({ accounts }: { accounts: ProviderAccount[] }) {
  const t = useT();
  const core = useCore();
  const [s, setS] = useState<HubSettings>();
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  useEffect(() => {
    core.call("hub.settings", {}).then((r) => setS(r.settings), (e: Error) => setStatus({ ok: false, text: e.message }));
  }, [core]);
  if (!s) return status ? <p className="hint err">{status.text}</p> : null;
  const save = (delegateModel: ModelChoice | null) => {
    setS({ delegateModel });
    if (delegateModel && !delegateModel.model) return;
    core.call("hub.setSettings", { settings: { delegateModel } }).then((x) => (setS(x), setStatus({ ok: true, text: t("common.saved") })), (e: Error) => setStatus({ ok: false, text: e.message }));
  };
  return (
    <div className="hub-setting">
      <span className="t3-label">{t("pipe.delegateModel")}</span>
      <p className="t3-faint hint">{t("pipe.delegHint")}</p>
      <ModelPick label={t("pipe.delegateModel")} value={s.delegateModel} accounts={accounts} onChange={save} />
      {status && <span className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</span>}
    </div>
  );
}

const newStep = (agentId: string): PipelineStep => ({ agentId, instruction: "" });

function PipelineEditor({ initial, agents, accounts, onSaved, onCancel }: { initial: { id?: string; name: string; steps: PipelineStep[] }; agents: AgentDescriptor[]; accounts: ProviderAccount[]; onSaved: () => void; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const [name, setName] = useState(initial.name);
  const [steps, setSteps] = useState<PipelineStep[]>(initial.steps);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { nameInput.current?.focus(); }, []);
  const set = (i: number, p: Partial<PipelineStep>) => setSteps((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) => setSteps((xs) => { const ys = [...xs]; const [x] = ys.splice(i, 1); ys.splice(i + d, 0, x!); return ys; });
  const save = async () => {
    const clean = steps.map(({ agentId, instruction, model }) => ({
      agentId, instruction: instruction.trim(), ...(model?.model ? { model } : {}),
    }));
    if (clean.some((s) => !s.instruction)) return setError(t("pipe.needInstr"));
    setError(undefined);
    setSaving(true);
    try {
      await core.call("pipeline.save", { pipeline: { id: initial.id, name: name.trim(), steps: clean } });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };
  return (
    <div className="t3-card pipeline-edit">
      <label className="t3-field">
        <span className="t3-label">{t("common.name")}</span>
        <input ref={nameInput} className="t3-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <ol className="pipeline-steps">
        {steps.map((s, i) => (
          <li key={i} className="pipeline-step">
            <span className="t3-label">{t("flow.step", { n: i + 1 })}</span>
            <select className="t3-select" aria-label={t("pipe.stepAgent", { n: i + 1 })} value={s.agentId} onChange={(e) => set(i, { agentId: e.target.value, model: undefined })}>
              {!agents.some((a) => a.id === s.agentId) && <option value={s.agentId} disabled>{t("pipe.unavailableAgent", { id: s.agentId })}</option>}
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <textarea className="t3-textarea" rows={2} maxLength={4000} aria-label={t("pipe.stepInstr", { n: i + 1 })} value={s.instruction} onChange={(e) => set(i, { instruction: e.target.value })}
              placeholder={t("pipe.instrPh")} />
            {agents.find((a) => a.id === s.agentId)?.caps.choosesModel && (
              <ModelPick label={t("pipe.stepModel", { n: i + 1 })} value={s.model ?? null} accounts={accounts} onChange={(m) => set(i, m ? { model: m } : { model: undefined })} />
            )}
            <span className="pipeline-step-actions">
              <button className="t3-icon-btn" title={t("fb.up")} disabled={i === 0} onClick={() => move(i, -1)}><i className="codicon codicon-arrow-up" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title={t("fb.down")} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><i className="codicon codicon-arrow-down" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title={t("pipe.removeStep")} disabled={steps.length === 1} onClick={() => setSteps((xs) => xs.filter((_, j) => j !== i))}><i className="codicon codicon-trash" aria-hidden="true" /></button>
            </span>
          </li>
        ))}
      </ol>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={steps.length >= HUB2_DEFAULTS.pipelineMaxSteps || !agents.length} onClick={() => setSteps((xs) => [...xs, newStep(agents[0]!.id)])}>{t("pipe.addStep")}</button>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()} disabled={saving || !name.trim()}>{t("pipe.savePipe")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel} disabled={saving}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** Run a saved pipeline in the open chat (or a new chat of the project), then show the chat. */
function RunHere({ p, onDone }: { p: Pipeline; onDone: () => void }) {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const [task, setTask] = useState("");
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const run = async () => {
    setError(undefined);
    setSubmitting(true);
    const conversationId = app.conversationId ?? (await core.call("conversation.create", app.projectId ? { projectId: app.projectId } : {})).id;
    await core.call("pipeline.run", { conversationId, pipelineId: p.id, task: task.trim() });
    app.setConversationId(conversationId);
    app.setView("chat");
    onDone();
  };
  return (
    <span className="pipeline-run">
      <input className="t3-input" aria-label={t("pipe.taskFor", { name: p.name })} value={task} onChange={(e) => setTask(e.target.value)} placeholder={t("hub.task")} />
      <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={submitting || !task.trim()} onClick={() => void run().catch((e: Error) => { setError(e.message); setSubmitting(false); })}>{t("pipe.runOpen")}</button>
      {error && <span className="hint err" role="alert">{error}</span>}
    </span>
  );
}

export function PipelinesPanel({ agents }: { agents: AgentDescriptor[] }) {
  const t = useT();
  const core = useCore();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [editing, setEditing] = useState<{ id?: string; name: string; steps: PipelineStep[] }>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState<string>();
  const load = useCallback(() => core.call("pipeline.list", {}).then(setPipelines, (e: Error) => setError(e.message)), [core]);
  useEffect(() => {
    void load();
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
  }, [core, load]);
  const usable = usableAgents(agents);
  const onSaved = () => { setEditing(undefined); setError(undefined); void load(); };
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  return (
    <section className="hub2-panel" aria-label={t("pipe.panelAria")}>
      <h2 className="t3-title">{t("pipe.pipelines")}</h2>
      <Lead text={t("nav.pipeLead")} more={t.rich("pipe.lead", { cmd: <span className="t3-data">/pipeline</span> })} />
      <DelegateModel accounts={accounts} />
      {error && <p className="hint err" role="alert">{error}</p>}
      {pipelines.length === 0 && !editing && <p className="t3-muted">{t("pipe.noPipes")}</p>}
      <ul className="pipeline-list">
        {pipelines.map((p) => (
          <li key={p.id} className="pipeline-item">
            {editing?.id !== p.id ? (
              <>
                <div className="pipeline-head">
                  <b>{p.name}</b>
                  <span className="t3-faint t3-data">{p.steps.map((s) => name(s.agentId)).join(" → ")}</span>
                  <span className="grow" />
                  <button className="t3-btn t3-btn--sm" onClick={() => setRunning((x) => (x === p.id ? undefined : p.id))}>{t("hub.runPipeline")}</button>
                  <button className="t3-icon-btn" title={t("common.edit")} disabled={!!editing} onClick={() => setEditing(p)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!editing}
                    onClick={() => setEditing({ name: t("pipe.copyName", { name: p.name.slice(0, 100) }), steps: p.steps })}>
                    {t("pipe.duplicate")}
                  </button>
                  <button className="t3-icon-btn" title={t("common.remove")} onClick={() => {
                    setError(undefined);
                    void core.call("pipeline.delete", { id: p.id }).then(load, (e: Error) => setError(e.message));
                  }}><i className="codicon codicon-trash" aria-hidden="true" /></button>
                </div>
                {running === p.id && <RunHere p={p} onDone={() => setRunning(undefined)} />}
              </>
            ) : (
              <PipelineEditor key={p.id} initial={p} agents={usable} accounts={accounts} onSaved={onSaved} onCancel={() => setEditing(undefined)} />
            )}
          </li>
        ))}
      </ul>
      {editing && !editing.id ? (
        <PipelineEditor initial={editing} agents={usable} accounts={accounts} onSaved={onSaved} onCancel={() => setEditing(undefined)} />
      ) : (
        <button className="t3-btn t3-btn--sm" disabled={!!editing || !usable.length} onClick={() => {
          setEditing({ name: t("pipe.nameN", { n: pipelines.length + 1 }), steps: usable.slice(0, 2).map((a) => newStep(a.id)) });
        }}><i className="codicon codicon-add" aria-hidden="true" /> {t("pipe.newPipe")}</button>
      )}
    </section>
  );
}
