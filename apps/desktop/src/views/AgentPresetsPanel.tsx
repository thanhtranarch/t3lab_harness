/**
 * Builder → Agents (roadmap v2 "agent wizard", docs/architecture.md 11 screen 15): named native
 * agents with their own model, instructions, tools and knowledge bases, made step by step:
 * model → instructions → tools → knowledge → test. The Core keeps them in agent-presets.json,
 * lists each one in agents.list (the chat's agent picker, the Hub, pipelines, the router) and
 * enforces the tool and knowledge lists; this form only edits them.
 */
import { AgentPresetSchema, ModelPoolSchema, presetAllowsTool, presetModelMode, type AgentPreset, type AgentPresetInput, type AgentPresetTestResult, type KnowledgeBase, type ModelInfo, type ModelPool, type Project, type ProviderAccount, type ReasoningLevel, type ToolInfo, type ToolServerInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { PoolPicker, useModelLists, type ModelLists } from "./AutoPool";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { SkeletonRows } from "./ViewSkeleton";
import { ViewEmpty } from "./ViewShell";
import { useT, type MessageKey } from "../i18n";

export type WizardStep = "model" | "instructions" | "tools" | "knowledge" | "test";
export const WIZARD_STEPS: readonly WizardStep[] = ["model", "instructions", "tools", "knowledge", "test"];
const STEP_LABEL: Record<WizardStep, MessageKey> = {
  model: "apreset.stepModel", instructions: "apreset.stepInstructions", tools: "apreset.stepTools", knowledge: "apreset.stepKnowledge", test: "apreset.stepTest",
};
const REASONING: Record<ReasoningLevel, MessageKey> = { off: "apreset.reasonOff", low: "apreset.reasonLow", medium: "apreset.reasonMedium", high: "apreset.reasonHigh" };

/** The form's draft: a preset as the Core takes it, with every list filled in. */
export type Draft = Required<Pick<AgentPresetInput, "name" | "description" | "reasoning" | "instructions">> & {
  id?: string;
  /** Auto (the default for a new agent): a model of the pool per message. Fixed: accountId + model. */
  modelMode: "auto" | "fixed";
  accountId: string;
  model: string;
  pool: ModelPool;
  tools: { mode: "all" | "only"; servers: string[]; tools: string[]; readOnly: boolean };
  knowledge: { mode: "all" | "only"; kbIds: string[] };
  maxSteps?: number;
};

export const emptyDraft = (accountId = ""): Draft => ({
  name: "", description: "", modelMode: "auto", accountId, model: "", pool: ModelPoolSchema.parse({}), reasoning: "off", instructions: "",
  tools: { mode: "all", servers: [], tools: [], readOnly: false }, knowledge: { mode: "all", kbIds: [] },
});

export const draftOf = (p: AgentPreset): Draft => ({
  id: p.id, name: p.name, description: p.description, modelMode: presetModelMode(p), accountId: p.accountId ?? "", model: p.model ?? "", pool: p.pool ?? ModelPoolSchema.parse({}), reasoning: p.reasoning, instructions: p.instructions,
  tools: { ...p.tools, servers: [...p.tools.servers], tools: [...p.tools.tools] }, knowledge: { mode: p.knowledge.mode, kbIds: [...p.knowledge.kbIds] },
  ...(p.maxSteps ? { maxSteps: p.maxSteps } : {}),
});

const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

/**
 * The provider account and model pickers (Builder → Agents, Builder → Disciplines). The models are
 * the account's live list (provider.models), never a list in the code.
 */
export function AccountModelFields({ accountId, model, accounts, models, modelsError, onAccount, onModel }: {
  accountId: string;
  model: string;
  accounts: ProviderAccount[];
  models: ModelInfo[] | undefined;
  modelsError?: string;
  onAccount: (accountId: string) => void;
  onModel: (model: string) => void;
}) {
  const t = useT();
  return (
    <>
      <label className="t3-field">
        <span className="t3-label">{t("apreset.provider")}</span>
        <select className="t3-select" value={accountId} onChange={(e) => onAccount(e.target.value)}>
          <option value="">{t("apreset.chooseProvider")}</option>
          {!accounts.some((a) => a.id === accountId) && accountId && <option value={accountId} disabled>{accountId}</option>}
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("apreset.model")}</span>
        {/* Models always come from the provider at run time, never from a list in the code. */}
        <select className="t3-select" value={model} disabled={!accountId || !models?.length} onChange={(e) => onModel(e.target.value)}>
          <option value="">{!accountId ? t("apreset.chooseProvider") : modelsError ? t("chat.notReachable") : !models ? t("chat.loadingModels") : models.length ? t("apreset.chooseModel") : t("apreset.noModels")}</option>
          {model && models && !models.some((m) => m.id === model) && <option value={model}>{model}</option>}
          {models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
      </label>
    </>
  );
}

/** The live model list of one provider account; nothing is asked while `accountId` is empty or `enabled` is false. */
export function useProviderModels(accountId: string, enabled = true): { models: ModelInfo[] | undefined; error?: string } {
  const core = useCore();
  const [models, setModels] = useState<ModelInfo[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setModels(undefined);
    setError(undefined);
    if (!accountId || !enabled) return;
    let current = true;
    core.call("provider.models", { accountId }).then((m) => { if (current) setModels(m); }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [core, accountId, enabled]);
  return { models, ...(error ? { error } : {}) };
}

/** Step 1: name, description, provider account, a model from that provider's live list, reasoning. */
export function ModelStep({ draft, set, accounts, models, modelsError, lists = {} }: { draft: Draft; set: (p: Partial<Draft>) => void; accounts: ProviderAccount[]; models: ModelInfo[] | undefined; modelsError?: string; lists?: ModelLists }) {
  const t = useT();
  const reasoningField = (
    <label className="t3-field">
      <span className="t3-label">{t("apreset.reasoning")}</span>
      <select className="t3-select" value={draft.reasoning} onChange={(e) => set({ reasoning: e.target.value as ReasoningLevel })}>
        {(Object.keys(REASONING) as ReasoningLevel[]).map((r) => <option key={r} value={r}>{t(REASONING[r])}</option>)}
      </select>
    </label>
  );
  return (
    <div className="preset-step">
      <label className="t3-field">
        <span className="t3-label">{t("apreset.name")}</span>
        <input className="t3-input" maxLength={60} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("apreset.description")}</span>
        <input className="t3-input" maxLength={300} value={draft.description} placeholder={t("apreset.descriptionPh")} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <fieldset className="preset-choice">
        <legend className="t3-label">{t("auto.modelMode")}</legend>
        <label><input type="radio" name="preset-model-mode" checked={draft.modelMode === "auto"} onChange={() => set({ modelMode: "auto" })} /> {t("auto.modeAuto")}</label>
        <label><input type="radio" name="preset-model-mode" checked={draft.modelMode === "fixed"} onChange={() => set({ modelMode: "fixed" })} /> {t("auto.modeFixed")}</label>
      </fieldset>
      {draft.modelMode === "auto" ? (
        <>
          <p className="t3-faint hint">{t("auto.modeAutoHint")}</p>
          <PoolPicker pool={draft.pool} set={(pool) => set({ pool })} accounts={accounts} lists={lists} name="preset-pool" />
          <div className="preset-narrow">{reasoningField}</div>
        </>
      ) : (
      <>
      <div className="preset-row">
        <AccountModelFields accountId={draft.accountId} model={draft.model} accounts={accounts} models={models} {...(modelsError ? { modelsError } : {})}
          onAccount={(accountId) => set({ accountId, model: "" })} onModel={(model) => set({ model })} />
        {reasoningField}
      </div>
      {modelsError && <p className="hint err" role="alert">{modelsError}</p>}
      <p className="t3-faint hint">{t("apreset.fixedNote")}</p>
      </>
      )}
    </div>
  );
}

/** Step 2: harness instructions and the turn limit override. */
export function InstructionsStep({ draft, set, baseMaxSteps }: { draft: Draft; set: (p: Partial<Draft>) => void; baseMaxSteps?: number }) {
  const t = useT();
  return (
    <div className="preset-step">
      <label className="t3-field">
        <span className="t3-label">{t("apreset.instructions")}</span>
        <textarea className="t3-textarea" rows={8} maxLength={20_000} value={draft.instructions} placeholder={t("apreset.instructionsPh")} onChange={(e) => set({ instructions: e.target.value })} />
      </label>
      <p className="t3-faint hint">{t("apreset.instructionsHint")}</p>
      <label className="t3-field preset-narrow">
        <span className="t3-label">{t("apreset.maxSteps")}</span>
        <input className="t3-input t3-data" type="number" min={1} max={64} value={draft.maxSteps ?? ""} onChange={(e) => set({ maxSteps: e.target.value ? Math.min(64, Math.max(1, Math.floor(Number(e.target.value)) || 1)) : undefined })} />
      </label>
      <p className="t3-faint hint">{baseMaxSteps ? t("apreset.maxStepsHint", { n: baseMaxSteps }) : t("apreset.maxStepsHintNone")}</p>
    </div>
  );
}

/** Step 3: every harness tool, or the servers and single tools picked here; reads only on top. */
export function ToolsStep({ draft, set, tools, servers }: { draft: Draft; set: (p: Partial<Draft>) => void; tools: ToolInfo[]; servers: ToolServerInfo[] }) {
  const t = useT();
  const sel = draft.tools;
  const put = (p: Partial<Draft["tools"]>) => set({ tools: { ...sel, ...p } });
  const ids = [...new Set([...servers.map((s) => s.id), ...tools.map((x) => x.server)])];
  const label = (id: string) => servers.find((s) => s.id === id)?.label ?? id;
  const allowed = tools.filter((x) => presetAllowsTool(sel, x)).length;
  return (
    <div className="preset-step">
      <fieldset className="preset-choice">
        <label><input type="radio" name="preset-tools" checked={sel.mode === "all"} onChange={() => put({ mode: "all" })} /> {t("apreset.toolsAll")}</label>
        <label><input type="radio" name="preset-tools" checked={sel.mode === "only"} onChange={() => put({ mode: "only" })} /> {t("apreset.toolsOnly")}</label>
        <label><input type="checkbox" checked={sel.readOnly} onChange={(e) => put({ readOnly: e.target.checked })} /> {t("apreset.readOnly")}</label>
      </fieldset>
      <p className="t3-faint hint">{t("apreset.toolsHint")} <span className="t3-data">{t("apreset.allowedCount", { n: allowed, total: tools.length })}</span></p>
      {sel.mode === "only" && (
        ids.length === 0 ? <p className="t3-muted">{t("apreset.noTools")}</p> : (
          <ul className="preset-servers">
            {ids.map((s) => {
              const whole = sel.servers.includes(s);
              const own = tools.filter((x) => x.server === s);
              return (
                <li key={s} className="pipeline-item">
                  <label className="preset-server">
                    <input type="checkbox" checked={whole} onChange={() => put({ servers: toggle(sel.servers, s) })} />
                    <b>{t("apreset.allOfServer", { server: label(s) })}</b>
                    <span className="t3-faint t3-data">{t("apreset.toolsOf", { n: own.length })}</span>
                  </label>
                  {!whole && own.length > 0 && (
                    <div className="preset-tools">
                      {own.map((x) => (
                        <label key={x.id} title={x.description}>
                          <input type="checkbox" checked={sel.tools.includes(x.id)} onChange={() => put({ tools: toggle(sel.tools, x.id) })} />
                          <span className="t3-data">{x.name}</span>
                          {x.risk !== "read" && <span className="t3-tag tag-write">{x.risk}</span>}
                        </label>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}
    </div>
  );
}

/** Step 4: every knowledge base of the chat's project, or the bases picked here (in any project). */
export function KnowledgeStep({ draft, set, projects, projectId, onProject, bases }: { draft: Draft; set: (p: Partial<Draft>) => void; projects: Project[]; projectId: string; onProject: (id: string) => void; bases: KnowledgeBase[] | undefined }) {
  const t = useT();
  const k = draft.knowledge;
  const put = (p: Partial<Draft["knowledge"]>) => set({ knowledge: { ...k, ...p } });
  return (
    <div className="preset-step">
      <fieldset className="preset-choice">
        <label><input type="radio" name="preset-kb" checked={k.mode === "all"} onChange={() => put({ mode: "all" })} /> {t("apreset.knowledgeAll")}</label>
        <label><input type="radio" name="preset-kb" checked={k.mode === "only"} onChange={() => put({ mode: "only" })} /> {t("apreset.knowledgeOnly")}</label>
      </fieldset>
      <p className="t3-faint hint">{t("apreset.knowledgeHint")}</p>
      {k.mode === "only" && (
        <>
          <label className="t3-field preset-narrow">
            <span className="t3-label">{t("apreset.project")}</span>
            <select className="t3-select" value={projectId} onChange={(e) => onProject(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {!bases ? <p role="status">{t("common.loading")}</p> : bases.length === 0 ? <p className="t3-muted">{t("apreset.noBases")}</p> : (
            <div className="preset-tools">
              {bases.map((b) => (
                <label key={b.id}>
                  <input type="checkbox" checked={k.kbIds.includes(b.id)} onChange={() => put({ kbIds: toggle(k.kbIds, b.id) })} />
                  {b.name}
                </label>
              ))}
            </div>
          )}
          <p className="t3-faint t3-data hint">{t("apreset.basesPicked", { n: k.kbIds.length })}</p>
        </>
      )}
    </div>
  );
}

/** Step 5: one sample message in a new chat (reads only), with the answer and the tools used. */
export function TestResult({ r, onOpen }: { r: AgentPresetTestResult; onOpen?: () => void }) {
  const t = useT();
  const status: Record<AgentPresetTestResult["status"], MessageKey> = { finished: "apreset.statusFinished", failed: "apreset.statusFailed", cancelled: "apreset.statusCancelled" };
  return (
    <div className="t3-card preset-result">
      <span className={`t3-status ${r.status === "finished" ? "t3-status--ok" : "t3-status--warn"}`}>{t(status[r.status])}</span>
      {r.error && <p className="hint err">{r.error}</p>}
      <span className="t3-label">{t("apreset.answer")}</span>
      <p className="preset-answer">{r.answer || "—"}</p>
      <span className="t3-label">{t("apreset.toolsUsed")}</span>
      <p className="t3-data">{r.toolsUsed.length ? r.toolsUsed.join(", ") : t("apreset.noToolsUsed")}</p>
      {onOpen && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onOpen}>{t("apreset.openChat")}</button>}
    </div>
  );
}

function TestStep({ id, projects }: { id: string | undefined; projects: Project[] }) {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState(app.projectId || "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AgentPresetTestResult>();
  const [error, setError] = useState<string>();
  if (!id) return <p className="t3-muted">{t("apreset.needSave")}</p>;
  const run = () => {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    core.call("agentPresets.test", { id, text: text.trim(), ...(projectId ? { projectId } : {}) }).then(setResult, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="preset-step">
      <p className="t3-muted">{t("apreset.testLead")}</p>
      <label className="t3-field preset-narrow">
        <span className="t3-label">{t("apreset.testProject")}</span>
        <select className="t3-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t("apreset.noProject")}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("apreset.sample")}</span>
        <textarea className="t3-textarea" rows={2} maxLength={4000} value={text} placeholder={t("apreset.samplePh")} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !text.trim()} onClick={run}>{busy ? t("apreset.running") : t("apreset.run")}</button>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      {result && <TestResult r={result} onOpen={() => { if (projectId) app.setProjectId(projectId); app.setConversationId(result.conversationId); app.setView("chat"); }} />}
    </div>
  );
}

/** The step list above the form; a step can be opened directly once the model is chosen. */
export function WizardSteps({ step, onStep, canLeaveModel }: { step: WizardStep; onStep: (s: WizardStep) => void; canLeaveModel: boolean }) {
  const t = useT();
  return (
    <ol className="preset-steps" aria-label={t("apreset.stepsAria")}>
      {WIZARD_STEPS.map((s, i) => (
        <li key={s}>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-current={s === step ? "step" : undefined} disabled={s !== "model" && !canLeaveModel} onClick={() => onStep(s)}>
            <span className="t3-data">{i + 1}</span> {t(STEP_LABEL[s])}
          </button>
        </li>
      ))}
    </ol>
  );
}

export function Wizard({ initial, accounts, onSaved, onClose }: { initial: Draft; accounts: ProviderAccount[]; onSaved: (p: AgentPreset) => void; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const [draft, setDraft] = useState<Draft>(initial);
  const [step, setStep] = useState<WizardStep>("model");
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [servers, setServers] = useState<ToolServerInfo[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [kbProject, setKbProject] = useState(app.projectId || "");
  const [bases, setBases] = useState<KnowledgeBase[]>();
  const [baseMaxSteps, setBaseMaxSteps] = useState<number>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<Draft>) => { setDraft((d) => ({ ...d, ...p })); setStatus(undefined); };

  useEffect(() => {
    core.call("tools.list", {}).then(setTools).catch(() => {});
    core.call("tools.servers", {}).then(setServers).catch(() => {});
    core.call("project.list", {}).then((ps) => { setProjects(ps); setKbProject((cur) => cur || app.projectId || ps[0]?.id || ""); }).catch(() => {});
    core.call("improve.profile", {}).then((r) => setBaseMaxSteps(r.current?.profile.maxSteps)).catch(() => {});
  }, [core]);
  const { models, error: modelsError } = useProviderModels(draft.accountId, draft.modelMode === "fixed");
  const lists = useModelLists(accounts, draft.modelMode === "auto");
  useEffect(() => {
    setBases(undefined);
    if (!kbProject) return setBases([]);
    let current = true;
    core.call("knowledge.list", { projectId: kbProject }).then((b) => { if (current) setBases(b); }, () => { if (current) setBases([]); });
    return () => { current = false; };
  }, [core, kbProject]);

  const modelOk = !!draft.name.trim() && (draft.modelMode === "auto" ? draft.pool.models.length > 0 : !!draft.accountId && !!draft.model);
  const at = WIZARD_STEPS.indexOf(step);
  const save = async () => {
    setError(undefined);
    if (!draft.name.trim()) return setError(t("apreset.needName"));
    if (draft.modelMode === "fixed" && (!draft.accountId || !draft.model)) return setError(t("apreset.needModel"));
    if (draft.modelMode === "auto" && !draft.pool.models.length) return setError(t("auto.needPool"));
    const { accountId, model, pool, ...rest } = draft;
    const input = draft.modelMode === "auto" ? { ...rest, pool } : { ...rest, accountId, model };
    const parsed = AgentPresetSchema.safeParse({ ...input, name: draft.name.trim(), description: draft.description.trim() });
    if (!parsed.success) return setError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    setSaving(true);
    try {
      const r = await core.call("agentPresets.save", { preset: parsed.data });
      setDraft(draftOf(r.preset));
      setStatus(t("apreset.saved"));
      onSaved(r.preset);
      if (step !== "test") setStep("test");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="t3-card preset-wizard">
      <WizardSteps step={step} onStep={setStep} canLeaveModel={modelOk} />
      {step === "model" && <ModelStep draft={draft} set={set} accounts={accounts} models={models} lists={lists} {...(modelsError ? { modelsError } : {})} />}
      {step === "instructions" && <InstructionsStep draft={draft} set={set} {...(baseMaxSteps ? { baseMaxSteps } : {})} />}
      {step === "tools" && <ToolsStep draft={draft} set={set} tools={tools} servers={servers} />}
      {step === "knowledge" && <KnowledgeStep draft={draft} set={set} projects={projects} projectId={kbProject} onProject={setKbProject} bases={bases} />}
      {step === "test" && <TestStep id={draft.id} projects={projects} />}
      {error && <p className="hint err" role="alert">{error}</p>}
      {status && <p className="t3-faint hint" role="status">{status}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={at === 0} onClick={() => setStep(WIZARD_STEPS[at - 1]!)}>{t("apreset.back")}</button>
        <button className="t3-btn t3-btn--sm" disabled={at === WIZARD_STEPS.length - 1 || !modelOk} onClick={() => setStep(WIZARD_STEPS[at + 1]!)}>{t("apreset.next")}</button>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={saving || !modelOk} onClick={() => void save()}>{t("apreset.saveAgent")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose} disabled={saving}>{t("common.close")}</button>
      </div>
    </div>
  );
}

/** One line on what a preset may use, for the list. */
export function PresetSummary({ p, account }: { p: AgentPreset; account?: string }) {
  const t = useT();
  const tools = p.tools.mode === "all" ? t("apreset.sumAllTools") : t("apreset.sumSomeTools", { n: p.tools.servers.length + p.tools.tools.length });
  const kb = p.knowledge.mode === "all" ? t("apreset.sumAllKb") : t("apreset.sumSomeKb", { n: p.knowledge.kbIds.length });
  return (
    <span className="t3-faint t3-data">
      {presetModelMode(p) === "auto" ? t("auto.presetSummary", { count: p.pool?.models.length ?? 0 }) : `${p.model ?? ""}${account ? ` · ${account}` : ""}`} · {tools}{p.tools.readOnly ? ` (${t("apreset.sumReadOnly")})` : ""} · {kb}
    </span>
  );
}

/** What a preset may use, as small tags for the list row: the model, then tools and knowledge. */
function PresetTags({ p, account }: { p: AgentPreset; account?: string }) {
  const t = useT();
  const auto = presetModelMode(p) === "auto";
  const tools = p.tools.mode === "all" ? t("apreset.sumAllTools") : t("apreset.sumSomeTools", { n: p.tools.servers.length + p.tools.tools.length });
  const kb = p.knowledge.mode === "all" ? t("apreset.sumAllKb") : t("apreset.sumSomeKb", { n: p.knowledge.kbIds.length });
  return (
    <span className="preset-tags">
      {(auto || p.model) && <span className="t3-tag t3-data" title={account}>{auto ? t("auto.presetSummary", { count: p.pool?.models.length ?? 0 }) : p.model}</span>}
      <span className="t3-tag" title={tools}><i className="codicon codicon-tools" aria-hidden="true" /> {tools}{p.tools.readOnly && <i className="codicon codicon-lock" aria-label={t("apreset.sumReadOnly")} title={t("apreset.sumReadOnly")} />}</span>
      <span className="t3-tag" title={kb}><i className="codicon codicon-book" aria-hidden="true" /> {kb}</span>
    </span>
  );
}

const NO_ACCOUNTS: ProviderAccount[] = [];

export function AgentPresetsPanel() {
  const t = useT();
  const core = useCore();
  // The last known lists at once (read at start), asked again in the background.
  const list = useCoreData("agentPresets.list", {});
  const presets = list.data;
  const accounts = useCoreData("providers.list", {}).data ?? NO_ACCOUNTS;
  const [editing, setEditing] = useState<Draft>();
  const [actionError, setError] = useState<string>();
  const error = actionError ?? list.error;
  const refreshList = list.refresh;
  const load = useCallback(() => refreshList(), [refreshList]);
  const accountLabel = (id: string | undefined) => accounts.find((a) => a.id === id)?.label;
  return (
    <section className="hub2-panel" aria-label={t("apreset.title")}>
      {error && <p className="hint err" role="alert">{error}</p>}
      {!presets ? !error && <SkeletonRows rows={2} /> : presets.length === 0 && !editing && (
        <ViewEmpty>
          <i className="codicon codicon-hubot" aria-hidden="true" />
          <p>{t("apreset.none")}</p>
        </ViewEmpty>
      )}
      <ul className="pipeline-list preset-list">
        {presets?.map((p) => (
          <li key={p.id} className="pipeline-item preset-item">
            <div className="pipeline-head">
              <i className="codicon codicon-hubot preset-icon" aria-hidden="true" />
              <b>{p.name}</b>
              <PresetTags p={p} {...(accountLabel(p.accountId) ? { account: accountLabel(p.accountId)! } : {})} />
              <span className="grow" />
              <button className="t3-icon-btn" title={t("apreset.editAgent", { name: p.name })} disabled={!!editing} onClick={() => setEditing(draftOf(p))}><i className="codicon codicon-edit" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title={t("apreset.removeAgent", { name: p.name })} disabled={!!editing} onClick={() => {
                setError(undefined);
                void core.call("agentPresets.remove", { id: p.id }).then(load, (e: Error) => setError(e.message));
              }}><i className="codicon codicon-trash" aria-hidden="true" /></button>
            </div>
            {p.description && <span className="t3-muted preset-desc">{p.description}</span>}
          </li>
        ))}
      </ul>
      {editing ? (
        <Wizard key={editing.id ?? "new"} initial={editing} accounts={accounts} onSaved={() => void load()} onClose={() => setEditing(undefined)} />
      ) : (
        <div><button className="t3-btn t3-btn--sm" onClick={() => setEditing(emptyDraft(accounts[0]?.id))}><i className="codicon codicon-add" aria-hidden="true" /> {t("apreset.newAgent")}</button></div>
      )}
    </section>
  );
}
