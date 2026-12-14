import type { CheckResult, ReportFile, ReportFormat, ReportSource } from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { FolderField } from "./FolderField";
import { PostToTeamsButton } from "./TeamsPanel";
import { DOT } from "./Dots";

/** Saves a file the Core sent (base64) through the browser download. */
export function downloadFile(f: Pick<ReportFile, "name" | "mime" | "base64">): void {
  const bin = atob(f.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FORMATS: { id: ReportFormat; label: string; title: MessageKey }[] = [
  { id: "csv", label: "CSV", title: "issues.csvTitle" },
  { id: "pdf", label: "PDF", title: "issues.pdfTitle" },
  { id: "bcf", label: "BCF", title: "issues.bcfTitle" },
  { id: "xlsx", label: "XLSX", title: "issues.xlsxTitle" },
];

export interface ExportButtonsViewProps {
  label?: string;
  busy?: ReportFormat;
  note?: string;
  error?: string;
  onExport: (f: ReportFormat) => void;
  /** More actions after the formats ("Post to Teams"). */
  extra?: ReactNode;
}

/** "Export issues: CSV PDF BCF XLSX" — quiet buttons; the view's primary action stays Apply. */
export function ExportButtonsView({ label: labelProp, busy, note, error, onExport, extra }: ExportButtonsViewProps) {
  const t = useT();
  const label = labelProp ?? t("summary.exportIssues");
  return (
    <div className="export-row" role="group" aria-label={label}>
      <span className="t3-label">{label}</span>
      {FORMATS.map((f) => (
        <button key={f.id} type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t(f.title)} disabled={!!busy} onClick={() => onExport(f.id)}>
          <i className="codicon codicon-export" aria-hidden="true" />
          {busy === f.id ? "…" : f.label}
        </button>
      ))}
      {extra}
      {note && <span className="t3-faint hint t3-data" role="status">{note}</span>}
      {error && <span className="hint err" role="alert">{error}</span>}
    </div>
  );
}

/** Export buttons that ask the Core for the file and download it; with a project, also "Post to Teams". */
export function ExportButtons({ source, label, projectId }: { source: ReportSource; label?: string; projectId?: string }) {
  const t = useT();
  const core = useCore();
  const [busy, setBusy] = useState<ReportFormat>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const run = async (format: ReportFormat) => {
    setBusy(format);
    setError(undefined);
    setNote(undefined);
    try {
      const f = await core.call("report.export", { source, format });
      downloadFile(f);
      setNote(`${t("issues.items", { count: f.issues })}${f.file ? `${DOT}${t("issues.alsoSaved", { file: f.file })}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };
  return <ExportButtonsView {...(label ? { label } : {})} {...(busy ? { busy } : {})} {...(note ? { note } : {})} {...(error ? { error } : {})} onExport={(f) => void run(f)} {...(projectId ? { extra: <PostToTeamsButton projectId={projectId} source={source} /> } : {})} />;
}

/**
 * "Apply to a copy" (5.8): a folder field (empty = the default) and one secondary button. The
 * originals stay as they are; Revit saves a copy of the model with the changes and closes it.
 */
export function ApplyToCopy({ target, defaultHint, busy, onApply }: { target: "files" | "revit"; defaultHint: string; busy: boolean; onApply: (folder?: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState("");
  if (!open) return <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => setOpen(true)} title={target === "revit" ? t("issues.copyRevitTitle") : t("issues.copyFilesTitle")}>{t("issues.applyToCopy")}</button>;
  return (
    <div className="copy-form">
      <label className="t3-field">
        <span className="t3-label">{target === "revit" ? t("issues.modelCopyFolder") : t("issues.copyFolder")}</span>
        <FolderField value={folder} onChange={setFolder} placeholder={defaultHint} aria-label={t("issues.copyFolder")} />
      </label>
      <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onApply(folder.trim() || undefined)}>{target === "revit" ? t("issues.saveCopy") : t("issues.writeCopy")}</button>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
    </div>
  );
}

/** The set's state for its tag. */
export const SET_STATE: Record<"open" | "applied" | "applied-to-copy" | "discarded", MessageKey> = { open: "issues.stateOpen", applied: "cs.applied", "applied-to-copy": "issues.stateCopy", discarded: "cs.discarded" };

const CHECK_STATUS: Record<CheckResult["status"], [string, MessageKey]> = {
  passed: ["t3-status--ok", "issues.passed"],
  failed: ["t3-status--warn", "common.failed"],
  error: ["t3-status--err", "issues.couldNotRun"],
  skipped: ["t3-status--ring", "issues.skipped"],
};

/**
 * Checks that ran after Apply (checks.json of the project): one row per check with what failed —
 * element ids (Select in Revit when `onSelect` is given) or files and lines.
 */
export function CheckResults({ checks, onSelect }: { checks: CheckResult[]; onSelect?: (elementIds: number[]) => void }) {
  const t = useT();
  if (!checks.length) return null;
  return (
    <div className="checks" aria-label={t("issues.checksAfter")}>
      <span className="t3-label">{t("issues.checksAfter")}</span>
      <table className="t3-table checks-table">
        <tbody>
          {checks.map((c) => {
            const [cls, labelKey] = CHECK_STATUS[c.status];
            const label = t(labelKey);
            const ids = c.failures.flatMap((f) => (f.elementId !== undefined ? [f.elementId] : []));
            return (
              <tr key={c.checkId}>
                <td>{c.name}</td>
                <td><span className={`t3-status ${cls}`}>{label}</span></td>
                <td>
                  <span className="t3-muted">{c.message}</span>
                  {c.failures.length > 0 && (
                    <ul className="check-fails t3-data">
                      {c.failures.slice(0, 20).map((f, i) => (
                        <li key={i}>
                          {f.elementId !== undefined ? (
                            onSelect ? <button className="rv-id t3-data" title={t("cs.selectInRevit")} onClick={() => onSelect([f.elementId!])}>{f.elementId}</button> : <span>{f.elementId}</span>
                          ) : (
                            <span>{f.path}{f.line ? `:${f.line}` : ""}</span>
                          )}{" "}
                          <span className="t3-muted">{f.message}</span>
                        </li>
                      ))}
                      {c.failed > 20 && <li className="t3-faint">{t("issues.moreInExport", { count: c.failed - 20 })}</li>}
                    </ul>
                  )}
                  {onSelect && ids.length > 1 && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onSelect(ids)}>{t("issues.selectN", { n: ids.length })}</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
