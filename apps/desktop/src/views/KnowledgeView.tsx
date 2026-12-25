import { knowledgeCitation, type KnowledgeBase, type KnowledgeDocument, type KnowledgeFile, type KnowledgeHit, type KnowledgeRetrieval } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { refKey, searchAttachment } from "../core/composer";
import { folderName } from "./ProjectDialog";
import { formatDate, type MessageKey, useT } from "../i18n";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { ChunkTable, EmbeddingPicker, EmbeddingSection } from "./KnowledgeEmbeddings";
import { VectorMapSection } from "./KnowledgeMap";
import { useLabs } from "../core/labs";
import { TablesPanel } from "./KnowledgeTables";
import { SearchSettings } from "./KnowledgeSettings";
import { Info } from "./Sections";
import { Segmented } from "./Segmented";
import { NoFolderNote } from "./ProjectBar";
import { useActiveInterval } from "../core/viewActive";
import { ViewBody, ViewHeader, ViewShell } from "./ViewShell";
import { Glyph, T3Icon } from "./T3Icon";

const fileName = (p: string) => (/^https?:\/\//.test(p) ? p.replace(/^https?:\/\//, "") : (p.split("/").pop() ?? p));
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const busy = (d: KnowledgeDocument) => d.status === "queued" || d.status === "parsing" || d.status === "embedding";

/** "[fire.pdf, p. 14]" or "[notes.md, line 12]", the form the agent cites. */
const citation = (h: KnowledgeHit) => knowledgeCitation(h);
const KIND_ICON: Record<string, string> = { folder: "folder", pdf: "file-pdf", docx: "file-text", xlsx: "table", web: "globe", text: "file", dxf: "layers", ifc: "ifc" };
const KIND_NOTE: Record<string, MessageKey> = { text: "kb.nText", docx: "kb.nDocx", xlsx: "kb.nXlsx", web: "kb.nWeb", dxf: "kb.nDxf", ifc: "kb.nIfc" };
const fmtDate = (iso?: string) => (iso ? formatDate(iso, undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/** A thin bar while the knowledge worker reads a DXF, IFC or PDF's tables. */
export function DocProgress({ d }: { d: KnowledgeDocument }) {
  const t = useT();
  const p = d.progress;
  if (!p) return null;
  const share = p.total > 0 ? Math.min(1, p.done / p.total) : 0;
  return (
    <span className="kb-progress" title={`${p.stage}: ${p.done} of ${p.total}`}>
      <span className="kb-progress-bar" role="progressbar" aria-label={t("kb.readingPath", { path: d.path })} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
      <span className="t3-faint t3-data">{p.stage}</span>
    </span>
  );
}

function DocStatus({ d }: { d: KnowledgeDocument }) {
  const t = useT();
  if (d.status === "indexed") return <span className="t3-status t3-status--ok">{t("kb.indexed")}</span>;
  if (d.status === "embedded") return <span className="t3-status t3-status--ok">{t("kb.embedded")}</span>;
  if (d.status === "embedding") return <span className="t3-status t3-status--run">{t("kb.embedding")}</span>;
  if (d.status === "error") return <span className="t3-status t3-status--err">{t("common.error")}</span>;
  return <span className="t3-status t3-status--run">{d.status === "parsing" ? t("kb.reading") : t("kb.queued")}</span>;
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
  const t = useT();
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
    <section className="t3-card kb-picker" aria-label={t("kb.addAria")}>
      <div className="ocr-head">
        <span className="t3-label">{t("chat.projectFolder")}</span>
        <input className="t3-input kb-filter" type="search" placeholder={t("kb.filterName")} aria-label={t("kb.filterFiles")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <Info text={t("kb.pickerHint")} />
      </div>
      {error && <p className="hint err">{error}</p>}
      {!files && !error && <p className="t3-muted hint">{t("kb.readingFolder")}</p>}
      {files?.length === 0 && <p className="t3-muted hint">{t("kb.noFiles")}</p>}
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
              <Glyph name={KIND_ICON[f.kind] ?? "file"} />
              <span className="item-title">{fileName(f.path)}</span>
              {added && <span className="t3-faint hint">{t("kb.added")}</span>}
            </label>
          );
        })}
      </div>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--primary" disabled={!picked.size || saving} onClick={() => void add()}>
          {picked.size ? t("kb.addN", { items: t("kb.items", { count: picked.size }) }) : t("common.add")}
        </button>
        <button className="t3-btn t3-btn--ghost" onClick={() => onDone()}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

function TestSearch({ projectId, kb }: { projectId: string; kb: KnowledgeBase }) {
  const t = useT();
  const core = useCore();
  const { openDrawing, openTaskDraft } = useAppState();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<KnowledgeHit[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<number>();
  const [mode, setMode] = useState<"agent" | "hybrid" | "keyword">("agent");
  const [run, setRun] = useState<KnowledgeRetrieval>();
  const [busy, setBusy] = useState(false);
  /** The query the hits on screen answer. */
  const [searched, setSearched] = useState<string>();
  // Another project or base was opened while the passages were read: no chat opens for this one.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const hybrid = !!kb.embedding && mode !== "keyword";
  const s = kb.settings;
  const search = async (): Promise<KnowledgeHit[] | undefined> => {
    if (!query.trim()) return;
    setError(undefined);
    setBusy(true);
    let found: KnowledgeHit[] | undefined;
    try {
      if (mode === "agent") {
        const r = await core.call("knowledge.retrieve", { projectId, kbId: kb.id, query, limit: 20 });
        setRun(r);
        found = r.hits;
      } else {
        setRun(undefined);
        found = await core.call("knowledge.search", { projectId, kbId: kb.id, query, limit: 20, mode: kb.embedding ? mode : "keyword" });
      }
      setHits(found);
      setSearched(query);
      setOpen(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
    return found;
  };
  /**
   * A new chat with the question in the message box and this base's passages attached. Nothing is
   * sent, and text already in that box stays (the question goes below it).
   */
  const ask = async () => {
    const question = query.trim();
    const found = searched === query && hits ? hits : await search();
    // Nothing found: there is nothing to attach, and the list says so.
    if (!found?.length) return;
    setBusy(true);
    try {
      const attached = searchAttachment(question, found);
      const ref = { ...attached, name: `${kb.name}: ${question}`.slice(0, 300) } as typeof attached;
      const r = (await core.call("composer.resolve", { projectId, attachments: [ref] })).attachments[0];
      if (!r?.attachment) throw new Error(r?.error ?? t("chat.notAttached"));
      if (live.current) openTaskDraft({ prompt: question, projectId, title: kb.name, from: "knowledge", attachments: [{ key: refKey(ref), ref, resolved: r.attachment }] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const away = [s.rerank.mode === "model" ? s.rerank.model : s.rerank.mode === "llm" ? s.helper : null, s.rewrite.llm ? s.helper : null].find((m) => m && m.where !== "this-pc");
  return (
    <>
      <h2 className="t3-title section">{t("kb.testSearch")}</h2>
      <p className="t3-muted lead">
        {kb.embedding
          ? t("kb.hybridLead")
          : t("kb.keywordLead")}
        {hybrid && kb.embedding!.where !== "this-pc" && ` ${t("kb.querySent", { to: kb.embedding!.label })}`}
        {mode === "agent" && ` ${t("kb.asAgentLead")}`}
        {mode === "agent" && away && ` ${t("kb.awayLead", { to: away.label })}`}
      </p>
      <form className="kb-search" onSubmit={(e) => (e.preventDefault(), void search())}>
        <Segmented label={t("kb.searchMode")}>
          <button type="button" aria-pressed={mode === "agent"} onClick={() => setMode("agent")}>{t("kb.asAgent")}</button>
          {kb.embedding && <button type="button" aria-pressed={mode === "hybrid"} onClick={() => setMode("hybrid")}>{t("kb.hybrid")}</button>}
          <button type="button" aria-pressed={mode === "keyword"} onClick={() => setMode("keyword")}>{t("kb.keyword")}</button>
        </Segmented>
        <input className="t3-input" type="search" placeholder={t("kb.searchPh")} aria-label={t("kb.searchAria")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="t3-btn" type="submit" disabled={!query.trim() || busy}>{busy ? t("kb.searching") : t("common.search")}</button>
        <button className="t3-btn" type="button" disabled={!query.trim() || busy} title={t("kb.askChatTitle")} onClick={() => void ask()}><T3Icon name="chat" /> {t("kb.askChat")}</button>
      </form>
      {error && <p className="hint err">{error}</p>}
      {run && (
        <div className="kb-row-note t3-faint kb-run">
          <span className="t3-label">{t("cite.queries")}</span>
          {run.queries.map((q, i) => <span key={i} className="kb-query t3-data">{q}</span>)}
          {run.rerankedBy && <span className="t3-tag">{t("cite.rerankedBy", { model: run.rerankedBy })}</span>}
          {run.dropped.belowScore > 0 && <span>{t("kb.belowScore", { passages: t("kb.passages", { count: run.dropped.belowScore }) })}</span>}
          {run.dropped.belowCutoff > 0 && <span>{t("kb.belowCutoff", { passages: t("kb.passages", { count: run.dropped.belowCutoff }) })}</span>}
        </div>
      )}
      {run?.notes.map((n, i) => <p key={i} className="hint warn">{n}</p>)}
      {hits && <p className="t3-faint hint kb-count">{hits.length ? t("kb.bestFirst", { passages: t("kb.passages", { count: hits.length }) }) : t("kb.noneFound")}</p>}
      <ol className="kb-hits">
        {hits?.map((h, i) => (
          <li key={`${h.documentId}:${i}`} className="kb-hit">
            <div className="kb-hit-head">
              <span className="t3-data kb-cite" title={h.path}>{citation(h)}</span>
              {h.heading && <span className="t3-muted kb-heading">{h.heading}</span>}
              {h.match && h.match !== "keyword" && (
                <span className="t3-tag" style={{ ["--c" as string]: h.match === "both" ? "var(--t3-data-4)" : "var(--t3-data-6)" }} title={h.similarity !== undefined ? t("kb.similarity", { v: h.similarity.toFixed(3) }) : undefined}>
                  {h.match === "both" ? t("kb.both") : t("kb.meaning")}
                </span>
              )}
              {h.match === "keyword" && kb.embedding && mode !== "keyword" && <span className="t3-tag">{t("kb.keywordTag")}</span>}
              {h.similarity !== undefined && <span className="t3-faint t3-data kb-sim">{h.similarity.toFixed(2)}</span>}
              {h.rerankedBy && <span className="t3-tag" title={t("cite.relevance", { score: h.rerankScore?.toFixed(2) ?? "" })}>{t("cite.rerankedBy", { model: h.rerankedBy })}</span>}
              {h.rerankScore !== undefined && <span className="t3-faint t3-data kb-sim">{h.rerankScore.toFixed(2)}</span>}
              <span className="grow" />
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOpen(open === i ? undefined : i)}>{open === i ? t("kb.hideChunk") : t("kb.showChunk")}</button>
              {h.ref && (
                <button className="t3-btn t3-btn--sm ref-btn" title={t("chat.refTitle", { path: h.path, page: h.page ?? "" })} onClick={() => openDrawing(h.ref!)}>
                  <i className="codicon codicon-go-to-file" aria-hidden="true" />
                  {t("kb.openPageN", { n: h.page ?? "" })}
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
  const t = useT();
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
      <h2 className="t3-title section">{t("kb.webPages")}<Info text={t("kb.webLead")} /></h2>
      <form className="kb-url" onSubmit={(e) => (e.preventDefault(), void add())}>
        <input className="t3-input" type="url" placeholder="https://…" aria-label={t("kb.webAddr")} value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="t3-btn" type="submit" disabled={!url.trim() || busy}>{busy ? t("kb.fetching") : t("kb.addPage")}</button>
      </form>
      {error && <p className="hint err">{error}</p>}
    </>
  );
}

/** The vector map and its query probe: a debug view for search quality, shown only when its switch is on. */
export function LabsVectorMap({ kb, onShowChunks }: { kb: KnowledgeBase; onShowChunks: (documentId: string) => void }) {
  const labs = useLabs("vectorMap");
  return labs && kb.embedding ? <VectorMapSection kb={kb} onShowChunks={onShowChunks} /> : null;
}

function BasePanel({ projectId, kb, onChange, onDeleted, notice }: { projectId: string; kb: KnowledgeBase; onChange: (kb: KnowledgeBase) => void; onDeleted: () => void; notice?: ReactNode }) {
  const t = useT();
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
  const [importing, setImporting] = useState(false);
  const [revitNote, setRevitNote] = useState<string>();
  /** Reads the open Revit model into this base as one Markdown file (read only in Revit). */
  const importRevit = async () => {
    setError(undefined);
    setRevitNote(undefined);
    setImporting(true);
    try {
      const r = await core.call("knowledge.importRevit", { kbId: kb.id });
      setRevitNote(t("kb.revitDone", { title: r.title, path: r.path, count: r.elements }) + (r.truncated ? ` ${t("kb.revitCut")}` : ""));
      const list = await core.call("knowledge.list", { projectId });
      const next = list.find((x) => x.id === kb.id);
      if (next) onChange(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };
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
      <ViewHeader title={kb.name} sub={<>
        {t("kb.meta", { docs: t("kb.documents", { count: docs.length }), pages: t("kb.pdfPages", { count: pages }), chunks: t("kb.chunks", { count: chunks }), search: kb.embedding ? t("kb.hybridSearch") : t("kb.keywordSearch"), max: kb.chunking.maxTokens, overlap: Math.round(kb.chunking.overlap * 100) })}
        {reading > 0 && ` ${t("kb.readingDocs", { docs: t("kb.documents", { count: reading }) })}`}
      </>} />
      <ViewBody>
      {notice}
      <div className="kb-actions">
        {!picking && <button className="t3-btn t3-btn--primary" onClick={() => setPicking(true)}>{t("kb.addFiles")}</button>}
        <button className="t3-btn" disabled={!kb.sources.length || reading > 0} title={t("kb.reindexTitle")} onClick={() => void act(() => core.call("knowledge.reindex", { kbId: kb.id }))}>{t("kb.reindex")}</button>
        <button className="t3-btn" disabled={importing || reading > 0} title={t("kb.revitTitle")} onClick={() => void importRevit()}>{importing ? t("kb.revitReading") : t("kb.revitAdd")}</button>
        <span className="grow" />
        {confirmDelete ? (
          <>
            <span className="t3-muted hint">{t("kb.confirmDelete", { name: kb.name })}</span>
            <button className="t3-btn t3-btn--danger" onClick={() => void core.call("knowledge.delete", { kbId: kb.id }).then(onDeleted, (e: Error) => setError(e.message))}>{t("common.delete")}</button>
            <button className="t3-btn t3-btn--ghost" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</button>
          </>
        ) : (
          <button className="t3-btn t3-btn--danger" onClick={() => setConfirmDelete(true)}>{t("kb.deleteKb")}</button>
        )}
      </div>
      {error && <p className="hint err">{error}</p>}
      {revitNote && <p className="t3-muted hint">{revitNote}</p>}
      {picking && <SourcePicker projectId={projectId} kb={kb} onDone={(next) => (setPicking(false), next && onChange(next))} />}

      <WebPageForm kb={kb} onChange={onChange} />

      <EmbeddingSection kb={kb} onChange={onChange} />

      <SearchSettings key={`${kb.id}:${JSON.stringify(kb.settings)}`} kb={kb} onChange={onChange} />

      <h2 className="t3-title section">{t("kb.docsTitle")}</h2>
      {!docs.length ? (
        <p className="t3-muted lead">{t("kb.noDocs")}</p>
      ) : (
        <table className="t3-table kb-docs">
          <thead>
            <tr>
              <th>{t("kb.document")}</th>
              <th>{t("common.status")}</th>
              <th className="n">{t("kb.pages")}</th>
              <th className="n">{t("kb.chunksCol")}</th>
              {kb.embedding && <th className="n">{t("kb.vectors")}</th>}
              <th>{t("clash.note")}</th>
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
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("kb.showChunksOf", { name: fileName(d.path) })} aria-pressed={chunksOf === d.id} onClick={() => setChunksOf(chunksOf === d.id ? undefined : d.id)}>{d.chunks}</button>
                  ) : (
                    ""
                  )}
                </td>
                {kb.embedding && <td className="n t3-data">{d.indexedAt && !d.error ? `${d.embedded}/${d.chunks}` : ""}</td>}
                <td className={d.error || d.embedError ? "kb-note err" : "kb-note t3-muted"}>
                  {d.error ?? d.embedError ?? (d.scannedPages ? t("kb.scannedNote", { pages: t("kb.scannedPages", { count: d.scannedPages }) }) : d.kind === "web" ? t("kb.webFetched", { date: fmtDate(d.fetchedAt) }) : KIND_NOTE[d.kind] ? t(KIND_NOTE[d.kind]!) : "")}
                  {d.tables || (d.kind === "pdf" && d.indexedAt) ? (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost kb-tables-btn" aria-pressed={tablesOf === d.id} onClick={() => setTablesOf(tablesOf === d.id ? undefined : d.id)}>
                      <T3Icon name="sheet" />
                      {d.tables ? t("kb.tables", { count: d.tables }) : t("kb.tablesWord")}
                    </button>
                  ) : null}
                </td>
                <td className="row-actions">
                  {d.kind === "web" && (
                    <button className="t3-icon-btn" title={t("kb.fetchAgain", { url: d.url ?? d.path })} onClick={() => void act(() => core.call("knowledge.refreshUrl", { kbId: kb.id, documentId: d.id }))}>
                      <T3Icon name="mcp-reload" />
                    </button>
                  )}
                  <button className="t3-icon-btn" title={t("kb.removeFrom", { name: fileName(d.path) })} onClick={() => void act(() => core.call("knowledge.removeDocument", { kbId: kb.id, documentId: d.id }))}>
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

      <LabsVectorMap kb={kb} onShowChunks={setChunksOf} />

      <TestSearch projectId={projectId} kb={kb} />
      </ViewBody>
    </>
  );
}

/** A new knowledge base is named after the project's folder, numbered when that name is taken. */
export function suggestedName(folder: string | null | undefined, bases: readonly { name: string }[] | undefined): string {
  const base = folderName(folder ?? "");
  if (!base) return "";
  let name = base;
  for (let n = 2; bases?.some((b) => b.name === name); n++) name = `${base} ${n}`;
  return name;
}

/** Screen 9, "Knowledge – sources": knowledge bases of the project, their documents and a test search. */
export function KnowledgeView() {
  const t = useT();
  const core = useCore();
  const { projectId, project } = useAppState();
  // The last known list at once (read at start), asked again in the background.
  const kbList = useCoreData("knowledge.list", projectId ? { projectId } : undefined);
  const bases = kbList.data;
  const setBases = kbList.set;
  const [selected, setSelected] = useState<string>();
  const [actionError, setError] = useState<string>();
  const error = actionError ?? kbList.error;
  // The create form, when open; `typed` is the name once the user writes one.
  const [creating, setCreating] = useState<{ typed?: string }>();

  const refreshList = kbList.refresh;
  const load = useCallback(() => refreshList().then((b) => { if (b) setError(undefined); }), [refreshList]);

  const kb = bases?.find((b) => b.id === selected) ?? bases?.[0];
  // Documents are read in the background: refresh while any is waiting or being read.
  const reading = bases?.some((b) => b.documents.some(busy)) ?? false;
  useActiveInterval(() => void load(), 1000, reading);

  const [newEmbedding, setNewEmbedding] = useState<{ accountId: string; model: string }>();
  const [withMeaning, setWithMeaning] = useState(false);
  const newName = creating && (creating.typed ?? suggestedName(project?.rootFolder, bases));
  const create = async () => {
    const name = newName?.trim();
    if (!name || !projectId) return;
    try {
      const b = await core.call("knowledge.create", { projectId, name, ...(withMeaning && newEmbedding ? { embedding: newEmbedding } : {}) });
      setWithMeaning(false);
      setNewEmbedding(undefined);
      setBases((cur) => [...(cur ?? []), b]);
      setSelected(b.id);
      setCreating(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const replace = (next: KnowledgeBase) => setBases((cur) => (cur ?? []).map((b) => (b.id === next.id ? next : b)));
  const showBase = !!project?.rootFolder && !!kb && newName === undefined;

  return (
    <ViewShell
      view="knowledge"
      label={t("kb.kbAria")}
      sideLabel={t("kb.bases")}
      className="kb-main"
      side={<>
        <div className="side-head">
          <span className="t3-label">{t("kb.bases")}</span>
          <button className="t3-icon-btn" title={t("kb.newKb")} disabled={!project?.rootFolder} onClick={() => setCreating({})}>
            <i className="codicon codicon-add" aria-hidden="true" />
          </button>
        </div>
        <div className="side-body">
          {bases?.length === 0 && <p className="t3-muted side-empty">{t("kb.noBases")}</p>}
          {bases?.map((b) => {
            const n = b.documents.length;
            const r = b.documents.filter((d) => d.status === "queued" || d.status === "parsing").length;
            const em = b.documents.filter((d) => d.status === "embedding").length;
            const errs = b.documents.filter((d) => d.status === "error").length;
            return (
              <button key={b.id} className="item" aria-current={b.id === kb?.id} onClick={() => setSelected(b.id)}>
                <span className="item-title">{b.name}</span>
                <span className="item-sub t3-faint">
                  {t("kb.documents", { count: n })}
                  {r ? `, ${t("kb.readingN", { n: r })}` : ""}
                  {em ? `, ${t("kb.embeddingN", { n: em })}` : ""}
                  {b.embedding ? `, ${t("kb.hybridLower")}` : ""}
                  {errs ? `, ${t("kb.withErrors", { n: errs })}` : ""}
                </span>
              </button>
            );
          })}
        </div>
      </>}
    >
      {!showBase && (project?.rootFolder && bases?.length === 0 && newName === undefined
        ? <ViewHeader title={t("app.railKnowledge")} lead={t("kb.noBasesYet")} />
        : <ViewHeader title={t("app.railKnowledge")} />)}
      {!showBase && (
      <ViewBody>
        {error && <p className="hint err">{error}</p>}
        {project && !project.rootFolder && <NoFolderNote text={t("kb.noFolder")} />}
        {project?.rootFolder && newName !== undefined && (
          <section className="t3-card kb-picker kb-create" aria-label={t("kb.newKb")}>
            <h2 className="t3-title">{t("kb.newKb")}</h2>
            <form className="kb-new" onSubmit={(e) => (e.preventDefault(), void create())}>
              <label className="t3-field grow">
                <span className="t3-label">{t("common.name")}</span>
                <input className="t3-input" autoFocus placeholder={t("kb.namePh")} aria-label={t("kb.nameAria")} value={newName} onChange={(e) => setCreating({ typed: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setCreating(undefined)} />
              </label>
            </form>
            <div className="t3-field">
              <span className="t3-label">{t("common.search")}</span>
              <label className="kb-radio"><input type="radio" name="kb-search" checked={!withMeaning} onChange={() => setWithMeaning(false)} /> {t("kb.keywordOnly")}</label>
              <label className="kb-radio"><input type="radio" name="kb-search" checked={withMeaning} onChange={() => setWithMeaning(true)} /> {t("kb.withMeaning")}</label>
            </div>
            {withMeaning && <EmbeddingPicker onSelect={setNewEmbedding} />}
            <div className="perm-actions">
              <button className="t3-btn t3-btn--primary" disabled={!newName.trim() || (withMeaning && !newEmbedding)} onClick={() => void create()}>{t("kb.createKb")}</button>
              <button className="t3-btn t3-btn--ghost" onClick={() => setCreating(undefined)}>{t("common.cancel")}</button>
            </div>
          </section>
        )}
        {project?.rootFolder && bases?.length === 0 && newName === undefined && (
          <p><button className="t3-btn t3-btn--primary" onClick={() => setCreating({})}>{t("kb.newKb")}</button></p>
        )}
      </ViewBody>
      )}
        {showBase && (
          <Fragment key={kb.id}>
            <BasePanel
              projectId={project.id}
              kb={kb}
              notice={error ? <p className="hint err">{error}</p> : null}
              onChange={replace}
              onDeleted={() => {
                setSelected(undefined);
                void load();
              }}
            />
          </Fragment>
        )}
    </ViewShell>
  );
}
