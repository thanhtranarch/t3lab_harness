import type { KnowledgeBase, KnowledgeDocument, KnowledgeTable, KnowledgeTables } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { ScanTablesPanel } from "./ScanTablesPanel";

/** One extracted table: page button (opens the sheet with the table outlined), header and rows. */
export function TableView({ n, t, onOpen }: { n: number; t: KnowledgeTable; onOpen?: () => void }) {
  const [head, ...body] = t.rows;
  return (
    <figure className="kb-table">
      <figcaption className="kb-hit-head">
        <span className="t3-label">Table {n}</span>
        <span className="t3-faint t3-data">page {t.page}, {t.rows.length} rows x {head?.length ?? 0} columns{t.truncated ? ", cut" : ""}</span>
        <span className="grow" />
        {onOpen && (
          <button className="t3-btn t3-btn--sm ref-btn" onClick={onOpen}>
            <i className="codicon codicon-go-to-file" aria-hidden="true" />
            Open page {t.page}
          </button>
        )}
      </figcaption>
      <div className="kb-table-scroll">
        <table className="t3-table">
          <thead><tr>{head?.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}

/** Tables found in a PDF of the base (stored as markdown chunks for search and as CSV for tables.extract). */
export function TablesPanel({ kb, doc, onClose }: { kb: KnowledgeBase; doc: KnowledgeDocument; onClose: () => void }) {
  const core = useCore();
  const { openDrawing } = useAppState();
  const [data, setData] = useState<KnowledgeTables>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("knowledge.tables", { kbId: kb.id, documentId: doc.id }).then(setData, (e: Error) => setError(e.message));
  }, [core, kb.id, doc.id, doc.tables]);
  const name = doc.path.split("/").pop() ?? doc.path;
  return (
    <section className="kb-chunks" aria-label={`Tables of ${name}`}>
      <div className="kb-hit-head">
        <h2 className="t3-title section kb-chunks-title">Tables of {name}</h2>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Close</button>
      </div>
      <p className="t3-muted hint">Ruled tables of the text layer, read with pdfplumber, and tables of scanned pages below. Agents search them as markdown and get them as CSV with tables.extract.</p>
      {error && <p className="hint err">{error}</p>}
      {data && !data.tables.length && <p className="t3-muted hint">No ruled tables in the text layer.</p>}
      {data?.tables.map((t, i) => <TableView key={i} n={i + 1} t={t} onOpen={() => openDrawing({ path: doc.path, page: t.page, box: t.box, label: `${name}, p. ${t.page}, table ${i + 1}` })} />)}
      {doc.kind === "pdf" && (
        <ScanTablesPanel
          projectId={kb.projectId}
          path={doc.path}
          kbId={kb.id}
          onOpen={(t, n) => openDrawing({ path: doc.path, page: t.page, box: t.box, label: `${name}, p. ${t.page}, table ${(data?.tables.length ?? 0) + n}` })}
        />
      )}
    </section>
  );
}
