import { WHERE_LABEL, looksLikeRerankModel, type KnowledgeBase, type KnowledgeModelRef, type KnowledgeSettings, type LocalModelStatus, type ModelInfo, type ProviderAccount, type ServerWhere } from "@t3lab/protocol";
import { useEffect, useMemo, useState } from "react";
import { useCore } from "../core/useCore";

type Pick = { accountId: string; model: string } | null;

/** Where passages and the question go, for the rerank and helper models. Cloud and office servers are named. */
export function PassageWhere({ where, label }: { where: ServerWhere; label: string }) {
  if (where === "this-pc") return <p className="t3-muted hint">Runs on this PC. Passages and the question stay on this PC.</p>;
  if (where === "lan") return <p className="hint kb-where">Passages and the question are sent to {label} on the office network. They leave this PC.</p>;
  return <p className="hint kb-where">Passages and the question are sent to {label} on the internet. They leave this PC and the office.</p>;
}

/** Account and model, from the provider's own list (a network call, only after the user picks the account). */
function ModelPick({ label, accounts, value, onChange, hint }: { label: string; accounts: ProviderAccount[]; value: Pick; onChange: (v: Pick) => void; hint?: (id: string) => boolean }) {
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
          <span className="t3-label">{label} server</span>
          <select className="t3-select" value={accountId} onChange={(e) => onChange(e.target.value ? { accountId: e.target.value, model: "" } : null)}>
            <option value="">None</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.label}{a.where ? ` (${WHERE_LABEL[a.where]})` : ""}</option>
            ))}
          </select>
        </label>
        <label className="t3-field">
          <span className="t3-label">{label} model</span>
          <select className="t3-select" value={value?.model ?? ""} disabled={!models?.length} onChange={(e) => onChange({ accountId, model: e.target.value })}>
            <option value="">{accountId && !models && !error ? "Listing models…" : "Choose…"}</option>
            {likely.length > 0 && <optgroup label="Rerank models (by name)">{likely.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</optgroup>}
            {other.length > 0 && <optgroup label={likely.length ? "Other models" : "Models"}>{other.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</optgroup>}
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
  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts, () => setAccounts([]));
  }, [core]);
  // Rerank endpoints are on servers added by URL (llama.cpp, vLLM, TEI…); OpenAI and Ollama have none.
  const rerankAccounts = accounts.filter((a) => a.kind === "openai-compatible");
  const chatAccounts = accounts.filter((a) => a.kind !== "mock");
  const save = async () => {
    setError(undefined);
    setSaved(false);
    const num = (v: string, lo: number, hi: number, name: string) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be between ${lo} and ${hi}`);
      return n;
    };
    try {
      const settings = {
        rerank: { mode, model: rerankModel?.model ? rerankModel : null, topN: Math.round(num(topN, 2, 50, "Passages to rerank")), minScore: num(minScore, 0, 1, "Minimum relevance") },
        helper: helper?.model ? helper : null,
        vectorCutoff: num(cutoff, 0, 1, "Similarity cutoff"),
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
      <h2 className="t3-title section">Search settings</h2>
      <p className="t3-muted lead">How the agent's knowledge.search ranks passages for this knowledge base. Models are listed from each server; nothing is called until you search.</p>
      <div className="kb-settings">
        <div className="t3-field">
          <span className="t3-label">Rerank</span>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "off"} onChange={() => setMode("off")} /> Off. Passages keep the keyword and meaning order.</label>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "model"} onChange={() => setMode("model")} /> Rerank model on a server with a /rerank endpoint (llama.cpp, vLLM, TEI, Jina or Cohere style).</label>
          <label className="kb-radio"><input type="radio" name={`rr-${kb.id}`} checked={mode === "llm"} onChange={() => setMode("llm")} /> Chat model scores short passages in one request, in the background.</label>
        </div>
        {mode === "model" && <ModelPick label="Rerank" accounts={rerankAccounts} value={rerankModel} onChange={setRerankModel} hint={looksLikeRerankModel} />}
        {mode === "model" && rerankAccounts.length === 0 && <p className="t3-muted hint">No server added by address. Add your llama.cpp, vLLM or TEI server in Connections first.</p>}
        {mode !== "off" && (
          <div className="kb-settings-row">
            <label className="t3-field">
              <span className="t3-label">Passages to rerank</span>
              <input className="t3-input" type="number" min={2} max={50} value={topN} onChange={(e) => setTopN(e.target.value)} />
            </label>
            <label className="t3-field">
              <span className="t3-label">Minimum relevance</span>
              <input className="t3-input" type="number" min={0} max={1} step={0.05} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
            </label>
            <p className="t3-faint hint">Reranked passages below this score (0 to 1) are left out. The search result says how many.</p>
          </div>
        )}
        {mode === "off" && (
          <div className="kb-settings-row">
            <label className="t3-field">
              <span className="t3-label">Similarity cutoff</span>
              <input className="t3-input" type="number" min={0} max={1} step={0.05} value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
            </label>
            <p className="t3-faint hint">A passage found only by meaning is left out when its similarity is below this share of the best one. 0 keeps all.</p>
          </div>
        )}
        <div className="t3-field">
          <span className="t3-label">Helper chat model</span>
          <p className="t3-faint hint">Scores passages for the chat model rerank and writes one extra search query. It runs at background priority, after your chats.</p>
        </div>
        <ModelPick label="Helper" accounts={chatAccounts} value={helper} onChange={setHelper} />
        <div className="t3-field">
          <span className="t3-label">Query rewrite</span>
          <label className="kb-check"><input type="checkbox" checked={glossary} onChange={(e) => setGlossary(e.target.checked)} /> Glossary: expand PCCC, TCVN, QCVN and other abbreviations, add synonyms and a query without diacritics</label>
          <label className="kb-check"><input type="checkbox" checked={llm} disabled={!helper?.model} onChange={(e) => setLlm(e.target.checked)} /> Ask the helper chat model for one more query{helper?.model ? "" : " (choose a helper model first)"}</label>
          <p className="t3-faint hint">At most 3 queries: your question first. Edit knowledge-glossary.json in the data folder to add terms.</p>
        </div>
        <label className="kb-check"><input type="checkbox" checked={groundedDefault} onChange={(e) => setGroundedDefault(e.target.checked)} /> New chats in this project start with "Only from sources" on</label>
        {error && <p className="hint err">{error}</p>}
        <div className="perm-actions">
          <button className="t3-btn" onClick={() => void save()}>Save search settings</button>
          {saved && <span className="t3-muted hint" role="status">Saved.</span>}
        </div>
      </div>
    </>
  );
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

/** The built-in local embedding model: pinned files, Install on click with progress. */
export function LocalModelInstall({ onReady }: { onReady?: (ready: boolean) => void }) {
  const core = useCore();
  const [st, setSt] = useState<LocalModelStatus>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => core.call("knowledge.localModel", {}).then((s) => live && setSt(s), (e: Error) => live && setError(e.message));
    void load();
    const t = setInterval(() => st?.state === "downloading" && void load(), 500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [core, st?.state]);
  useEffect(() => onReady?.(st?.state === "installed"), [st?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="hint err">{error}</p>;
  if (!st) return <p className="t3-muted hint">Checking the built-in model…</p>;
  const pct = st.done !== undefined && st.bytes ? Math.round((st.done / st.bytes) * 100) : 0;
  return (
    <div className="kb-local">
      <p className="t3-muted hint">
        <span className="t3-data">{st.model}</span>, multilingual (Vietnamese and English), 384 dimensions. Files from huggingface.co/{st.repo} at commit <span className="t3-data">{st.revision.slice(0, 10)}</span>, {mb(st.bytes)}, checked by SHA-256. It runs in the knowledge worker on this PC; text never leaves it.
      </p>
      {st.state === "unavailable" && <p className="hint err">{st.detail}</p>}
      {st.state === "not-installed" && (
        <div className="perm-actions">
          <button className="t3-btn" onClick={() => void core.call("knowledge.installLocalModel", {}).then(setSt, (e: Error) => setError(e.message))}>Install model ({mb(st.bytes)})</button>
          <span className="t3-faint hint">Downloads from huggingface.co once, into the data folder.</span>
        </div>
      )}
      {st.error && <p className="hint err">{st.error}</p>}
      {st.state === "downloading" && (
        <>
          <div className="t3-meter kb-embed-meter" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <i style={{ width: `${pct}%`, ["--c" as string]: "var(--t3-running)" }} />
          </div>
          <p className="t3-muted hint">Downloading {mb(st.done ?? 0)} of {mb(st.bytes)}…</p>
        </>
      )}
      {st.state === "installed" && <p className="t3-muted hint"><span className="t3-status t3-status--ok">Installed</span> {st.workerReady ? "" : st.detail}</p>}
    </div>
  );
}
