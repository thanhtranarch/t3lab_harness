import { CopyButton } from "./CopyButton";
import { useT } from "../i18n";

/** A fenced code block of an answer, with its language and a Copy button. */
export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="t3-label">{lang || "code"}</span>
        <CopyButton text={code} />
      </div>
      <pre className="t3-data"><code>{code}</code></pre>
    </div>
  );
}

/** A Markdown table of an answer as a table, with "Copy table" (cells for Excel). */
export function AnswerTable({ rows }: { rows: string[][] }) {
  const t = useT();
  const [head, ...body] = rows;
  return (
    <div className="md-table">
      <div className="md-table-scroll">
        <table className="t3-table">
          <thead><tr>{head?.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <CopyButton rows={rows} label={t("clip.copyTable")} />
    </div>
  );
}
