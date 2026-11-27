import {
  EMBEDDING_PROVIDER_KINDS,
  LOCAL_EMBEDDING_ACCOUNT,
  WHERE_LABEL,
  looksLikeEmbeddingModel,
  type KnowledgeBase,
  type KnowledgeChunkPage,
  type KnowledgeDocument,
  type KnowledgeEmbedding,
  type ModelInfo,
  type ProviderAccount,
  type ServerWhere,
} from "@t3lab/protocol";
import { useEffect, useMemo, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { LocalModelInstall } from "./KnowledgeSettings";

/** The built-in model (multilingual-e5-small in the Python worker) shows as one more "server". */
const BUILTIN: ProviderAccount = { id: LOCAL_EMBEDDING_ACCOUNT, kind: "openai-compatible", label: "On this PC (built-in)", credential: "local", where: "this-pc" };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Says where chunk text and queries go. Cloud and office servers are named, so the user knows text leaves this PC. */
export function WhereNote({ where, label, baseUrl }: { where: ServerWhere; label: string; baseUrl?: string | undefined }) {
  const host = (() => {
    try {
      return baseUrl ? new URL(baseUrl).host : "";
    } catch {
      return "";
    }
  })();
  const at = host ? ` (${host})` : "";
  if (where === "this-pc") return <p className="t3-muted hint">Runs on this PC{at}. Chunk text and search queries stay on this PC.</p>;
  if (where === "lan") return <p className="hint kb-where">Chunk text and search queries are sent to {label}{at} on the office network. They leave this PC.</p>;
  return <p className="hint kb-where">Chunk text and search queries are sent to {label}{at} on the internet. They leave this PC and the office.</p>;
}

/** Choose a provider account and one of its models for embeddings. Listing models calls the provider. */
export function EmbeddingPicker({ current, onPick, onSelect, onCancel, pickLabel }: {
  current?: KnowledgeEmbedding | null;
  /** With a button: called when the user presses it. */
  onPick?: (e: { accountId: string; model: string }) => void;
  /** Without a button: called whenever the choice changes. */
  onSelect?: (e: { accountId: string; model: string } | undefined) => void;
  onCancel?: () => void;
  pickLabel?: string;
}) {
  const core = useCore();
  const [accounts, setAccounts] = useState<ProviderAccount[]>();
  const [accountId, setAccountId] = useState(current?.accountId ?? "");
  const [models, setModels] = useState<ModelInfo[]>();
  const [model, setModel] = useState(current?.model ?? "");
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    core.call("providers.list", {}).then((a) => setAccounts([BUILTIN, ...a.filter((x) => EMBEDDING_PROVIDER_KINDS.includes(x.kind))]), () => setAccounts([BUILTIN]));
  }, [core]);
  const account = accounts?.find((a) => a.id === accountId);
  const builtin = accountId === LOCAL_EMBEDDING_ACCOUNT;
  /** The built-in model can be chosen once its files are installed. */
  const [localReady, setLocalReady] = useState(false);
  // Models are listed only after the user picked an account (that is the network call).
  useEffect(() => {
    if (!accountId) return;
    setModels(undefined);
    setError(undefined);
    setLoading(true);
    core.call("knowledge.embeddingModels", { accountId }).then(
      (m) => {
        setModels(m);
        setLoading(false);
        setModel((cur) => (m.some((x) => x.id === cur) ? cur : (m.find((x) => looksLikeEmbeddingModel(x.id))?.id ?? "")));
      },
      (e: Error) => {
        setError(e.message);
        setLoading(false);
      },
    );
  }, [core, accountId]);
  const [likely, other] = useMemo(() => {
    const l = (models ?? []).filter((m) => looksLikeEmbeddingModel(m.id));
    return [l, (models ?? []).filter((m) => !l.includes(m))];
  }, [models]);
  const changing = current && (current.accountId !== accountId || current.model !== model);
  useEffect(() => {
    onSelect?.(accountId && model && models?.some((m) => m.id === model) && (!builtin || localReady) ? { accountId, model } : undefined);
  }, [accountId, model, models, localReady]);
  return (
    <div className="kb-embed-pick">
      <div className="kb-embed-row">
        <label className="t3-field">
          <span className="t3-label">Model server</span>
          <select className="t3-select" aria-label="Model server for embeddings" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Choose…</option>
            {accounts?.map((a) => (
              <option key={a.id} value={a.id}>{a.label}{a.where && a.id !== LOCAL_EMBEDDING_ACCOUNT ? ` (${WHERE_LABEL[a.where]})` : ""}</option>
            ))}
          </select>
        </label>
        <label className="t3-field">
          <span className="t3-label">Embedding model</span>
          <select className="t3-select" aria-label="Embedding model" value={model} disabled={!models?.length} onChange={(e) => setModel(e.target.value)}>
            <option value="">{loading ? "Listing models…" : "Choose…"}</option>
            {likely.length > 0 && (
              <optgroup label="Embedding models (by name)">
                {likely.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
              </optgroup>
            )}
            {other.length > 0 && (
              <optgroup label="Other models">
                {other.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
              </optgroup>
            )}
          </select>
        </label>
      </div>
      {accounts?.length === 0 && <p className="t3-muted hint">No model server that can embed. Add Ollama, LM Studio or another OpenAI-compatible server in Connections, or set an OpenAI or Gemini key.</p>}
      {error && <p className="hint err">{error}</p>}
      {models?.length === 0 && <p className="t3-muted hint">The server lists no models. Load or pull an embedding model on it, then choose the server again.</p>}
      {builtin && <LocalModelInstall onReady={setLocalReady} />}
      {account && <WhereNote where={account.where ?? "cloud"} label={account.label} baseUrl={account.baseUrl} />}
      {changing && <p className="t3-muted hint">A different model makes new vectors for every chunk. The old vectors are deleted.</p>}
      {onPick && <div className="perm-actions">
        <button className="t3-btn" disabled={!accountId || !model || (builtin && !localReady) || (current ? !changing : false)} onClick={() => onPick({ accountId, model })}>{pickLabel}</button>
        {onCancel && <button className="t3-btn t3-btn--ghost" onClick={onCancel}>Cancel</button>}
      </div>}
    </div>
  );
}

/** Embedding model of a knowledge base, progress, and the buttons to choose, change or remove it. */
export function EmbeddingSection({ kb, onChange }: { kb: KnowledgeBase; onChange: (kb: KnowledgeBase) => void }) {
  const core = useCore();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string>();
  const [account, setAccount] = useState<ProviderAccount>();
  const e = kb.embedding;
  useEffect(() => {
    if (!e) return;
    core.call("providers.list", {}).then((a) => setAccount(a.find((x) => x.id === e.accountId)), () => {});
  }, [core, e]);
  const docs = kb.documents.filter((d) => d.indexedAt);
  const chunks = docs.reduce((n, d) => n + d.chunks, 0);
  const embedded = docs.reduce((n, d) => n + d.embedded, 0);
  const running = kb.documents.some((d) => d.status === "embedding");
  const failed = kb.documents.filter((d) => d.embedError);
  const act = async (fn: () => Promise<KnowledgeBase>) => {
    setError(undefined);
    try {
      onChange(await fn());
      setPicking(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <>
      <h2 className="t3-title section">Search by meaning</h2>
      {!e ? (
        <p className="t3-muted lead">Keyword search only. Choose an embedding model to also find passages by meaning (hybrid search). Nothing is sent anywhere until you choose a model.</p>
      ) : (
        <>
          <dl className="kb-embed-facts">
            <dt className="t3-label">Model</dt>
            <dd className="t3-data">{e.model}</dd>
            <dt className="t3-label">Server</dt>
            <dd>{e.label} ({WHERE_LABEL[e.where]})</dd>
            <dt className="t3-label">Vectors</dt>
            <dd className="t3-data">
              {embedded} of {chunks} chunks{e.dims ? `, ${e.dims} dimensions` : ""}
            </dd>
          </dl>
          {chunks > 0 && (
            <div className="t3-meter kb-embed-meter" role="progressbar" aria-label="Chunks with vectors" aria-valuemin={0} aria-valuemax={chunks} aria-valuenow={embedded}>
              <i style={{ width: `${Math.round((embedded / chunks) * 100)}%`, ["--c" as string]: "var(--t3-running)" }} />
            </div>
          )}
          <WhereNote where={e.where} label={e.label} baseUrl={account?.baseUrl} />
          {running && <p className="t3-muted hint">Embedding {plural(kb.documents.filter((d) => d.status === "embedding").length, "document")}…</p>}
          {failed.length > 0 && !running && <p className="hint err">Embedding failed for {plural(failed.length, "document")}: {failed[0]!.embedError} These documents are still found by keyword.</p>}
        </>
      )}
      {error && <p className="hint err">{error}</p>}
      <div className="kb-actions">
        {!picking && <button className="t3-btn" onClick={() => setPicking(true)}>{e ? "Change model" : "Choose embedding model"}</button>}
        {e && !running && embedded < chunks && (
          <button className="t3-btn" title="Make vectors for chunks that have none" onClick={() => void act(() => core.call("knowledge.embed", { kbId: kb.id }))}>Embed {plural(chunks - embedded, "chunk")}</button>
        )}
        {e && !picking && <button className="t3-btn t3-btn--ghost" title="Delete the vectors; keyword search stays" onClick={() => void act(() => core.call("knowledge.setEmbedding", { kbId: kb.id, embedding: null }))}>Use keyword search only</button>}
      </div>
      {picking && (
        <section className="t3-card kb-picker" aria-label="Choose an embedding model">
          <EmbeddingPicker current={e} pickLabel={e ? "Change and embed again" : "Use model and embed"} onCancel={() => setPicking(false)} onPick={(emb) => void act(() => core.call("knowledge.setEmbedding", { kbId: kb.id, embedding: emb }))} />
        </section>
      )}
    </>
  );
}

const PAGE = 50;

/** Chunk table of one document (8.4): page or line, section, tokens, vector, text; with filters. */
export function ChunkTable({ kb, doc, onClose }: { kb: KnowledgeBase; doc: KnowledgeDocument; onClose: () => void }) {
  const core = useCore();
  const { openDrawing } = useAppState();
  const [text, setText] = useState("");
  const [page, setPage] = useState("");
  const [vec, setVec] = useState<"" | "yes" | "no">("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<KnowledgeChunkPage>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<number>();
  const pageNo = /^\d+$/.test(page.trim()) ? Number(page.trim()) : undefined;
  // Refresh when the document's vectors change (embedding runs in the background).
  useEffect(() => {
    const t = setTimeout(() => {
      core
        .call("knowledge.chunks", { kbId: kb.id, documentId: doc.id, offset, limit: PAGE, ...(text.trim() ? { text: text.trim() } : {}), ...(pageNo ? { page: pageNo } : {}), ...(vec ? { embedded: vec === "yes" } : {}) })
        .then((d) => (setData(d), setError(undefined)), (e: Error) => setError(e.message));
    }, 150);
    return () => clearTimeout(t);
  }, [core, kb.id, doc.id, offset, text, pageNo, vec, doc.embedded, doc.chunks]);
  const name = doc.path.split("/").pop() ?? doc.path;
  return (
    <section className="kb-chunks" aria-label={`Chunks of ${name}`}>
      <div className="kb-hit-head">
        <h2 className="t3-title section kb-chunks-title">Chunks of {name}</h2>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Close</button>
      </div>
      <div className="kb-chunk-filters">
        <input className="t3-input" type="search" placeholder="Text or section contains" aria-label="Filter chunks by text" value={text} onChange={(e) => (setText(e.target.value), setOffset(0))} />
        {doc.kind === "pdf" && <input className="t3-input kb-page-filter" inputMode="numeric" placeholder="Page" aria-label="Filter chunks by page" value={page} onChange={(e) => (setPage(e.target.value), setOffset(0))} />}
        {kb.embedding && (
          <select className="t3-select" aria-label="Filter chunks by vector" value={vec} onChange={(e) => (setVec(e.target.value as "" | "yes" | "no"), setOffset(0))}>
            <option value="">All chunks</option>
            <option value="yes">With vector</option>
            <option value="no">Without vector</option>
          </select>
        )}
        <span className="grow" />
        {data && (
          <span className="t3-faint hint t3-data">
            {data.total ? `${data.offset + 1}–${data.offset + data.chunks.length} of ${data.total}` : "0 chunks"}
          </span>
        )}
        <button className="t3-icon-btn" title="Previous chunks" disabled={!data || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
          <i className="codicon codicon-chevron-left" aria-hidden="true" />
        </button>
        <button className="t3-icon-btn" title="Next chunks" disabled={!data || offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
          <i className="codicon codicon-chevron-right" aria-hidden="true" />
        </button>
      </div>
      {error && <p className="hint err">{error}</p>}
      <table className="t3-table kb-chunk-table">
        <thead>
          <tr>
            <th className="n">#</th>
            <th className={doc.kind === "pdf" || doc.kind === "text" ? "n" : ""}>{doc.kind === "pdf" ? "Page" : doc.kind === "text" ? "Line" : "Where"}</th>
            <th>Section</th>
            <th className="n">Tokens</th>
            {kb.embedding && <th>Vector</th>}
            <th>Text</th>
          </tr>
        </thead>
        <tbody>
          {data?.chunks.map((c) => (
            <tr key={c.id}>
              <td className="n">{c.ordinal + 1}</td>
              <td className={doc.kind === "pdf" || doc.kind === "text" ? "n" : "t3-data kb-chunk-heading"}>
                {doc.kind === "pdf" && c.page ? (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" title={`Open page ${c.page}${c.range ? `, ${c.range}` : ""}`} onClick={() => openDrawing({ path: doc.path, page: c.page!, label: `${name}, p. ${c.page}` })}>{c.page}{c.range ? `, ${c.range}` : ""}</button>
                ) : (
                  (c.range ?? c.line ?? "")
                )}
              </td>
              <td className="kb-chunk-heading t3-muted" title={c.heading}>{c.heading}</td>
              <td className="n">{c.tokens}</td>
              {kb.embedding && <td>{c.embedded ? <span className="t3-status t3-status--ok">Yes</span> : <span className="t3-status t3-status--ring">No</span>}</td>}
              <td className="kb-chunk-text">
                <button className="kb-chunk-toggle" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? undefined : c.id)}>
                  {open === c.id ? <pre className="t3-data kb-chunk">{c.text}</pre> : <span>{c.text.slice(0, 160)}{c.text.length > 160 ? "…" : ""}</span>}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data?.total === 0 && <p className="t3-muted hint">No chunks match these filters.</p>}
    </section>
  );
}
