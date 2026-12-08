import { fenceArtifactType, type ArtifactType } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { CopyButton } from "./CopyButton";
import { ARTIFACT_ICON } from "./ArtifactCard";
import { useT } from "../i18n";

/** The types a code block of an answer may become with "Open as artifact" (A16). */
export type FenceArtifactType = Exclude<ArtifactType, "code">;

export interface CodeBlockProps {
  lang: string;
  code: string;
  /**
   * "Open as artifact" (roadmap/e-artifacts.md A16): shown only for html, svg, mermaid, markdown
   * and csv blocks, and only where the caller passes this (the chat, not the artifact panel). The
   * promise rejects with the reason the artifact could not be made.
   */
  onOpenArtifact?: (type: FenceArtifactType) => Promise<unknown>;
}

/** A fenced code block of an answer, with its language, a Copy button and "Open as artifact". */
export function CodeBlock({ lang, code, onOpenArtifact }: CodeBlockProps) {
  const t = useT();
  const type = onOpenArtifact ? fenceArtifactType(lang) : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const open = () => {
    if (!type || !onOpenArtifact || busy) return;
    setBusy(true);
    setError(undefined);
    onOpenArtifact(type).then(
      () => live.current && setBusy(false),
      (e: Error) => live.current && (setBusy(false), setError(t("artifact.openAsFailed", { error: e.message }))),
    );
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="t3-label">{lang || "code"}</span>
        <span className="code-block-actions">
          {type && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={open} disabled={busy} title={t("artifact.openAsHint")}>
              <i className={`codicon codicon-${ARTIFACT_ICON[type]}`} aria-hidden="true" />
              {t("artifact.openAs")}
            </button>
          )}
          <CopyButton text={code} />
        </span>
      </div>
      <pre className="t3-data"><code>{code}</code></pre>
      {error && <p className="hint warn code-block-error" role="alert">{error}</p>}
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
