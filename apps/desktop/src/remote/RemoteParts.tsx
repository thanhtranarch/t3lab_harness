/**
 * Phone views for "a paired phone may run everything" (docs/architecture.md 9.7): the agent and
 * model picker, the actions sheet, the Revit change set review as cards, the batch write review
 * and the batch list and report. Pure views: the containers in RemoteRuns.tsx call the Core.
 */
import {
  BATCH_WORKSHARED_NOTE, batchCopyFolder, batchCounts, revitDocumentName,
  type AgentDescriptor, type BatchFile, type BatchRun, type ChangeSet, type ModelInfo, type ProviderAccount, type RevitChangeItem,
} from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import { changeSummary } from "../core/thread";

/** A bottom sheet over the phone view: a title, a close button and its body. */
export function RemoteSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="remote-sheet-wrap">
      <button className="remote-sheet-backdrop" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <section className="remote-sheet" role="dialog" aria-label={title}>
        <div className="remote-sheet-head">
          <span className="t3-label">{title}</span>
          <span className="grow" />
          <button className="t3-icon-btn" title="Close" onClick={onClose}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        <div className="remote-sheet-body">{children}</div>
      </section>
    </div>
  );
}

/** The choice a phone sends with chat.send: an agent, and for the Assistant a provider account and model. */
export interface ModelPick {
  agentId: string;
  accountId: string;
  model: string;
}

/** "Agent and model": the agent, and for agents that use the Harness's models the provider and a live model. */
export function ModelPickerView({ agents, accounts, models, modelsError, value, onChange, onDone }: {
  agents: AgentDescriptor[];
  accounts: Pick<ProviderAccount, "id" | "label">[];
  /** The live list of the chosen account; undefined while it loads. */
  models: ModelInfo[] | undefined;
  modelsError?: string | undefined;
  value: ModelPick;
  onChange: (v: ModelPick) => void;
  onDone: () => void;
}) {
  const agent = agents.find((a) => a.id === value.agentId);
  const usesModel = !agent || agent.caps.choosesModel;
  return (
    <div className="remote-form">
      {agents.length > 1 && (
        <label className="t3-field">
          <span className="t3-label">Agent</span>
          <select className="t3-select" aria-label="Agent" value={value.agentId} onChange={(e) => onChange({ ...value, agentId: e.target.value })}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {usesModel ? (
        <>
          <label className="t3-field">
            <span className="t3-label">Provider</span>
            <select className="t3-select" aria-label="Provider" value={value.accountId} onChange={(e) => onChange({ ...value, accountId: e.target.value, model: "" })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <label className="t3-field">
            <span className="t3-label">Model</span>
            <select className="t3-select" aria-label="Model" value={value.model} disabled={!models?.length} onChange={(e) => onChange({ ...value, model: e.target.value })}>
              {!models?.length && <option value="">{modelsError ? "Not reachable" : models ? "No models" : "Loading models"}</option>}
              {models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
          <p className="t3-faint hint">The list comes from the provider now. Keys and accounts are set up at the PC.</p>
        </>
      ) : (
        <p className="t3-muted hint">{agent?.name ?? "This agent"} uses its own sign-in and model.</p>
      )}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={usesModel && !value.model} onClick={onDone}>Use this model</button>
      </div>
    </div>
  );
}

/** Short label of a pick for the composer: "Fake Agent" or "mock-echo". */
export function pickLabel(v: ModelPick | undefined, agents: AgentDescriptor[]): string | undefined {
  if (!v) return undefined;
  const a = agents.find((x) => x.id === v.agentId);
  if (a && !a.caps.choosesModel) return a.name;
  return v.model || undefined;
}

/** The chat's "More" sheet: pipeline, parallel and handoff. */
export function ChatActionsView({ canHandOff, onPick }: { canHandOff: boolean; onPick: (kind: "pipeline" | "parallel" | "handoff") => void }) {
  const row = (kind: "pipeline" | "parallel" | "handoff", icon: string, label: string, sub: string, disabled = false) => (
    <li>
      <button className="remote-row remote-action" disabled={disabled} onClick={() => onPick(kind)}>
        <span className="remote-row-title"><i className={`codicon ${icon}`} aria-hidden="true" /> {label}</span>
        <span className="t3-faint remote-row-sub">{sub}</span>
      </button>
    </li>
  );
  return (
    <ul className="remote-list">
      {row("pipeline", "codicon-list-ordered", "Run pipeline", "A saved chain of agents; each gets the previous output")}
      {row("parallel", "codicon-split-horizontal", "Run in parallel", "2 to 4 agents answer, a judge picks one")}
      {row("handoff", "codicon-arrow-swap", "Hand off to…", canHandOff ? "Another agent continues this chat" : "Send a message first", !canHandOff)}
    </ul>
  );
}

const show = (v: string | null) => (v === null || v === "" ? "—" : v);
const ITEM_STATE: Record<RevitChangeItem["status"], [string, string]> = {
  pending: ["t3-status--warn", "Staged"],
  applied: ["t3-status--ok", "Applied"],
  copied: ["t3-status--ok", "In the copy"],
  conflict: ["t3-status--warn", "Skipped: changed in Revit"],
  failed: ["t3-status--err", "Failed"],
  discarded: ["t3-status--ring", "Not applied"],
};

/** Revit items grouped by element, in the order of the set. */
export function byElement(items: RevitChangeItem[]): { elementId: number; category: string | null; name: string | null; items: RevitChangeItem[] }[] {
  const out = new Map<number, { elementId: number; category: string | null; name: string | null; items: RevitChangeItem[] }>();
  for (const i of items) {
    let g = out.get(i.elementId);
    if (!g) out.set(i.elementId, (g = { elementId: i.elementId, category: i.category, name: i.elementName, items: [] }));
    g.items.push(i);
  }
  return [...out.values()];
}

/**
 * The Revit change set review on a phone: the desktop table collapsed to one card per element
 * (element, parameter, before → after, warnings, tick to leave out), then Apply and Discard.
 * Apply makes one item in Revit's Undo list, as at the PC.
 */
export function RevitReviewCards({ changeSet: cs, busy, error, note, onExclude, onApply, onDiscard, onSelect }: {
  changeSet: ChangeSet;
  busy?: boolean;
  error?: string | undefined;
  note?: string | undefined;
  onExclude: (itemId: string, excluded: boolean) => void;
  onApply: () => void;
  onDiscard: () => void;
  onSelect?: () => void;
}) {
  const items = cs.items.filter((i): i is RevitChangeItem => i.kind === "revit");
  const sum = changeSummary(cs);
  const open = cs.state === "open";
  const doc = cs.document;
  const elements = new Set(items.filter((i) => i.status === "pending" && !i.excluded).map((i) => i.elementId)).size;
  const applied = items.filter((i) => i.status === "applied").length;
  return (
    <div className="remote-rv" aria-label={`Revit changes${doc ? ` in ${revitDocumentName(doc)}` : ""}`} role="region">
      <p className="t3-muted hint">
        <span className="t3-data">{doc ? `${revitDocumentName(doc)}${doc.version ? ` (Revit ${doc.version})` : ""}` : "Revit"}</span>
        {open ? " · Nothing here is in the model yet. Apply makes one item in Revit's Undo list." : cs.state === "applied" ? ` · Applied ${applied} ${applied === 1 ? "change" : "changes"}${cs.undoName ? ` as "${cs.undoName}"` : ""}. You can undo it in Revit.` : cs.state === "applied-to-copy" ? ` · Applied to a copy${cs.copy ? `: ${cs.copy.path}` : ""}. The open document is unchanged.` : " · Discarded."}
        {cs.note && ` ${cs.note}`}
      </p>
      {byElement(items).map((g) => (
        <section key={g.elementId} className="t3-card remote-rv-card" aria-label={`Element ${g.elementId}`}>
          <div className="remote-rv-head">
            <b className="t3-data">{g.elementId}</b>
            <span className="t3-muted remote-rv-name">{[g.category, g.name].filter(Boolean).join(" · ")}</span>
          </div>
          {g.items.map((i) => {
            const [cls, label] = i.status === "pending" && i.excluded ? ["t3-status--ring", "Left out"] : ITEM_STATE[i.status];
            return (
              <div key={i.id} className={`remote-rv-row${i.excluded ? " rv-out" : ""}`}>
                <span className="t3-label">{i.parameter}</span>
                <span className="t3-data rv-val"><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span></span>
                <span className="remote-rv-foot">
                  <span className={`t3-status ${cls}`}>{label}</span>
                  <span className="grow" />
                  {open && i.status === "pending" && (
                    <label className="remote-tick">
                      <input type="checkbox" checked={!!i.excluded} disabled={busy} aria-label={`Leave out ${i.parameter} of ${i.elementId}`} onChange={(e) => onExclude(i.id, e.target.checked)} /> Leave out
                    </label>
                  )}
                </span>
                {i.warnings.map((w, k) => <span key={k} className="hint warn">{w}</span>)}
                {i.message && <span className={`hint ${i.status === "failed" ? "err" : "warn"}`}>{i.message}</span>}
              </div>
            );
          })}
        </section>
      ))}
      {note && <p className="t3-muted hint" role="status">{note}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {open && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0} onClick={onApply}>
            Apply {sum.pending} {sum.pending === 1 ? "change" : "changes"} to {elements} {elements === 1 ? "element" : "elements"}
          </button>
        )}
        {onSelect && <button className="t3-btn t3-btn--sm" disabled={busy || !items.length} onClick={onSelect}>Select in Revit</button>}
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onDiscard}>Discard</button>}
      </div>
    </div>
  );
}

const BATCH_STATE: Record<BatchRun["state"], [string, string]> = {
  proposed: ["t3-status--ring", "Proposed"],
  running: ["t3-status--run", "Running"],
  review: ["t3-status--warn", "Waiting for review"],
  applying: ["t3-status--run", "Applying"],
  done: ["t3-status--ok", "Done"],
  applied: ["t3-status--ok", "Applied"],
  cancelled: ["t3-status--ring", "Cancelled"],
};
const FILE_STATE: Record<BatchFile["status"], [string, string]> = {
  waiting: ["t3-status--ring", "Waiting"],
  running: ["t3-status--run", "Open in Revit"],
  done: ["t3-status--ok", "Done"],
  refused: ["t3-status--warn", "Refused"],
  failed: ["t3-status--err", "Failed"],
  cancelled: ["t3-status--ring", "Cancelled"],
  applied: ["t3-status--ok", "Applied"],
  skipped: ["t3-status--ring", "Left out"],
};

export function batchLine(b: BatchRun): string {
  const c = batchCounts(b);
  const parts = [`${b.files.length} ${b.files.length === 1 ? "file" : "files"}`];
  for (const [k, label] of [["done", "done"], ["applied", "applied"], ["failed", "failed"], ["refused", "refused"], ["waiting", "waiting"]] as const) if (c[k]) parts.push(`${c[k]} ${label}`);
  return parts.join(" · ");
}

/** The batch list on a phone: newest first, with its state. */
export function BatchListView({ batches, onOpen }: { batches: BatchRun[] | undefined; onOpen: (id: string) => void }) {
  if (!batches) return <p className="t3-muted">Loading…</p>;
  if (!batches.length) return <p className="t3-muted">No batch yet. Make the first one at the PC (Revit → Batch); a phone runs it again from here.</p>;
  return (
    <ul className="remote-list">
      {batches.map((b) => {
        const [cls, label] = BATCH_STATE[b.state];
        return (
          <li key={b.id}>
            <button className="remote-row" onClick={() => onOpen(b.id)}>
              <span className="remote-row-title">{b.title}</span>
              <span className="t3-faint remote-row-sub">
                <span>{batchLine(b)}</span>
                <span className={`t3-status ${cls}`}>{label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One batch on a phone: progress, the report (each file with its state and values) and the
 * one action that fits its state: Start (proposed), Run again (finished), Stop (running).
 * A write batch in review shows its review (BatchWriteReviewView) instead.
 */
export function BatchDetailView({ b, busy, error, canStart, onStart, onRerun, onCancel }: {
  b: BatchRun; busy?: boolean; error?: string | undefined; canStart: boolean; onStart: () => void; onRerun: () => void; onCancel: () => void;
}) {
  const [cls, label] = BATCH_STATE[b.state];
  const finished = b.files.filter((f) => f.status !== "waiting" && f.status !== "running").length;
  const running = b.state === "running" || b.state === "applying";
  return (
    <div className="remote-batch">
      <div className="remote-head">
        <h2 className="t3-title">{b.title}</h2>
        <span className="grow" />
        <span className={`t3-status ${cls}`}>{label}</span>
      </div>
      <p className="t3-faint hint">
        {b.task.kind === "check" ? `Checks: ${b.task.checks.join(", ")}` : `${b.task.rules.length} write ${b.task.rules.length === 1 ? "rule" : "rules"}`}
        {b.revitVersion ? ` · Revit ${b.revitVersion}` : ""} · proposed by {b.proposedBy}
      </p>
      {running && (
        <div className="remote-progress" role="progressbar" aria-valuemin={0} aria-valuemax={b.files.length} aria-valuenow={finished} aria-label="Files done">
          <span style={{ width: `${b.files.length ? (100 * finished) / b.files.length : 0}%` }} />
        </div>
      )}
      {b.message && <p className="t3-muted hint">{b.message}</p>}
      <ul className="remote-list" aria-label="Report">
        {b.files.map((f) => {
          const [fc, fl] = FILE_STATE[f.status];
          return (
            <li key={f.path} className="remote-file">
              <span className="remote-row-title">{f.name}</span>
              <span className="t3-faint remote-row-sub">
                <span className={`t3-status ${fc}`}>{fl}</span>
                {f.durationMs !== undefined && <span className="t3-data">{(f.durationMs / 1000).toFixed(1)} s</span>}
              </span>
              {f.values?.length ? <span className="t3-data t3-faint remote-values">{f.values.map((v) => `${v.check} ${v.metric}: ${v.value}`).join(" · ")}</span> : null}
              {f.rows?.length ? <span className="t3-data t3-faint remote-values">{f.rows.length} {f.rows.length === 1 ? "change" : "changes"} staged</span> : null}
              {f.message && <span className={`hint ${f.status === "failed" ? "err" : "warn"}`}>{f.message}</span>}
              {f.savedTo && <span className="t3-data t3-faint remote-values">Saved to {f.savedTo}</span>}
            </li>
          );
        })}
      </ul>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {b.state === "proposed" && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !canStart} onClick={onStart}>Start batch</button>}
        {(b.state === "done" || b.state === "applied" || b.state === "cancelled") && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !canStart} onClick={onRerun}>Run again</button>}
        {running && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={onCancel}>Stop after this file</button>}
      </div>
      {!canStart && (b.state === "proposed" || b.state === "done" || b.state === "applied" || b.state === "cancelled") && <p className="t3-faint hint">This device may not start batches.</p>}
    </div>
  );
}

/**
 * A write batch in review on a phone: each file with its staged changes and a tick to leave it
 * out, then Apply (a copy into the batch's default folder, or in place) and Discard.
 */
export function BatchWriteReviewView({ b, busy, error, onExclude, onApply, onDiscard }: {
  b: BatchRun; busy?: boolean; error?: string | undefined;
  onExclude: (path: string, excluded: boolean) => void;
  onApply: (save: { mode: "copy"; folder: string } | { mode: "inPlace" }) => void;
  onDiscard: () => void;
}) {
  const [mode, setMode] = useState<"copy" | "inPlace">("copy");
  const folder = batchCopyFolder(b);
  const upgraded = b.files.some((f) => f.upgraded);
  const toApply = b.files.filter((f) => f.status === "done" && !f.excluded && f.rows?.some((r) => r.status === "pending"));
  const rows = toApply.reduce((n, f) => n + f.rows!.filter((r) => r.status === "pending").length, 0);
  return (
    <div className="remote-batch" role="region" aria-label={`Batch review: ${b.title}`}>
      <p className="t3-muted hint">A dry run in each file staged these changes; nothing is saved yet.</p>
      {b.files.some((f) => f.info?.workshared && f.status === "done" && !f.excluded && f.rows?.length) && <p className="hint warn" role="note">{BATCH_WORKSHARED_NOTE}</p>}
      {b.files.filter((f) => f.rows?.length || f.refusedRows?.length).map((f) => (
        <section key={f.path} className={`t3-card remote-rv-card${f.excluded ? " rv-out" : ""}`} aria-label={f.name}>
          <div className="remote-rv-head">
            <b>{f.name}</b>
            {f.info?.workshared && <span className="t3-tag batch-tag">workshared</span>}
            <span className="grow" />
            {f.status === "done" && (
              <label className="remote-tick">
                <input type="checkbox" checked={!!f.excluded} disabled={busy} aria-label={`Leave out ${f.name}`} onChange={(e) => onExclude(f.path, e.target.checked)} /> Leave out
              </label>
            )}
          </div>
          {f.rows?.slice(0, 20).map((r, k) => (
            <div key={k} className="remote-rv-row">
              <span className="t3-label">{r.elementId} · {r.parameter}</span>
              <span className="t3-data rv-val"><span className="rv-before">{show(r.before)}</span> → <span className="rv-after">{show(r.after)}</span></span>
              {r.warnings.map((w, j) => <span key={j} className="hint warn">{w}</span>)}
            </div>
          ))}
          {(f.rows?.length ?? 0) > 20 && <p className="t3-faint hint">and {f.rows!.length - 20} more in the report at the PC</p>}
          {f.refusedRows?.map((r, k) => <span key={`x${k}`} className="hint warn">{r.elementId} · {r.parameter}: {r.reason}</span>)}
          {f.dialogs?.map((d, k) => <span key={`d${k}`} className="hint">Revit dialog <span className="t3-data">{d.id}</span>: {d.answer}</span>)}
        </section>
      ))}
      <fieldset className="remote-save">
        <legend className="t3-label">Save</legend>
        <label className="remote-tick"><input type="radio" name={`save-${b.id}`} checked={mode === "copy"} onChange={() => setMode("copy")} /> A copy to <span className="t3-data">{folder || "the batch folder"}</span></label>
        <label className="remote-tick"><input type="radio" name={`save-${b.id}`} checked={mode === "inPlace"} disabled={upgraded} onChange={() => setMode("inPlace")} /> In place (changes the original files; workshared files are refused)</label>
        <span className="t3-faint hint">Another folder for the copies is chosen at the PC.</span>
      </fieldset>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !rows || (mode === "copy" && !folder)} onClick={() => onApply(mode === "copy" ? { mode: "copy", folder } : { mode: "inPlace" })}>
          Apply {rows} {rows === 1 ? "change" : "changes"} in {toApply.length} {toApply.length === 1 ? "file" : "files"}
        </button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onDiscard}>Discard</button>
      </div>
    </div>
  );
}
