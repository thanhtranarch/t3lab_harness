/**
 * Connections → Agents, Hub 2: the delegate model (which provider account and model native
 * children of delegate, pipeline and parallel runs use) and the pipeline editor. Pipelines are
 * data (pipelines.json); "Run" starts one in the open chat.
 */
import type { AgentDescriptor, HubSettings, ModelChoice, ModelInfo, Pipeline, PipelineStep, ProviderAccount } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { usableAgents } from "./Hub2Parts";

/** Provider account + model from the provider's live list; "" means "same as the parent". */
function ModelPick({ value, accounts, onChange, label }: { value: ModelChoice | null | undefined; accounts: ProviderAccount[]; onChange: (m: ModelChoice | null) => void; label: string }) {
  const core = useCore();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [error, setError] = useState<string>();
  const accountId = value?.accountId ?? "";
  useEffect(() => {
    setModels([]);
    setError(undefined);
    if (!accountId) return;
    // Models always come from the provider at run time, never from a list in the code.
    core.call("provider.models", { accountId }).then(setModels, (e: Error) => setError(e.message));
  }, [core, accountId]);
  return (
    <span className="hub-model">
      <select className="t3-select" aria-label={`${label}: provider`} value={accountId} onChange={(e) => onChange(e.target.value ? { accountId: e.target.value, model: "" } : null)}>
        <option value="">Same as the parent</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
      {accountId && (
        <select className="t3-select" aria-label={`${label}: model`} value={value?.model ?? ""} onChange={(e) => onChange({ accountId, model: e.target.value })} disabled={!models.length}>
          <option value="">{error ? "Not reachable" : models.length ? "Choose a model" : "Loading models"}</option>
          {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
      )}
    </span>
  );
}

function DelegateModel({ accounts }: { accounts: ProviderAccount[] }) {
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
    core.call("hub.setSettings", { settings: { delegateModel } }).then((x) => (setS(x), setStatus({ ok: true, text: "Saved." })), (e: Error) => setStatus({ ok: false, text: e.message }));
  };
  return (
    <div className="hub-setting">
      <span className="t3-label">Delegate model</span>
      <p className="t3-faint hint">The provider and model the Assistant uses when another agent, a pipeline or a parallel run gives it a task. "Same as the parent" uses the model of the run that asked. A pipeline step may set its own.</p>
      <ModelPick label="Delegate model" value={s.delegateModel} accounts={accounts} onChange={save} />
      {status && <span className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</span>}
    </div>
  );
}

const newStep = (agentId: string): PipelineStep => ({ agentId, instruction: "" });

function PipelineEditor({ initial, agents, accounts, onSaved, onCancel }: { initial: Pipeline | { name: string; steps: PipelineStep[] }; agents: AgentDescriptor[]; accounts: ProviderAccount[]; onSaved: () => void; onCancel: () => void }) {
  const core = useCore();
  const [name, setName] = useState(initial.name);
  const [steps, setSteps] = useState<PipelineStep[]>(initial.steps);
  const [error, setError] = useState<string>();
  const set = (i: number, p: Partial<PipelineStep>) => setSteps((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) => setSteps((xs) => { const ys = [...xs]; const [x] = ys.splice(i, 1); ys.splice(i + d, 0, x!); return ys; });
  const save = () => {
    const clean = steps.map((s) => ({ agentId: s.agentId, instruction: s.instruction.trim(), ...(s.model?.model ? { model: s.model } : {}) }));
    if (clean.some((s) => !s.instruction)) return setError("Every step needs an instruction.");
    core.call("pipeline.save", { pipeline: { ...("id" in initial ? { id: initial.id } : {}), name: name.trim() || "Pipeline", steps: clean } }).then(onSaved, (e: Error) => setError(e.message));
  };
  return (
    <div className="t3-card pipeline-edit">
      <label className="t3-field">
        <span className="t3-label">Name</span>
        <input className="t3-input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <ol className="pipeline-steps">
        {steps.map((s, i) => (
          <li key={i} className="pipeline-step">
            <span className="t3-label">Step {i + 1}</span>
            <select className="t3-select" aria-label={`Step ${i + 1} agent`} value={s.agentId} onChange={(e) => set(i, { agentId: e.target.value })}>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <textarea className="t3-textarea" rows={2} aria-label={`Step ${i + 1} instruction`} value={s.instruction} onChange={(e) => set(i, { instruction: e.target.value })}
              placeholder="What this step does. {{task}} and {{previous}} are replaced by the task and the previous step's output." />
            {agents.find((a) => a.id === s.agentId)?.caps.choosesModel && (
              <ModelPick label={`Step ${i + 1} model`} value={s.model ?? null} accounts={accounts} onChange={(m) => set(i, m ? { model: m } : { model: undefined })} />
            )}
            <span className="pipeline-step-actions">
              <button className="t3-icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><i className="codicon codicon-arrow-up" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><i className="codicon codicon-arrow-down" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title="Remove step" disabled={steps.length === 1} onClick={() => setSteps((xs) => xs.filter((_, j) => j !== i))}><i className="codicon codicon-trash" aria-hidden="true" /></button>
            </span>
          </li>
        ))}
      </ol>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={steps.length >= 8 || !agents.length} onClick={() => setSteps((xs) => [...xs, newStep(agents[0]!.id)])}>Add step</button>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={save}>Save pipeline</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Run a saved pipeline in the open chat (or a new chat of the project), then show the chat. */
function RunHere({ p, onDone }: { p: Pipeline; onDone: () => void }) {
  const core = useCore();
  const app = useAppState();
  const [task, setTask] = useState("");
  const [error, setError] = useState<string>();
  const run = async () => {
    const conversationId = app.conversationId ?? (await core.call("conversation.create", app.projectId ? { projectId: app.projectId } : {})).id;
    await core.call("pipeline.run", { conversationId, pipelineId: p.id, task: task.trim() });
    app.setConversationId(conversationId);
    app.setView("chat");
    onDone();
  };
  return (
    <span className="pipeline-run">
      <input className="t3-input" aria-label={`Task for ${p.name}`} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Task" />
      <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!task.trim()} onClick={() => void run().catch((e: Error) => setError(e.message))}>Run in the open chat</button>
      {error && <span className="hint err" role="alert">{error}</span>}
    </span>
  );
}

export function PipelinesPanel({ agents }: { agents: AgentDescriptor[] }) {
  const core = useCore();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [editing, setEditing] = useState<Pipeline | "new" | undefined>();
  const [running, setRunning] = useState<string>();
  const load = useCallback(() => core.call("pipeline.list", {}).then(setPipelines).catch(() => {}), [core]);
  useEffect(() => {
    void load();
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
  }, [core, load]);
  const usable = usableAgents(agents);
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  return (
    <section className="hub2-panel" aria-label="Pipelines and the delegate model">
      <h2 className="t3-title">Pipelines</h2>
      <p className="t3-muted lead">A pipeline runs agents one after another: each step gets the task and the previous step's output. Run one from a chat with <span className="t3-data">/pipeline</span>, or here. Agents can run them with the Hub tool pipeline_run. Their changes go to the chat's change set for your review.</p>
      <DelegateModel accounts={accounts} />
      {pipelines.length === 0 && !editing && <p className="t3-muted">No pipelines yet.</p>}
      <ul className="pipeline-list">
        {pipelines.map((p) => (
          <li key={p.id} className="pipeline-item">
            {editing !== p ? (
              <>
                <div className="pipeline-head">
                  <b>{p.name}</b>
                  <span className="t3-faint t3-data">{p.steps.map((s) => name(s.agentId)).join(" → ")}</span>
                  <span className="grow" />
                  <button className="t3-btn t3-btn--sm" onClick={() => setRunning((x) => (x === p.id ? undefined : p.id))}>Run pipeline</button>
                  <button className="t3-icon-btn" title="Edit" onClick={() => setEditing(p)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
                  <button className="t3-icon-btn" title="Delete" onClick={() => void core.call("pipeline.delete", { id: p.id }).then(load)}><i className="codicon codicon-trash" aria-hidden="true" /></button>
                </div>
                {running === p.id && <RunHere p={p} onDone={() => setRunning(undefined)} />}
              </>
            ) : (
              <PipelineEditor initial={p} agents={usable} accounts={accounts} onSaved={() => (setEditing(undefined), void load())} onCancel={() => setEditing(undefined)} />
            )}
          </li>
        ))}
      </ul>
      {editing === "new" ? (
        <PipelineEditor initial={{ name: `Pipeline ${pipelines.length + 1}`, steps: usable.slice(0, 2).map((a) => newStep(a.id)) }} agents={usable} accounts={accounts} onSaved={() => (setEditing(undefined), void load())} onCancel={() => setEditing(undefined)} />
      ) : (
        <button className="t3-btn t3-btn--sm" disabled={!usable.length} onClick={() => setEditing("new")}><i className="codicon codicon-add" aria-hidden="true" /> New pipeline</button>
      )}
    </section>
  );
}
