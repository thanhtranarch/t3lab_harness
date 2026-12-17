/**
 * Phone views for "a paired phone may run everything" (docs/architecture.md 9.7): the agent and
 * model picker, the actions sheet, the Revit change set review as cards, the batch write review
 * and the batch list and report, and the artifact card and full-screen view. Pure views: the
 * containers in RemoteRuns.tsx and RemoteChat.tsx call the Core.
 */
import {
  batchCopyFolder, batchCounts, revitDocumentName,
  type AgentDescriptor, type BatchFile, type BatchRun, type ChangeSet, type ModelInfo, type ProviderAccount, type RevitChangeItem,
} from "@t3lab/protocol";
import { useState, type ReactNode } from "react";
import type { FrameTheme } from "../core/artifactTheme";
import { changeSummary, type ThreadArtifact } from "../core/thread";
import { formatDuration, useT, t, type MessageKey } from "../i18n";
import { ArtifactCard } from "../views/ArtifactCard";
import { ArtifactPanel } from "../views/ArtifactPanel";
import type { ArtifactVersionText } from "../views/ArtifactSlot";
import { Glyph } from "../views/T3Icon";
import { DOT, Dot, joinDots } from "../views/Dots";

/** A bottom sheet over the phone view: a title, a close button and its body. */
export function RemoteSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <div className="remote-sheet-wrap">
      <button className="remote-sheet-backdrop" aria-label={t("common.close")} tabIndex={-1} onClick={onClose} />
      <section className="remote-sheet" role="dialog" aria-label={title}>
        <div className="remote-sheet-head">
          <span className="t3-label">{title}</span>
          <span className="grow" />
          <button className="t3-icon-btn" title={t("common.close")} onClick={onClose}>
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
  const t = useT();
  const agent = agents.find((a) => a.id === value.agentId);
  const usesModel = !agent || agent.caps.choosesModel;
  return (
    <div className="remote-form">
      {agents.length > 1 && (
        <label className="t3-field">
          <span className="t3-label">{t("common.agent")}</span>
          <select className="t3-select" aria-label={t("common.agent")} value={value.agentId} onChange={(e) => onChange({ ...value, agentId: e.target.value })}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {usesModel ? (
        <>
          <label className="t3-field">
            <span className="t3-label">{t("common.provider")}</span>
            <select className="t3-select" aria-label={t("common.provider")} value={value.accountId} onChange={(e) => onChange({ ...value, accountId: e.target.value, model: "" })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <label className="t3-field">
            <span className="t3-label">{t("common.model")}</span>
            <select className="t3-select" aria-label={t("common.model")} value={value.model} disabled={!models?.length} onChange={(e) => onChange({ ...value, model: e.target.value })}>
              {!models?.length && <option value="">{modelsError ? t("chat.notReachable") : models ? t("imp.noModels") : t("chat.loadingModels")}</option>}
              {models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
          <p className="t3-faint hint">{t("phone.listNow")}</p>
        </>
      ) : (
        <p className="t3-muted hint">{t("phone.ownSignIn", { name: agent?.name ?? t("chat.thisAgent") })}</p>
      )}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={usesModel && !value.model} onClick={onDone}>{t("phone.useModel")}</button>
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

/** The chat's "More" sheet: pipeline, parallel, group chat and handoff. */
/** What the phone's "More" sheet opens. "agents": several agents in one chat (the agent bar as a sheet, CX17). */
export type ChatActionKind = "agents" | "pipeline" | "group" | "handoff";

export function ChatActionsView({ canHandOff, onPick, agentsCount = 1 }: { canHandOff: boolean; onPick: (kind: ChatActionKind) => void; agentsCount?: number }) {
  const t = useT();
  const row = (kind: ChatActionKind, icon: string, label: string, sub: string, disabled = false) => (
    <li>
      <button className="remote-row remote-action" disabled={disabled} onClick={() => onPick(kind)}>
        <span className="remote-row-title"><Glyph name={icon} /> {label}</span>
        <span className="t3-faint remote-row-sub">{sub}</span>
      </button>
    </li>
  );
  return (
    <ul className="remote-list">
      {row("agents", "split-horizontal", t("phone.severalAgents"), agentsCount > 1 ? t("lanes.agents", { count: agentsCount }) : t("phone.agentsSub"))}
      {row("pipeline", "list-ordered", t("hub.runPipeline"), t("phone.pipeSub"))}
      {row("group", "comment-discussion", t("run.group"), t("phone.groupSub"))}
      {row("handoff", "arrow-swap", t("chat.handOffTo"), canHandOff ? t("phone.handSub") : t("phone.sendFirst"), !canHandOff)}
    </ul>
  );
}

const show = (v: string | null) => (v === null || v === "" ? "—" : v);
const ITEM_STATE: Record<RevitChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  copied: ["t3-status--ok", "cs.inCopy"],
  conflict: ["t3-status--warn", "cs.conflictRevit"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.notApplied"],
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
  const t = useT();
  const items = cs.items.filter((i): i is RevitChangeItem => i.kind === "revit");
  const sum = changeSummary(cs);
  const open = cs.state === "open";
  const doc = cs.document;
  const elements = new Set(items.filter((i) => i.status === "pending" && !i.excluded).map((i) => i.elementId)).size;
  const applied = items.filter((i) => i.status === "applied").length;
  // A preview of the external add-in is applied whole, by its token (no leaving rows out).
  const preview = cs.preview;
  const blocked = !!preview && (!preview.canApply || !!preview.stale);
  return (
    <div className="remote-rv" aria-label={doc ? t("changeBars.revitIn", { name: revitDocumentName(doc) }) : t("cs.revitChanges")} role="region">
      <p className="t3-muted hint">
        <span className="t3-data">{doc ? `${revitDocumentName(doc)}${doc.version ? ` (Revit ${doc.version})` : ""}` : "Revit"}</span>
        {open ? `${DOT}${t("phone.rvNothing")}` : cs.state === "applied" ? `${DOT}${t("phone.rvApplied", { changes: t("run.changes", { count: applied }), name: cs.undoName ? ` "${cs.undoName}"` : "" })}` : cs.state === "applied-to-copy" ? `${DOT}${t("phone.rvCopy", { path: cs.copy ? `: ${cs.copy.path}` : "" })}` : `${DOT}${t("cs.discarded")}.`}
        {cs.note && ` ${cs.note}`}
      </p>
      {byElement(items).map((g) => (
        <section key={g.elementId} className="t3-card remote-rv-card" aria-label={t("clash.elementN", { id: g.elementId })}>
          <div className="remote-rv-head">
            <b className="t3-data">{g.elementId}</b>
            <span className="t3-muted remote-rv-name">{[g.category, g.name].filter(Boolean).join(DOT)}</span>
          </div>
          {g.items.map((i) => {
            const [cls, labelKey] = i.status === "pending" && i.excluded ? ["t3-status--ring", "cs.leftOut" as MessageKey] : ITEM_STATE[i.status];
            const label = t(labelKey);
            return (
              <div key={i.id} className={`remote-rv-row${i.excluded ? " rv-out" : ""}`}>
                <span className="t3-label">{i.parameter}</span>
                <span className="t3-data rv-val"><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span></span>
                <span className="remote-rv-foot">
                  <span className={`t3-status ${cls}`}>{label}</span>
                  <span className="grow" />
                  {open && i.status === "pending" && !preview && (
                    <label className="remote-tick">
                      <input type="checkbox" checked={!!i.excluded} disabled={busy} aria-label={t("phone.leaveOutOf", { field: i.parameter, id: i.elementId })} onChange={(e) => onExclude(i.id, e.target.checked)} /> {t("phone.leaveOut")}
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
      {open && preview?.stale && <p className="hint warn" role="status">{t("cs.previewStale")}</p>}
      {open && preview && !preview.canApply && (
        <p className="hint err" role="alert">{t("cs.previewCannotApply")} {preview.errors.map((e) => e.message).join(" ")}</p>
      )}
      {note && <p className="t3-muted hint" role="status">{note}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {open && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0 || blocked} onClick={onApply}>
            {t("cs.applyRevit", { changes: t("run.changes", { count: sum.pending }), elements: t("run.elements", { count: elements }) })}
          </button>
        )}
        {onSelect && <button className="t3-btn t3-btn--sm" disabled={busy || !items.length} onClick={onSelect}>{t("cs.selectInRevit")}</button>}
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onDiscard}>{t("common.discard")}</button>}
      </div>
    </div>
  );
}

const BATCH_STATE: Record<BatchRun["state"], [string, MessageKey]> = {
  proposed: ["t3-status--ring", "phone.proposed"],
  running: ["t3-status--run", "common.running"],
  review: ["t3-status--warn", "batch.sReview"],
  applying: ["t3-status--run", "batch.sApplying"],
  done: ["t3-status--ok", "common.done"],
  applied: ["t3-status--ok", "cs.applied"],
  cancelled: ["t3-status--ring", "batch.sCancelled"],
};
const FILE_STATE: Record<BatchFile["status"], [string, MessageKey]> = {
  waiting: ["t3-status--ring", "common.waiting"],
  running: ["t3-status--run", "batch.fOpen"],
  done: ["t3-status--ok", "common.done"],
  refused: ["t3-status--warn", "phone.refused"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "batch.sCancelled"],
  applied: ["t3-status--ok", "cs.applied"],
  skipped: ["t3-status--ring", "cs.leftOut"],
};

export function batchLine(b: BatchRun): string {
  const c = batchCounts(b);
  const parts = [t("run.files", { count: b.files.length })];
  for (const [k, label] of [["done", "phone.lDone"], ["applied", "phone.lApplied"], ["failed", "phone.lFailed"], ["refused", "phone.lRefused"], ["waiting", "phone.lWaiting"]] as const) if (c[k]) parts.push(`${c[k]} ${t(label)}`);
  return parts.join(DOT);
}

/** The batch list on a phone: newest first, with its state. */
export function BatchListView({ batches, onOpen, current }: { batches: BatchRun[] | undefined; onOpen: (id: string) => void; current?: string | undefined }) {
  const t = useT();
  if (!batches) return <p className="t3-muted">{t("common.loading")}</p>;
  if (!batches.length) return <p className="t3-muted">{t("phone.noBatch")}</p>;
  return (
    <ul className="remote-list">
      {batches.map((b) => {
        const [cls, labelKey] = BATCH_STATE[b.state];
        const label = t(labelKey);
        return (
          <li key={b.id}>
            <button className="remote-row" aria-current={b.id === current ? "true" : undefined} onClick={() => onOpen(b.id)}>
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
  const t = useT();
  const [cls, labelKey] = BATCH_STATE[b.state];
  const label = t(labelKey);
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
        {b.task.kind === "check" ? t("phone.checks", { list: b.task.checks.join(", ") }) : t("phone.writeRules", { count: b.task.rules.length })}
        {b.revitVersion ? `${DOT}Revit ${b.revitVersion}` : ""}<Dot />{t("phone.proposedBy", { who: b.proposedBy })}
      </p>
      {running && (
        <div className="remote-progress" role="progressbar" aria-valuemin={0} aria-valuemax={b.files.length} aria-valuenow={finished} aria-label={t("phone.filesDone")}>
          <span style={{ width: `${b.files.length ? (100 * finished) / b.files.length : 0}%` }} />
        </div>
      )}
      {b.message && <p className="t3-muted hint">{b.message}</p>}
      <ul className="remote-list" aria-label={t("phone.report")}>
        {b.files.map((f) => {
          const [fc, flKey] = FILE_STATE[f.status];
          const fl = t(flKey);
          return (
            <li key={f.path} className="remote-file">
              <span className="remote-row-title">{f.name}</span>
              <span className="t3-faint remote-row-sub">
                <span className={`t3-status ${fc}`}>{fl}</span>
                {f.durationMs !== undefined && <span className="t3-data">{formatDuration(f.durationMs)}</span>}
              </span>
              {f.values?.length ? <span className="t3-data t3-faint remote-values">{f.values.map((v) => `${v.check} ${v.metric}: ${v.value}`).join(DOT)}</span> : null}
              {f.rows?.length ? <span className="t3-data t3-faint remote-values">{t("phone.staged", { changes: t("run.changes", { count: f.rows.length }) })}</span> : null}
              {f.message && <span className={`hint ${f.status === "failed" ? "err" : "warn"}`}>{f.message}</span>}
              {f.savedTo && <span className="t3-data t3-faint remote-values">{t("phone.savedTo", { path: f.savedTo })}</span>}
            </li>
          );
        })}
      </ul>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {b.state === "proposed" && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !canStart} onClick={onStart}>{t("phone.startBatch")}</button>}
        {(b.state === "done" || b.state === "applied" || b.state === "cancelled") && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !canStart} onClick={onRerun}>{t("phone.runAgain")}</button>}
        {running && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={onCancel}>{t("phone.stopAfter")}</button>}
      </div>
      {!canStart && (b.state === "proposed" || b.state === "done" || b.state === "applied" || b.state === "cancelled") && <p className="t3-faint hint">{t("phone.noStart")}</p>}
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
  const t = useT();
  const [mode, setMode] = useState<"copy" | "inPlace">("copy");
  const folder = batchCopyFolder(b);
  const upgraded = b.files.some((f) => f.upgraded);
  const toApply = b.files.filter((f) => f.status === "done" && !f.excluded && f.rows?.some((r) => r.status === "pending"));
  const rows = toApply.reduce((n, f) => n + f.rows!.filter((r) => r.status === "pending").length, 0);
  return (
    <div className="remote-batch" role="region" aria-label={t("phone.batchReviewOf", { title: b.title })}>
      <p className="t3-muted hint">{t("phone.dryStaged")}</p>
      {b.files.some((f) => f.info?.workshared && f.status === "done" && !f.excluded && f.rows?.length) && <p className="hint warn" role="note">{t("batch.worksharedNote")}</p>}
      {b.files.filter((f) => f.rows?.length || f.refusedRows?.length).map((f) => (
        <section key={f.path} className={`t3-card remote-rv-card${f.excluded ? " rv-out" : ""}`} aria-label={f.name}>
          <div className="remote-rv-head">
            <b>{f.name}</b>
            {f.info?.workshared && <span className="t3-tag batch-tag">{t("batch.workshared")}</span>}
            <span className="grow" />
            {f.status === "done" && (
              <label className="remote-tick">
                <input type="checkbox" checked={!!f.excluded} disabled={busy} aria-label={t("phone.leaveOutName", { name: f.name })} onChange={(e) => onExclude(f.path, e.target.checked)} /> {t("phone.leaveOut")}
              </label>
            )}
          </div>
          {f.rows?.slice(0, 20).map((r, k) => (
            <div key={k} className="remote-rv-row">
              <span className="t3-label">{joinDots([String(r.elementId), r.parameter])}</span>
              <span className="t3-data rv-val"><span className="rv-before">{show(r.before)}</span> → <span className="rv-after">{show(r.after)}</span></span>
              {r.warnings.map((w, j) => <span key={j} className="hint warn">{w}</span>)}
            </div>
          ))}
          {(f.rows?.length ?? 0) > 20 && <p className="t3-faint hint">{t("phone.moreAtPc", { n: f.rows!.length - 20 })}</p>}
          {f.refusedRows?.map((r, k) => <span key={`x${k}`} className="hint warn">{joinDots([String(r.elementId), r.parameter])}: {r.reason}</span>)}
          {f.dialogs?.map((d, k) => <span key={`d${k}`} className="hint">{t("batch.revitDialog")} <span className="t3-data">{d.id}</span>: {d.answer}</span>)}
        </section>
      ))}
      <fieldset className="remote-save">
        <legend className="t3-label">{t("common.save")}</legend>
        <label className="remote-tick"><input type="radio" name={`save-${b.id}`} checked={mode === "copy"} onChange={() => setMode("copy")} /> {t("phone.copyTo")} <span className="t3-data">{folder || t("phone.batchFolder")}</span></label>
        <label className="remote-tick"><input type="radio" name={`save-${b.id}`} checked={mode === "inPlace"} disabled={upgraded} onChange={() => setMode("inPlace")} /> {t("phone.inPlace")}</label>
        <span className="t3-faint hint">{t("phone.otherFolder")}</span>
      </fieldset>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !rows || (mode === "copy" && !folder)} onClick={() => onApply(mode === "copy" ? { mode: "copy", folder } : { mode: "inPlace" })}>
          {t("batch.applyIn", { changes: t("run.changes", { count: rows }), files: t("run.files", { count: toApply.length }) })}
        </button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onDiscard}>{t("common.discard")}</button>
      </div>
    </div>
  );
}

/** What the phone's artifact card and view need of one artifact of the chat (ThreadArtifact). */
export type PhoneArtifact = Pick<ThreadArtifact, "id" | "title" | "type" | "latestVersion" | "deleted" | "versions">;

/**
 * The card of one artifact version in a phone chat (roadmap/e-artifacts.md 5.8, A18): the PC's
 * card (icon, title, type, version, agent). A tap opens the full-screen view; a deleted one is muted.
 */
export function RemoteArtifactCard({ artifact, version, agent, onOpen }: { artifact: PhoneArtifact; version: number; agent?: string | undefined; onOpen: () => void }) {
  const by = artifact.versions.find((v) => v.version === version)?.by ?? agent;
  return (
    <div className="remote-art-card">
      <ArtifactCard title={artifact.title} type={artifact.type} version={version} {...(by ? { agent: by } : {})} deleted={!!artifact.deleted} onOpen={onOpen} />
    </div>
  );
}

export interface RemoteArtifactViewProps {
  artifact: PhoneArtifact;
  /** The shown version and its text (useArtifactVersionText). */
  shown: ArtifactVersionText;
  /** The page's own origin: the shell is served by the Core the phone reached (E.5.8). */
  origin: string | undefined;
  theme: FrameTheme;
  pdfBusy?: boolean;
  error?: string | undefined;
  onVersion: (version: number) => void;
  onSavePdf: () => void;
  onClose: () => void;
}

/**
 * One artifact full screen on a phone (E.5.8, A18): the PC's panel with versions, Preview / Source,
 * Copy, Save and Save as PDF for markdown, but no Delete and no Restore (those are at the PC), and
 * `html` always without scripts ("Scripts run on the PC only") until the probe passes on phones.
 */
export function RemoteArtifactView({ artifact, shown, origin, theme, pdfBusy, error, onVersion, onSavePdf, onClose }: RemoteArtifactViewProps) {
  const t = useT();
  return (
    <div className="remote-review remote-art">
      <ArtifactPanel
        artifact={{ id: artifact.id, title: artifact.title, type: artifact.type, latestVersion: artifact.latestVersion, ...(shown.language ? { language: shown.language } : {}), ...(shown.deleted ? { deletedAt: "deleted" } : {}) }}
        versions={shown.versions}
        version={shown.version}
        text={shown.text}
        loadError={shown.loadError}
        origin={origin}
        theme={theme}
        scripts={false}
        htmlNote={t("artifact.phoneScripts")}
        onVersion={onVersion}
        {...(!shown.deleted && artifact.type === "markdown" ? { onSavePdf, pdfBusy: !!pdfBusy } : {})}
        onClose={onClose}
      />
      {error && <p className="hint err remote-art__err" role="alert">{error}</p>}
    </div>
  );
}
