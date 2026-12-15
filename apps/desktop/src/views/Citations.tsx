import type { DrawingRef, KnowledgeChunk, KnowledgeCitation, KnowledgeToolResult } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { answerSentences, citationOpen, citationPlace } from "../core/citations";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { renderMarkdownText } from "./inlineMarkdown";
import { T3Icon } from "./T3Icon";

/** One chip [n]; a click opens the passage with its document, page and section. */
function CitationChip({ c, onOpenRef, onOpenFile }: { c: KnowledgeCitation; onOpenRef: (r: DrawingRef) => void; onOpenFile: (c: KnowledgeCitation) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const how = citationOpen(c);
  return (
    <span className="cite" ref={box}>
      <button type="button" className="cite-chip t3-data" aria-expanded={open} aria-label={t("cite.sourceAt", { n: c.n, place: citationPlace(c) })} title={citationPlace(c)} onClick={() => setOpen((x) => !x)}>
        {c.n}
      </button>
      {open && (
        <span className="cite-pop" role="dialog" aria-label={t("cite.source", { n: c.n })}>
          <span className="cite-pop-head">
            <span className="cite-chip cite-chip--static t3-data" aria-hidden="true">{c.n}</span>
            <b className="cite-pop-doc">{c.title || citationPlace(c)}</b>
          </span>
          <span className="t3-data t3-faint cite-pop-where">{citationPlace(c)}</span>
          {c.heading && <span className="t3-muted cite-pop-heading">{c.heading}</span>}
          <span className="cite-pop-text">{c.text}</span>
          <span className="cite-pop-foot">
            {c.rerankedBy && <span className="t3-tag" title={c.rerankScore !== undefined ? t("cite.relevance", { score: c.rerankScore.toFixed(2) }) : undefined}>{t("cite.rerankedBy", { model: c.rerankedBy })}</span>}
            <span className="grow" />
            {how === "sheet" && c.ref && (
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => (setOpen(false), onOpenRef(c.ref!))}>
                <T3Icon name="pdf" /> {t("cite.openSheet")}
              </button>
            )}
            {how === "web" && (
              <a className="t3-btn t3-btn--sm" href={c.url ?? c.path} target="_blank" rel="noopener noreferrer">
                <i className="codicon codicon-link-external" aria-hidden="true" /> {t("cite.openPage")}
              </a>
            )}
            {how !== "sheet" && (
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => (setOpen(false), onOpenFile(c))}>
                <i className="codicon codicon-go-to-file" aria-hidden="true" /> {t("cite.openFile")}
              </button>
            )}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * An answer with its citation markers as chips. A marker with no passage in the run stays plain
 * text, flagged "unverified citation". With "Answer only from sources", sentences without a
 * valid marker are marked "no source".
 */
export function AnswerText({ text, citations, grounded, onOpenRef, onOpenFile }: {
  text: string;
  citations: Map<number, KnowledgeCitation>;
  grounded: boolean;
  onOpenRef: (r: DrawingRef) => void;
  onOpenFile: (c: KnowledgeCitation) => void;
}) {
  const t = useT();
  if (!citations.size && !grounded && !/\[\d/.test(text)) return <>{renderMarkdownText(text)}</>;
  return (
    <>
      {answerSentences(text, citations, grounded).map((s, i) => {
        const body = s.parts.map((p, j) =>
          p.kind === "text" ? (
            <span key={j}>{renderMarkdownText(p.text)}</span>
          ) : p.kind === "cite" ? (
            <CitationChip key={j} c={p.citation} onOpenRef={onOpenRef} onOpenFile={onOpenFile} />
          ) : (
            <span key={j} className="cite-unverified t3-data" title={t("cite.unverifiedTitle")}>
              {p.raw}<span className="sr-only"> {t("cite.unverified")}</span>
            </span>
          ),
        );
        return s.noSource ? (
          <span key={i} className="no-source" title={t("cite.noSourceTitle")}>
            {body}
            <span className="no-source-tag" aria-label={t("cite.noSource")}>{t("cite.noSource")}</span>
          </span>
        ) : (
          <span key={i}>{body}</span>
        );
      })}
    </>
  );
}

/** Under a knowledge.search tool row: the queries that ran, the reranker and what was dropped. */
export function KnowledgeRowNote({ k }: { k: KnowledgeToolResult }) {
  const t = useT();
  return (
    <div className="kb-row-note t3-faint">
      <span className="t3-label">{t("cite.queries")}</span>
      {k.queries.map((q, i) => (
        <span key={i} className="kb-query t3-data">{q}</span>
      ))}
      {k.rerankedBy && <span className="t3-tag">{t("cite.rerankedBy", { model: k.rerankedBy })}</span>}
      {k.dropped > 0 && <span>{t("cite.weakDropped", { count: k.dropped })}</span>}
      {!k.citations.length && <span>{t("cite.noPassages")}</span>}
    </div>
  );
}

/** "Open file" for Word, Excel, text and web documents: the document's passages, with the cited one highlighted. */
export function SourcePanel({ c, onClose }: { c: KnowledgeCitation; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const [chunks, setChunks] = useState<KnowledgeChunk[]>();
  const [error, setError] = useState<string>();
  const mark = useRef<HTMLLIElement>(null);
  useEffect(() => {
    setChunks(undefined);
    core.call("knowledge.chunks", { kbId: c.kbId, documentId: c.documentId, offset: 0, limit: 200 }).then((p) => setChunks(p.chunks), (e: Error) => setError(e.message));
  }, [core, c.kbId, c.documentId]);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [chunks]);
  const found = chunks?.some((x) => x.id === c.chunkId);
  return (
    <aside className="review source-panel" aria-label={t("cite.source", { n: c.n })}>
      <div className="review-head">
        <span className="cite-chip cite-chip--static t3-data" aria-hidden="true">{c.n}</span>
        <h2 className="source-title">{c.title || citationPlace(c)}</h2>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("common.close")} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-data t3-faint source-path">{c.kind === "web" ? (c.url ?? c.path) : c.path}</p>
      {error && <p className="hint err">{error}</p>}
      {!chunks && !error && <p className="t3-muted hint">{t("cite.readingDoc")}</p>}
      {chunks && !found && <pre className="source-chunk source-chunk--cited">{c.text}</pre>}
      <ol className="source-chunks">
        {chunks?.map((x) => (
          <li key={x.id} ref={x.id === c.chunkId ? mark : undefined} className={`source-chunk${x.id === c.chunkId ? " source-chunk--cited" : ""}`}>
            {x.heading && <span className="t3-faint source-heading">{x.heading}</span>}
            <span className="source-text">{x.text}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}
