import { WHERE_LABEL, looksLikeRerankModel, type KnowledgeBase, type KnowledgeModelRef, type KnowledgeSettings, type LocalModelStatus, type ModelInfo, type ProviderAccount, type ServerWhere } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { whereLabel } from "../i18n/labels";
import { useT } from "../i18n";
import { Info } from "./Sections";
import { FindServersButton, GoTo, Missing } from "./Fixes";

type Pick = { accountId: string; model: string } | null;

/** Where passages and the question go, for the rerank and helper models. Cloud and office servers are named. */
export function PassageWhere({ where, label }: { where: ServerWhere; label: string }) {
  const t = useT();
  if (where === "this-pc") return <p className="t3-muted hint">{t("ks.whereThisPc")}</p>;
  if (where === "lan") return <p className="hint kb-where">{t("ks.whereLan", { label })}</p>;
  return <p className="hint kb-where">{t("ks.whereCloud", { label })}</p>;
}

/** Account and model, from the provider's own list (a network call, only after the user picks the account). */
function ModelPick({ label, accounts, value, onChange, hint }: { label: string; accounts: ProviderAccount[]; value: Pick; onChange: (v: Pick) => void; hint?: (id: string) => boolean }) {
  const t = useT();
  const core = useCore();
  const [models, setModels] = useState<ModelInfo[]>();
  const [error, setError] = useState<string>();
  const accountId = value?.accountId ?? "";
  useEffect(() => {
    setModels(undefined);
    setError(undefined);
    if (!accountId) return;
    core.call("provider.models", { accountId }).then(setModels, (e: Error) => setError(e.message));
  }, [core, accountId]);
  const [likely, other] = useMemo(() => {
    const l = hint ? (models ?? []).filter((m) => hint(m.id)) : [];
    return [l, (models ?? []).filter((m) => !l.includes(m))];
  }, [models, hint]);
  const account = accounts.find((a) => a.id === accountId);
  return (
    <div className="kb-embed-pick">
      <div className="kb-embed-row">
        <label className="t3-field">
          <span className="t3-label">{t("ks.labelServer", { label })}</span>
          <select className="t3-select" value={accountId} onChange={(e) => onChange(e.target.value ? { accountId: e.target.value, model: "" } : null)}>
            <option value="">{t("common.none")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.label}{a.where ? ` (${whereLabel(a.where)})` : ""}</option>
            ))}
          </select>
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("ks.labelModel", { label })}</span>
          <select className="t3-select" value={value?.model ?? ""} disabled={!models?.length} onChange={(e) => onChange({ accountId, model: e.target.value })}>
            <option value="">{accountId && !models && !error ? t("ks.listing") : t("ks.choose")}</option>
            {likely.length > 0 && <optgroup label={t("ks.rerankByName")}>{likely.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</optgroup>}
            {other.length > 0 && <optgroup label={likely.length ? t("ks.otherModels") : t("models.models")}>{other.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</optgroup>}
          </select>
        </label>
      </div>
      {error && <p className="hint err">{error}</p>}
      {account && <PassageWhere where={account.where ?? "cloud"} label={account.label} />}
    </div>
  );
}

const toPick = (m: KnowledgeModelRef | null): Pick => (m ? { accountId: m.accountId, model: m.model } : null);

/** Rerank, score floors, query rewrite and the grounded default of one knowledge base. Saving calls nothing. */
export function SearchSettings({ kb, onChange }: { kb: KnowledgeBase; onChange: (kb: KnowledgeBase) => void }) {
  const t = useT();
  const core = useCore();
  const s = kb.settings;
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [mode, setMode] = useState<KnowledgeSettings["rerank"]["mode"]>(s.rerank.mode);
  const [rerankModel, setRerankModel] = useState<Pick>(toPick(s.rerank.model));
  const [helper, setHelper] = useState<Pick>(toPick(s.helper));
  const [topN, setTopN] = useState(String(s.rerank.topN));
  const [minScore, setMinScore] = useState(String(s.rerank.minScore));
  const [cutoff, setCutoff] = useState(String(s.vectorCutoff));
  const [glossary, setGlossary] = useState(s.rewrite.glossary);
  const [llm, setLlm] = useState(s.rewrite.llm);
  const [groundedDefault, setGroundedDefault] = useState(s.groundedDefault);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  // Installed rerank packs for the built-in reranker (LM20); unknown until the state call answers.
  const [rerankPacks, setRerankPacks] = useState<number>();
  const loadAccounts = useCallback(() => void core.call("providers.list", {}).then(setAccounts, () => setAccounts([])), [core]);
  useEffect(() => {
    loadAccounts();
    core.call("localModel.state", {}).then(
      (st) => setRerankPacks(st.packs.filter((x) => x.kind === "rerank" && x.state === "installed").length),
      () => setRerankPacks(0),
    );
  }, [core, loadAccounts]);
  // Rerank endpoints are on servers added by URL (llama.cpp, vLLM, TEI…); OpenAI and Ollama have none.
  const rerankAccounts = accounts.filter((a) => a.kind === "openai-compatible");
  const chatAccounts = accounts.filter((a) => a.kind !== "mock");
  const save = async () => {
    setError(undefined);
    setSaved(false);
    const num = (v: string, lo: number, hi: number, name: string) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(t("ks.between", { name, lo, hi }));
      return n;
    };
    try {
      const settings = {
        rerank: { mode, model: rerankModel?.model ? rerankModel : null, topN: Math.round(num(topN, 2, 50, t("ks.topN"))), minScore: num(minScore, 0, 1, t("ks.minScore")) },
        helper: helper?.model ? helper : null,
        vectorCutoff: num(cutoff, 0, 1, t("ks.cutoff")),
        rewrite: { glossary, llm },
        groundedDefault,
      };
      onChange(await core.call("knowledge.setSettings", { kbId: kb.id, settings }));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      <h2 className="t3-title section">{t("ks.title")}<Info text={t("ks.lead")} /></h2>
      <div className="kb-settings">
        <div className="t3-field">
          <span className="t3-label">{t("ks.rerank")}</span>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "off"} onChange={() => setMode("off")} /> {t("ks.rrOff")}</label>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "model"} onChange={() => setMode("model")} /> {t("ks.rrModel")}</label>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "llm"} onChange={() => setMode("llm")} /> {t("ks.rrLlm")}</label>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "builtin"} onChange={() => setMode("builtin")} /> {t("ks.rrBuiltin")}</label>
        </div>
        {mode === "model" && <ModelPick label={t("ks.rerank")} accounts={rerankAccounts} value={rerankModel} onChange={setRerankModel} hint={looksLikeRerankModel} />}
        {mode === "model" && rerankAccounts.length === 0 && <Missing text={t("ks.noServer")}><FindServersButton onAdded={loadAccounts} /><GoTo view="connections" section="providers" account="ollama">{t("fix.openConnections")}</GoTo></Missing>}
        {mode === "builtin" && rerankPacks === 0 && <Missing text={t("ks.noRerankPack")}><GoTo view="settings" section="local-model">{t("fix.installPack")}</GoTo></Missing>}
        {mode !== "off" && (
          <div className="kb-settings-row">
            <label className="t3-field">
              <span className="t3-label">{t("ks.topN")}</span>
              <input className="t3-input" type="number" min={2} max={50} value={topN} onChange={(e) => setTopN(e.target.value)} />
            </label>
            <label className="t3-field">
              <span className="t3-label">{t("ks.minScore")}</span>
              <input className="t3-input" type="number" min={0} max={1} step={0.05} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
            </label>
            <Info text={t("ks.minHint")} />
          </div>
        )}
        {mode === "off" && (
          <div className="kb-settings-row">
            <label className="t3-field">
              <span className="t3-label">{t("ks.cutoff")}</span>
              <input className="t3-input" type="number" min={0} max={1} step={0.05} value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
            </label>
            <Info text={t("ks.cutoffHint")} />
          </div>
        )}
        <div className="t3-field">
          <span className="t3-label">{t("ks.helperModel")}</span>
          <Info text={t("ks.helperHint")} />
        </div>
        <ModelPick label={t("ks.helper")} accounts={chatAccounts} value={helper} onChange={setHelper} />
        <div className="t3-field">
          <span className="t3-label">{t("ks.rewrite")}</span>
          <label className="kb-check"><input type="checkbox" checked={glossary} onChange={(e) => setGlossary(e.target.checked)} /> {t("ks.glossary")}</label>
          <label className="kb-check"><input type="checkbox" checked={llm} disabled={!helper?.model} onChange={(e) => setLlm(e.target.checked)} /> {t("ks.askHelper")}{helper?.model ? "" : ` ${t("ks.chooseHelper")}`}</label>
          <Info text={t("ks.atMost3")} />
        </div>
        <label className="kb-check"><input type="checkbox" checked={groundedDefault} onChange={(e) => setGroundedDefault(e.target.checked)} /> {t("ks.groundedDefault")}</label>
        {error && <p className="hint err">{error}</p>}
        <div className="perm-actions">
          <button className="t3-btn" onClick={() => void save()}>{t("ks.save")}</button>
          {saved && <span className="t3-muted hint" role="status">{t("common.saved")}</span>}
        </div>
      </div>
    </>
  );
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

/** The built-in local embedding model: pinned files, Install on click with progress. */
export function LocalModelInstall({ onReady }: { onReady?: (ready: boolean) => void }) {
  const t = useT();
  const core = useCore();
  const [st, setSt] = useState<LocalModelStatus>();
  const [error, setError] = useState<string>();
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const load = useCallback(() => core.call("knowledge.localModel", {}).then((s) => live.current && setSt(s), (e: Error) => live.current && setError(e.message)), [core]);
  useEffect(() => void load(), [load, st?.state]);
  useActiveInterval(() => void load(), 500, st?.state === "downloading");
  useEffect(() => onReady?.(st?.state === "installed"), [st?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="hint err">{error}</p>;
  if (!st) return <p className="t3-muted hint">{t("ks.checkingModel")}</p>;
  const pct = st.done !== undefined && st.bytes ? Math.round((st.done / st.bytes) * 100) : 0;
  return (
    <div className="kb-local">
      <p className="t3-muted hint">
        {t.rich("ks.localInfo", { model: <span className="t3-data">{st.model}</span>, repo: st.repo, commit: <span className="t3-data">{st.revision.slice(0, 10)}</span>, size: mb(st.bytes) })}
      </p>
      {st.state === "unavailable" && <p className="hint err">{st.detail}</p>}
      {st.state === "not-installed" && (
        <div className="perm-actions">
          <button className="t3-btn" onClick={() => void core.call("knowledge.installLocalModel", {}).then(setSt, (e: Error) => setError(e.message))}>{t("ks.installModel", { size: mb(st.bytes) })}</button>
          <span className="t3-faint hint">{t("ks.once")}</span>
        </div>
      )}
      {st.error && <p className="hint err">{st.error}</p>}
      {st.state === "downloading" && (
        <>
          <div className="t3-meter kb-embed-meter" role="progressbar" aria-label={t("aps.download")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <i style={{ width: `${pct}%`, ["--c" as string]: "var(--t3-running)" }} />
          </div>
          <p className="t3-muted hint">{t("ks.downloadingOf", { done: mb(st.done ?? 0), total: mb(st.bytes) })}</p>
        </>
      )}
      {st.state === "installed" && <p className="t3-muted hint"><span className="t3-status t3-status--ok">{t("settings.installed")}</span> {st.workerReady ? "" : st.detail}</p>}
    </div>
  );
}
