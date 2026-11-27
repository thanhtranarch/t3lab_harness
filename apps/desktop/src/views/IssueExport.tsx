import type { CheckResult, ReportFile, ReportFormat, ReportSource } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";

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

const FORMATS: { id: ReportFormat; label: string; title: string }[] = [
  { id: "csv", label: "CSV", title: "Issue list as CSV (opens in Excel)" },
  { id: "pdf", label: "PDF", title: "Issue list as a PDF to send to the team" },
  { id: "bcf", label: "BCF", title: "BCF 2.1 file for Revit, Navisworks, BIMcollab or Solibri: one topic per issue, with the element" },
];

export interface ExportButtonsViewProps {
  label?: string;
  busy?: ReportFormat;
  note?: string;
  error?: string;
  onExport: (f: ReportFormat) => void;
}

/** "Export issues: CSV PDF BCF" — quiet buttons; the view's primary action stays Apply. */
export function ExportButtonsView({ label = "Export issues", busy, note, error, onExport }: ExportButtonsViewProps) {
  return (
    <div className="export-row" role="group" aria-label={label}>
      <span className="t3-label">{label}</span>
      {FORMATS.map((f) => (
        <button key={f.id} type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={f.title} disabled={!!busy} onClick={() => onExport(f.id)}>
          <i className="codicon codicon-export" aria-hidden="true" />
          {busy === f.id ? "…" : f.label}
        </button>
      ))}
      {note && <span className="t3-faint hint t3-data" role="status">{note}</span>}
      {error && <span className="hint err" role="alert">{error}</span>}
    </div>
  );
}

/** Export buttons that ask the Core for the file and download it. */
export function ExportButtons({ source, label }: { source: ReportSource; label?: string }) {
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
      setNote(`${f.issues} ${f.issues === 1 ? "item" : "items"}${f.file ? ` · also saved as ${f.file}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };
  return <ExportButtonsView {...(label ? { label } : {})} {...(busy ? { busy } : {})} {...(note ? { note } : {})} {...(error ? { error } : {})} onExport={(f) => void run(f)} />;
}

/**
 * "Apply to a copy" (5.8): a folder field (empty = the default) and one secondary button. The
 * originals stay as they are; Revit saves a copy of the model with the changes and closes it.
 */
export function ApplyToCopy({ target, defaultHint, busy, onApply }: { target: "files" | "revit"; defaultHint: string; busy: boolean; onApply: (folder?: string) => void }) {
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState("");
  if (!open) return <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => setOpen(true)} title={target === "revit" ? "Save a copy of the model with these changes; the open document stays unchanged" : "Write the changed files into a copy folder; the project files stay unchanged"}>Apply to a copy…</button>;
  return (
    <div className="copy-form">
      <label className="t3-field">
        <span className="t3-label">{target === "revit" ? "Folder for the model copy" : "Copy folder"}</span>
        <input className="t3-input t3-data" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={defaultHint} aria-label="Copy folder" />
      </label>
      <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onApply(folder.trim() || undefined)}>{target === "revit" ? "Save the copy" : "Write the copy"}</button>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

/** The set's state for its tag. */
export const SET_STATE: Record<"open" | "applied" | "applied-to-copy" | "discarded", string> = { open: "Open", applied: "Applied", "applied-to-copy": "Applied to a copy", discarded: "Discarded" };

const CHECK_STATUS: Record<CheckResult["status"], [string, string]> = {
  passed: ["t3-status--ok", "Passed"],
  failed: ["t3-status--warn", "Failed"],
  error: ["t3-status--err", "Could not run"],
  skipped: ["t3-status--ring", "Skipped"],
};

/**
 * Checks that ran after Apply (checks.json of the project): one row per check with what failed —
 * element ids (Select in Revit when `onSelect` is given) or files and lines.
 */
export function CheckResults({ checks, onSelect }: { checks: CheckResult[]; onSelect?: (elementIds: number[]) => void }) {
  if (!checks.length) return null;
  return (
    <div className="checks" aria-label="Checks after Apply">
      <span className="t3-label">Checks after Apply</span>
      <table className="t3-table checks-table">
        <tbody>
          {checks.map((c) => {
            const [cls, label] = CHECK_STATUS[c.status];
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
                            onSelect ? <button className="rv-id t3-data" title="Select in Revit" onClick={() => onSelect([f.elementId!])}>{f.elementId}</button> : <span>{f.elementId}</span>
                          ) : (
                            <span>{f.path}{f.line ? `:${f.line}` : ""}</span>
                          )}{" "}
                          <span className="t3-muted">{f.message}</span>
                        </li>
                      ))}
                      {c.failed > 20 && <li className="t3-faint">{c.failed - 20} more in the export</li>}
                    </ul>
                  )}
                  {onSelect && ids.length > 1 && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onSelect(ids)}>Select {ids.length} in Revit</button>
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
