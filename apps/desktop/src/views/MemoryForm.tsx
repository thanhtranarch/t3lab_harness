import { MAX_MEMORY_CHARS, MEMORY_KINDS, type MemoryKind } from "@t3lab/protocol";
import { useState } from "react";

export interface MemoryDraft {
  body: string;
  kind: MemoryKind;
  /** true: this project; false: all projects. */
  inProject: boolean;
}

export const KIND_LABEL: Record<MemoryKind, string> = { fact: "Fact", preference: "Preference", decision: "Decision", glossary: "Term" };

/** Text, kind and scope of one memory. Used to add, edit and confirm "Remember this". */
export function MemoryForm({ initial, projectName, submitLabel, primary, onSave, onCancel }: {
  initial: MemoryDraft;
  projectName?: string;
  submitLabel: string;
  /** The view's main action: the primary button style. */
  primary?: boolean;
  onSave: (d: MemoryDraft) => Promise<void>;
  onCancel?: () => void;
}) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!d.body.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mem-form" onSubmit={(e) => (e.preventDefault(), void save())}>
      <label className="t3-field">
        <span className="t3-label">Memory</span>
        <textarea className="t3-textarea" rows={3} maxLength={MAX_MEMORY_CHARS} value={d.body} autoFocus onChange={(e) => setD({ ...d, body: e.target.value })}
          onKeyDown={(e) => e.key === "Escape" && onCancel?.()} placeholder="One short fact, e.g. Level names follow L01, L02." />
      </label>
      <div className="mem-form-row">
        <select className="t3-select" aria-label="Kind" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as MemoryKind })}>
          {MEMORY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select className="t3-select" aria-label="Scope" value={d.inProject ? "project" : "global"} onChange={(e) => setD({ ...d, inProject: e.target.value === "project" })}>
          {projectName !== undefined && <option value="project">This project ({projectName})</option>}
          <option value="global">All projects</option>
        </select>
        <span className="grow" />
        <button className={`t3-btn t3-btn--sm${primary ? " t3-btn--primary" : ""}`} type="submit" disabled={busy || !d.body.trim()}>{submitLabel}</button>
        {onCancel && <button className="t3-btn t3-btn--sm t3-btn--ghost" type="button" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </form>
  );
}
