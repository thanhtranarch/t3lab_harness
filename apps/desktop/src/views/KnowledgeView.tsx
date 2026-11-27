import { knowledgeCitation, type KnowledgeBase, type KnowledgeDocument, type KnowledgeFile, type KnowledgeHit, type KnowledgeRetrieval, type Project } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { ChunkTable, EmbeddingPicker, EmbeddingSection } from "./KnowledgeEmbeddings";
import { VectorMapSection } from "./KnowledgeMap";
import { TablesPanel } from "./KnowledgeTables";
import { SearchSettings } from "./KnowledgeSettings";

const fileName = (p: string) => (/^https?:\/\//.test(p) ? p.replace(/^https?:\/\//, "") : (p.split("/").pop() ?? p));
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const busy = (d: KnowledgeDocument) => d.status === "queued" || d.status === "parsing" || d.status === "embedding";

/** "[fire.pdf, p. 14]" or "[notes.md, line 12]", the form the agent cites. */
const citation = (h: KnowledgeHit) => knowledgeCitation(h);
const KIND_ICON: Record<string, string> = { folder: "folder", pdf: "file-pdf", docx: "file-text", xlsx: "table", web: "globe", text: "file", dxf: "layers", ifc: "symbol-structure" };
const KIND_NOTE: Record<string, string> = { text: "Text file", docx: "Word document", xlsx: "Excel workbook", web: "Web page", dxf: "DXF drawing: layouts, layers, texts, title blocks", ifc: "IFC model: storeys, classes, properties" };
const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/** A thin bar while the knowledge worker reads a DXF, IFC or PDF's tables. */
export function DocProgress({ d }: { d: KnowledgeDocument }) {
  const p = d.progress;
  if (!p) return null;
  const share = p.total > 0 ? Math.min(1, p.done / p.total) : 0;
  return (
    <span className="kb-progress" title={`${p.stage}: ${p.done} of ${p.total}`}>
      <span className="kb-progress-bar" role="progressbar" aria-label={`Reading ${d.path}`} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
      <span className="t3-faint t3-data">{p.stage}</span>
    </span>
  );
}

function DocStatus({ d }: { d: KnowledgeDocument }) {
  if (d.status === "indexed") return <span className="t3-status t3-status--ok">Indexed</span>;
  if (d.status === "embedded") return <span className="t3-status t3-status--ok">Embedded</span>;
  if (d.status === "embedding") return <span className="t3-status t3-status--run">Embedding</span>;
  if (d.status === "error") return <span className="t3-status t3-status--err">Error</span>;
  return <span className="t3-status t3-status--run">{d.status === "parsing" ? "Reading" : "Queued"}</span>;
}

function Snippet({ h }: { h: KnowledgeHit }) {
  const parts: ReactNode[] = [];
  let at = 0;
  h.marks.forEach(([a, b], i) => {
    if (a < at) return;
    parts.push(h.snippet.slice(at, a), <b key={i}>{h.snippet.slice(a, b)}</b>);
    at = b;
  });
  parts.push(h.snippet.slice(at));
  return <p className="kb-snippet">{parts}</p>;
}

/** Picks files and folders of the project folder to add. */
function SourcePicker({ projectId, kb, onDone }: { projectId: string; kb: KnowledgeBase; onDone: (kb?: KnowledgeBase) => void }) {
  const core = useCore();
  const [files, setFiles] = useState<KnowledgeFile[]>();
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    core.call("knowledge.files", { projectId }).then(setFiles, (e: Error) => setError(e.message));
  }, [core, projectId]);
  const have = useMemo(() => new Set([...kb.sources, ...kb.documents.map((d) => d.path)]), [kb]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (files ?? []).filter((f) => !q || f.path.toLowerCase().includes(q));
  }, [files, filter]);
  const toggle = (p: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const add = async () => {
    setSaving(true);
    try {
      onDone(await core.call("knowledge.addSources", { kbId: kb.id, paths: [...picked] }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };
  return (
    <section className="t3-card kb-picker" aria-label="Add files or a folder">
      <div className="ocr-head">
        <span className="t3-label">Project folder</span>
        <input className="t3-input kb-filter" type="search" placeholder="Filter by name" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <p className="t3-muted hint">PDFs with a text layer, Word (docx) and Excel (xlsx) files, text files (txt, md, csv, json…), and DXF drawings and IFC models (with CAD/IFC formats from Connections, Knowledge worker; DWG: export DXF). A folder brings all of them, also files added to it later when you re-index.</p>
      {error && <p className="hint err">{error}</p>}
      {!files && !error && <p className="t3-muted hint">Reading the project folder…</p>}
      {files?.length === 0 && <p className="t3-muted hint">No PDF or text files in the project folder.</p>}
      <div className="kb-files">
        {shown.map((f) => {
          // A file inside an added or picked folder comes with it.
          const inFolder = (set: Set<string>) => [...set].some((s) => s === "." || f.path.startsWith(`${s}/`));
          const added = have.has(f.path) || inFolder(have);
          const covered = !added && inFolder(picked);
          const depth = f.path.split("/").length - 1;
          return (
            <label key={f.path} className="kb-file" style={{ paddingLeft: 8 + Math.min(depth, 6) * 16 }} title={f.path}>
              <input type="checkbox" checked={added || covered || picked.has(f.path)} disabled={added || covered} onChange={() => toggle(f.path)} />
              <i className={`codicon codicon-${KIND_ICON[f.kind] ?? "file"}`} aria-hidden="true" />
              <span className="item-title">{fileName(f.path)}</span>
              {added && <span className="t3-faint hint">added</span>}
            </label>
          );
        })}
      </div>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--primary" disabled={!picked.size || saving} onClick={() => void add()}>
          {picked.size ? `Add ${plural(picked.size, "item")}` : "Add"}
        </button>
        <button className="t3-btn t3-btn--ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}

function TestSearch({ projectId, kb }: { projectId: string; kb: KnowledgeBase }) {
  const core = useCore();
  const { openDrawing } = useAppState();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<KnowledgeHit[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<number>();
  const [mode, setMode] = useState<"agent" | "hybrid" | "keyword">("agent");
  const [run, setRun] = useState<KnowledgeRetrieval>();
  const [busy, setBusy] = useState(false);
  const hybrid = !!kb.embedding && mode !== "keyword";
  const s = kb.settings;
  const search = async () => {
    if (!query.trim()) return;
    setError(undefined);
    setBusy(true);
    try {
      if (mode === "agent") {
        const r = await core.call("knowledge.retrieve", { projectId, kbId: kb.id, query, limit: 20 });
        setRun(r);
        setHits(r.hits);
      } else {
        setRun(undefined);
        setHits(await core.call("knowledge.search", { projectId, kbId: kb.id, query, limit: 20, mode: kb.embedding ? mode : "keyword" }));
      }
      setOpen(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const away = [s.rerank.mode === "model" ? s.rerank.model : s.rerank.mode === "llm" ? s.helper : null, s.rewrite.llm ? s.helper : null].find((m) => m && m.where !== "this-pc");
  return (
    <>
      <h2 className="t3-title section">Test search</h2>
      <p className="t3-muted lead">
        {kb.embedding
          ? "Hybrid search, as the agent's knowledge.search tool sees it: keyword hits and hits by meaning, merged by rank. Case and diacritics do not matter."
          : `Keyword search, as the agent's knowledge.search tool sees it. Case and diacritics do not matter: "phong chay" finds "phòng cháy".`}
        {hybrid && kb.embedding!.where !== "this-pc" && ` Your query is sent to ${kb.embedding!.label}.`}
        {mode === "agent" && " As the agent: query rewrite, rerank and score floors as set below."}
        {mode === "agent" && away && ` Passages and your query are sent to ${away.label}; they leave this PC.`}
      </p>
      <form className="kb-search" onSubmit={(e) => (e.preventDefault(), void search())}>
        <div className="t3-seg" role="group" aria-label="Search mode">
          <button type="button" aria-pressed={mode === "agent"} onClick={() => setMode("agent")}>As the agent</button>
          {kb.embedding && <button type="button" aria-pressed={mode === "hybrid"} onClick={() => setMode("hybrid")}>Hybrid</button>}
          <button type="button" aria-pressed={mode === "keyword"} onClick={() => setMode("keyword")}>Keyword</button>
        </div>
        <input className="t3-input" type="search" placeholder="Words to find, e.g. EI 60 or tường ngăn cháy" aria-label="Search the knowledge base" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="t3-btn" type="submit" disabled={!query.trim() || busy}>{busy ? "Searching…" : "Search"}</button>
      </form>
      {error && <p className="hint err">{error}</p>}
      {run && (
        <div className="kb-row-note t3-faint kb-run">
          <span className="t3-label">Queries</span>
          {run.queries.map((q, i) => <span key={i} className="kb-query t3-data">{q}</span>)}
          {run.rerankedBy && <span className="t3-tag">reranked by {run.rerankedBy}</span>}
          {run.dropped.belowScore > 0 && <span>{plural(run.dropped.belowScore, "passage")} below the minimum relevance left out</span>}
          {run.dropped.belowCutoff > 0 && <span>{plural(run.dropped.belowCutoff, "passage")} below the similarity cutoff left out</span>}
        </div>
      )}
      {run?.notes.map((n, i) => <p key={i} className="hint warn">{n}</p>)}
      {hits && <p className="t3-faint hint kb-count">{hits.length ? `${plural(hits.length, "passage")}, best first` : "No passages found. Try other words or a shorter query."}</p>}
      <ol className="kb-hits">
        {hits?.map((h, i) => (
          <li key={`${h.documentId}:${i}`} className="kb-hit">
            <div className="kb-hit-head">
              <span className="t3-data kb-cite" title={h.path}>{citation(h)}</span>
              {h.heading && <span className="t3-muted kb-heading">{h.heading}</span>}
              {h.match && h.match !== "keyword" && (
                <span className="t3-tag" style={{ ["--c" as string]: h.match === "both" ? "var(--t3-data-4)" : "var(--t3-data-6)" }} title={h.similarity !== undefined ? `Similarity ${h.similarity.toFixed(3)}` : undefined}>
                  {h.match === "both" ? "keyword + meaning" : "meaning"}
                </span>
              )}
              {h.match === "keyword" && kb.embedding && mode !== "keyword" && <span className="t3-tag">keyword</span>}
              {h.similarity !== undefined && <span className="t3-faint t3-data kb-sim">{h.similarity.toFixed(2)}</span>}
              {h.rerankedBy && <span className="t3-tag" title={`Relevance ${h.rerankScore?.toFixed(2)}`}>reranked by {h.rerankedBy}</span>}
              {h.rerankScore !== undefined && <span className="t3-faint t3-data kb-sim">{h.rerankScore.toFixed(2)}</span>}
              <span className="grow" />
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOpen(open === i ? undefined : i)}>{open === i ? "Hide chunk" : "Show chunk"}</button>
              {h.ref && (
                <button className="t3-btn t3-btn--sm ref-btn" title={`${h.path}, page ${h.page}`} onClick={() => openDrawing(h.ref!)}>
                  <i className="codicon codicon-go-to-file" aria-hidden="true" />
                  Open page {h.page}
                </button>
              )}
            </div>
            <Snippet h={h} />
            {open === i && <pre className="t3-data kb-chunk">{h.text}</pre>}
          </li>
        ))}
      </ol>
    </>
  );
}

/** Adds a web page by address. It is fetched once, now, on the user's click (robots.txt, 5 MB, 20 s). */
function WebPageForm({ kb, onChange }: { kb: KnowledgeBase; onChange: (kb: KnowledgeBase) => void }) {
  const core = useCore();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const add = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onChange(await core.call("knowledge.addUrl", { kbId: kb.id, url: url.trim() }));
      setUrl("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <>
      <h2 className="t3-title section">Web pages</h2>
      <p className="t3-muted lead">Add a page of a code or standard by its address. It is fetched once when you press Add page (robots.txt is respected, up to 5 MB) and kept with its address and date; the refresh button fetches it again. Settings → Network calls lists these pages.</p>
      <form className="kb-url" onSubmit={(e) => (e.preventDefault(), void add())}>
        <input className="t3-input" type="url" placeholder="https://…" aria-label="Web page address" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="t3-btn" type="submit" disabled={!url.trim() || busy}>{busy ? "Fetching…" : "Add page"}</button>
      </form>
      {error && <p className="hint err">{error}</p>}
    </>
  );
}

function BasePanel({ projectId, kb, onChange, onDeleted }: { projectId: string; kb: KnowledgeBase; onChange: (kb: KnowledgeBase) => void; onDeleted: () => void }) {
  const core = useCore();
  const [picking, setPicking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string>();
  const [chunksOf, setChunksOf] = useState<string>();
  const [tablesOf, setTablesOf] = useState<string>();
  const tablesDoc = kb.documents.find((d) => d.id === tablesOf);
  const docs = kb.documents;
  const chunkDoc = docs.find((d) => d.id === chunksOf);
  const pages = docs.reduce((n, d) => n + (d.pages ?? 0), 0);
  const chunks = docs.reduce((n, d) => n + d.chunks, 0);
  const reading = docs.filter((d) => d.status === "queued" || d.status === "parsing").length;
  const act = async (fn: () => Promise<KnowledgeBase>) => {
    setError(undefined);
    try {
      onChange(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <h1 className="t3-display">{kb.name}</h1>
      <p className="t3-muted kb-meta">
        {plural(docs.length, "document")}, {plural(pages, "PDF page")}, {plural(chunks, "chunk")}. {kb.embedding ? "Hybrid search (keyword and meaning)" : "Keyword search"}; chunks of up to {kb.chunking.maxTokens} tokens with {Math.round(kb.chunking.overlap * 100)}% overlap.
        {reading > 0 && ` Reading ${plural(reading, "document")}…`}
      </p>
      <div className="kb-actions">
        {!picking && <button className="t3-btn t3-btn--primary" onClick={() => setPicking(true)}>Add files or folder</button>}
        <button className="t3-btn" disabled={!kb.sources.length || reading > 0} title="Read new and changed files again; unchanged files are skipped" onClick={() => void act(() => core.call("knowledge.reindex", { kbId: kb.id }))}>Re-index</button>
        <span className="grow" />
        {confirmDelete ? (
          <>
            <span className="t3-muted hint">Delete {kb.name} and its index? Files in the project folder stay.</span>
            <button className="t3-btn t3-btn--danger" onClick={() => void core.call("knowledge.delete", { kbId: kb.id }).then(onDeleted, (e: Error) => setError(e.message))}>Delete</button>
            <button className="t3-btn t3-btn--ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </>
        ) : (
          <button className="t3-btn t3-btn--danger" onClick={() => setConfirmDelete(true)}>Delete knowledge base</button>
        )}
      </div>
      {error && <p className="hint err">{error}</p>}
      {picking && <SourcePicker projectId={projectId} kb={kb} onDone={(next) => (setPicking(false), next && onChange(next))} />}

      <WebPageForm kb={kb} onChange={onChange} />

      <EmbeddingSection kb={kb} onChange={onChange} />

      <SearchSettings key={`${kb.id}:${JSON.stringify(kb.settings)}`} kb={kb} onChange={onChange} />

      <h2 className="t3-title section">Documents</h2>
      {!docs.length ? (
        <p className="t3-muted lead">No documents yet. Add the specification, codes and BIM execution plan from the project folder.</p>
      ) : (
        <table className="t3-table kb-docs">
          <thead>
            <tr>
              <th>Document</th>
              <th>Status</th>
              <th className="n">Pages</th>
              <th className="n">Chunks</th>
              {kb.embedding && <th className="n">Vectors</th>}
              <th>Note</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td title={d.path}>
                  <span className="kb-doc-name">{fileName(d.path)}</span>
                  {folderOf(d.path) && <span className="t3-faint t3-data kb-doc-folder">{folderOf(d.path)}</span>}
                </td>
                <td><DocStatus d={d} /><DocProgress d={d} /></td>
                <td className="n">{d.pages ?? ""}</td>
                <td className="n">
                  {d.indexedAt && !d.error ? (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" title={`Show the chunks of ${fileName(d.path)}`} aria-pressed={chunksOf === d.id} onClick={() => setChunksOf(chunksOf === d.id ? undefined : d.id)}>{d.chunks}</button>
                  ) : (
                    ""
                  )}
                </td>
                {kb.embedding && <td className="n t3-data">{d.indexedAt && !d.error ? `${d.embedded}/${d.chunks}` : ""}</td>}
                <td className={d.error || d.embedError ? "kb-note err" : "kb-note t3-muted"}>
                  {d.error ?? d.embedError ?? (d.scannedPages ? `${plural(d.scannedPages, "scanned page")} without text. Read them with OCR in Drawings, then re-index.` : d.kind === "web" ? `Web page, fetched ${fmtDate(d.fetchedAt)}` : KIND_NOTE[d.kind] ?? "")}
                  {d.tables || (d.kind === "pdf" && d.indexedAt) ? (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost kb-tables-btn" aria-pressed={tablesOf === d.id} onClick={() => setTablesOf(tablesOf === d.id ? undefined : d.id)}>
                      <i className="codicon codicon-table" aria-hidden="true" />
                      {d.tables ? plural(d.tables, "table") : "Tables"}
                    </button>
                  ) : null}
                </td>
                <td className="row-actions">
                  {d.kind === "web" && (
                    <button className="t3-icon-btn" title={`Fetch ${d.url ?? d.path} again`} onClick={() => void act(() => core.call("knowledge.refreshUrl", { kbId: kb.id, documentId: d.id }))}>
                      <i className="codicon codicon-refresh" aria-hidden="true" />
                    </button>
                  )}
                  <button className="t3-icon-btn" title={`Remove ${fileName(d.path)} from this knowledge base`} onClick={() => void act(() => core.call("knowledge.removeDocument", { kbId: kb.id, documentId: d.id }))}>
                    <i className="codicon codicon-close" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {chunkDoc && <ChunkTable kb={kb} doc={chunkDoc} onClose={() => setChunksOf(undefined)} />}

      {tablesDoc && <TablesPanel kb={kb} doc={tablesDoc} onClose={() => setTablesOf(undefined)} />}

      {kb.embedding && <VectorMapSection kb={kb} onShowChunks={setChunksOf} />}

      <TestSearch projectId={projectId} kb={kb} />
    </>
  );
}

/** Screen 9, "Knowledge – sources": knowledge bases of the project, their documents and a test search. */
export function KnowledgeView() {
  const core = useCore();
  const { projectId, setProjectId } = useAppState();
  const [projects, setProjects] = useState<Project[]>([]);
  const [bases, setBases] = useState<KnowledgeBase[]>();
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState<string>();
  const [newName, setNewName] = useState<string>();

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);
  const project = projects.find((p) => p.id === projectId);

  const load = useCallback(() => {
    if (!projectId) return Promise.resolve();
    return core.call("knowledge.list", { projectId }).then((b) => {
      setBases(b);
      setError(undefined);
    }, (e: Error) => setError(e.message));
  }, [core, projectId]);
  useEffect(() => {
    setBases(undefined);
    void load();
  }, [load]);

  const kb = bases?.find((b) => b.id === selected) ?? bases?.[0];
  // Documents are read in the background: refresh while any is waiting or being read.
  const reading = bases?.some((b) => b.documents.some(busy)) ?? false;
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => void load(), 1000);
    return () => clearInterval(t);
  }, [reading, load]);

  const [newEmbedding, setNewEmbedding] = useState<{ accountId: string; model: string }>();
  const [withMeaning, setWithMeaning] = useState(false);
  const create = async () => {
    const name = newName?.trim();
    if (!name || !projectId) return;
    try {
      const b = await core.call("knowledge.create", { projectId, name, ...(withMeaning && newEmbedding ? { embedding: newEmbedding } : {}) });
      setWithMeaning(false);
      setNewEmbedding(undefined);
      setBases((cur) => [...(cur ?? []), b]);
      setSelected(b.id);
      setNewName(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const replace = (next: KnowledgeBase) => setBases((cur) => cur?.map((b) => (b.id === next.id ? next : b)));

  return (
    <>
      <aside className="side t3-tile" aria-label="Knowledge bases">
        <div className="proj">
          <div className="side-head">
            <span className="t3-label">Knowledge bases</span>
            <button className="t3-icon-btn" title="New knowledge base" disabled={!project?.rootFolder} onClick={() => setNewName("")}>
              <i className="codicon codicon-add" aria-hidden="true" />
            </button>
          </div>
          <div className="proj-body">
            <select className="t3-select" aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="side-body">
          {bases?.length === 0 && <p className="t3-muted side-empty">No knowledge bases in this project.</p>}
          {bases?.map((b) => {
            const n = b.documents.length;
            const r = b.documents.filter((d) => d.status === "queued" || d.status === "parsing").length;
            const em = b.documents.filter((d) => d.status === "embedding").length;
            const errs = b.documents.filter((d) => d.status === "error").length;
            return (
              <button key={b.id} className="item" aria-current={b.id === kb?.id} onClick={() => setSelected(b.id)}>
                <span className="item-title">{b.name}</span>
                <span className="item-sub t3-faint">
                  {plural(n, "document")}
                  {r ? `, reading ${r}` : ""}
                  {em ? `, embedding ${em}` : ""}
                  {b.embedding ? ", hybrid" : ""}
                  {errs ? `, ${errs} with errors` : ""}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <main className="t3-tile scroll-view kb-main" aria-label="Knowledge base">
        {error && <p className="hint err">{error}</p>}
        {project && !project.rootFolder && (
          <div className="empty-view">
            <div>
              <h1 className="t3-display">Knowledge</h1>
              <p className="t3-muted">This project has no folder. Set one in the project settings in Chat, then add the specs, codes and BIM execution plans from it here.</p>
            </div>
          </div>
        )}
        {project?.rootFolder && newName !== undefined && (
          <section className="t3-card kb-picker kb-create" aria-label="New knowledge base">
            <h2 className="t3-title">New knowledge base</h2>
            <form className="kb-new" onSubmit={(e) => (e.preventDefault(), void create())}>
              <label className="t3-field grow">
                <span className="t3-label">Name</span>
                <input className="t3-input" autoFocus placeholder="e.g. Specifications" aria-label="Knowledge base name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNewName(undefined)} />
              </label>
            </form>
            <div className="t3-field">
              <span className="t3-label">Search</span>
              <label className="kb-radio"><input type="radio" name="kb-search" checked={!withMeaning} onChange={() => setWithMeaning(false)} /> Keyword only. Nothing leaves this PC; you can add a model later.</label>
              <label className="kb-radio"><input type="radio" name="kb-search" checked={withMeaning} onChange={() => setWithMeaning(true)} /> Keyword and meaning (hybrid). Choose an embedding model; it is kept for this knowledge base.</label>
            </div>
            {withMeaning && <EmbeddingPicker onSelect={setNewEmbedding} />}
            <div className="perm-actions">
              <button className="t3-btn t3-btn--primary" disabled={!newName.trim() || (withMeaning && !newEmbedding)} onClick={() => void create()}>Create knowledge base</button>
              <button className="t3-btn t3-btn--ghost" onClick={() => setNewName(undefined)}>Cancel</button>
            </div>
          </section>
        )}
        {project?.rootFolder && bases?.length === 0 && newName === undefined && (
          <div className="empty-view">
            <div>
              <h1 className="t3-display">Knowledge</h1>
              <p className="t3-muted">No knowledge bases yet. Create one, then add the specification, codes and BIM execution plan from the project folder. Agents search them with the knowledge.search tool and cite the page; hits in PDFs open in the sheet viewer.</p>
              <p><button className="t3-btn t3-btn--primary" onClick={() => setNewName("")}>New knowledge base</button></p>
            </div>
          </div>
        )}
        {project?.rootFolder && kb && newName === undefined && (
          <Fragment key={kb.id}>
            <BasePanel
              projectId={project.id}
              kb={kb}
              onChange={replace}
              onDeleted={() => {
                setSelected(undefined);
                void load();
              }}
            />
          </Fragment>
        )}
      </main>
    </>
  );
}
