import { diffHunks, lineDiff, type ChangeItemContent, type ChangeSet, type FileChangeItem, type IssueChangeItem } from "@t3lab/protocol";
import { AutocadChangeSetPanel } from "./AutocadChangeSetPanel";
import { HostChangeSetPanel } from "./HostChangeSetPanel";
import { isHostSet } from "./hostNames";
import { useEffect, useMemo, useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { RevitChangeSetPanel } from "./RevitChangeSetPanel";
import { ApplyToCopy, CheckResults, ExportButtons, SET_STATE } from "./IssueExport";
import { OverlapNote, useChangeSetOverlaps } from "./ChangeSetOverlap";
import type { MessageKey } from "../i18n";
import { useT, t } from "../i18n";
import { Dot } from "./Dots";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const STATUS: Record<FileChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  copied: ["t3-status--ok", "cs.inCopy"],
  conflict: ["t3-status--warn", "cs.conflictDisk"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.discarded"],
  undone: ["t3-status--ring", "cs.undone"],
};

function itemState(i: FileChangeItem): [string, string] {
  if (i.mode === "staged" && i.status === "pending" && i.excluded) return ["t3-status--ring", t("cs.leftOut")];
  if (i.mode === "written" && i.status === "applied") return ["t3-status--ok", t("cs.writtenByAgent")];
  const [cls, key] = STATUS[i.status];
  return [cls, t(key)];
}

/** The text diff of one item: changed lines with 3 lines around them (also skill proposals). */
export function Diff({ content }: { content: ChangeItemContent }) {
  const t = useT();
  const rows = useMemo(() => diffHunks(lineDiff(content.before, content.after)), [content]);
  if (content.before === content.after) return <p className="t3-faint hint">{t("cs.noChange")}</p>;
  return (
    <div className="diff t3-data" role="table" aria-label={t("cs.textDiff")}>
      {rows.map((r, i) =>
        "skipped" in r ? (
          <div key={i} className="diff-skip" role="row">{t("cs.unchangedLines", { count: r.skipped })}</div>
        ) : (
          <div key={i} className={`diff-line diff-line--${r.kind}`} role="row">
            <span className="diff-no">{r.a ?? ""}</span>
            <span className="diff-no">{r.b ?? ""}</span>
            <span className="diff-sign" aria-label={r.kind === "add" ? t("cs.added") : r.kind === "del" ? t("cs.removed") : undefined}>{r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}</span>
            <span className="diff-text">{r.text || " "}</span>
          </div>
        ),
      )}
    </div>
  );
}

/**
 * Change set review (screen 19, docs/architecture.md 5.8): the files of the chat's change
 * set with a text diff. Staged files reach the project folder only on Apply. Files an
 * external agent already wrote can be undone. `discipline` (the chat's discipline profile id)
 * reaches the Revit review guide; without it, it has no "other disciplines" stop.
 */
export function ChangeSetPanel({ changeSet, onClose, discipline }: { changeSet: ChangeSet; onClose: () => void; discipline?: string }) {
  if (changeSet.target === "issues") return <IssueChangeSetPanel changeSet={changeSet} onClose={onClose} />;
  if (isHostSet(changeSet)) return <HostChangeSetPanel changeSet={changeSet} onClose={onClose} />;
  if (changeSet.target === "autocad") return <AutocadChangeSetPanel changeSet={changeSet} onClose={onClose} />;
  return changeSet.target === "revit" ? <RevitChangeSetPanel changeSet={changeSet} onClose={onClose} {...(discipline ? { discipline } : {})} /> : <FileChangeSetPanel changeSet={changeSet} onClose={onClose} />;
}

function FileChangeSetPanel({ changeSet: set, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const changeSet = { ...set, items: set.items.filter((i): i is FileChangeItem => i.kind === "file") };
  const [selected, setSelected] = useState(changeSet.items[0]?.id);
  const [content, setContent] = useState<ChangeItemContent>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const item = changeSet.items.find((i) => i.id === selected) ?? changeSet.items[0];
  const sum = changeSummary(set);
  const open = changeSet.state === "open";
  const staged = changeSet.items.some((i) => i.mode === "staged");
  const agents = [...new Set(changeSet.items.filter((i) => i.mode === "written").map((i) => i.from.label ?? i.from.id))];
  const overlaps = useChangeSetOverlaps(set);
  const [asking, setAsking] = useState(false);
  const lock = useRoleLock("apply");

  useEffect(() => {
    setContent(undefined);
    if (!item) return;
    core.call("changeset.content", { changeSetId: changeSet.id, itemId: item.id }).then(setContent, (e: Error) => setError(e.message));
  }, [core, changeSet.id, item?.id, item?.updatedAt]);

  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = (acceptOverlap = false) => {
    if (overlaps.length && !acceptOverlap) return setAsking(true);
    setAsking(false);
    return act(() => core.call("changeset.apply", { changeSetId: changeSet.id, ...(acceptOverlap ? { acceptOverlap } : {}) }));
  };
  const discard = () => act(() => core.call("changeset.discard", { changeSetId: changeSet.id }));
  const toCopy = (folder?: string) => act(() => core.call("changeset.applyToCopy", { changeSetId: changeSet.id, ...(folder ? { folder } : {}) }));
  const exclude = (i: FileChangeItem, excluded: boolean) => act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded }));
  const undo = (i: FileChangeItem) => act(() => core.call("changeset.undo", { changeSetId: changeSet.id, itemId: i.id }));

  return (
    <section className="review" aria-label={t("cs.review")}>
      <div className="review-head">
        <span className="t3-label">{t("cs.changeSet")}</span>
        <span className="t3-tag">{t(SET_STATE[changeSet.state])}</span>
        <span className="t3-faint t3-data">{t("run.files", { count: sum.files })}<Dot />+{sum.added} −{sum.removed}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      {agents.length > 0 && (
        <p className="t3-muted hint review-note">
          {t(sum.written === 1 ? "cs.alreadyWroteOne" : "cs.alreadyWrote", { agents: agents.join(", ") })}
        </p>
      )}
      {staged && open && <p className="t3-muted hint review-note">{t("cs.nothingInFolder")}</p>}
      {changeSet.copy && <p className="t3-muted hint review-note">{t.rich("cs.writtenToCopy", { path: <span className="t3-data">{changeSet.copy.path}</span> })}</p>}

      <ul className="review-items">
        {changeSet.items.map((i) => {
          const [cls, label] = itemState(i);
          return (
            <li key={i.id} className="review-item" aria-current={i.id === item?.id}>
              {i.mode === "staged" && open && i.status === "pending" ? (
                <label className="review-tick"><input type="checkbox" className="review-check" aria-label={t("cs.include", { name: i.path })} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} /></label>
              ) : (
                <span className="review-check" />
              )}
              <button className="review-pick" onClick={() => setSelected(i.id)}>
                <span className="t3-data review-path" title={i.path}>{i.path}</span>
                <span className="t3-faint review-sub">
                  <span className={`t3-status ${cls}`}>{label}</span>
                  <span className="t3-data">{i.op === "create" ? t("cs.new") : t("cs.changed")}<Dot />+{i.added} −{i.removed}</span>
                  <span>{i.from.label ?? i.from.id}</span>
                </span>
              </button>
              {i.mode === "written" && i.status === "applied" && (
                <button className="t3-btn t3-btn--sm" disabled={busy || !!lock} onClick={() => void undo(i)}>{t("cs.undo")}</button>
              )}
            </li>
          );
        })}
      </ul>

      <div className="review-diff">
        {item && (
          <>
            <div className="review-diff-head">
              <span className="t3-data">{item.path}</span>
              {item.message && <span className={`hint ${item.status === "failed" ? "err" : "warn"}`}>{item.message}</span>}
            </div>
            {content?.note && <p className="t3-faint hint">{content.note}</p>}
            {content ? <Diff content={content} /> : <p className="t3-faint hint">{t("common.loading")}</p>}
          </>
        )}
      </div>

      {changeSet.checks && <div className="review-note"><CheckResults checks={changeSet.checks} /></div>}

      {open && <OverlapNote overlaps={overlaps} asking={asking} busy={busy} onApplyAnyway={() => void apply(true)} onCancel={() => setAsking(false)} />}
      {error && <p className="hint err review-err" role="alert">{error}</p>}
      {open && (
        <div className="perm-actions review-actions">
          {staged ? (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0 || !!lock} onClick={() => void apply()}>
              {t("cs.applyFiles", { count: sum.pending })}
            </button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !!lock} onClick={() => void apply()}>{t("cs.keepChanges")}</button>
          )}
          <LockText lock={lock} />
          {staged && sum.pending > 0 && !core.isDevice && !lock && <ApplyToCopy target="files" defaultHint={`<project>/_t3lab-copies/${changeSet.id}/`} busy={busy} onApply={(f) => void toCopy(f)} />}
          {staged && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>{t("common.discard")}</button>}
        </div>
      )}
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}

const ISSUE_STATUS: Record<IssueChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  conflict: ["t3-status--warn", "cs.conflictFiled"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.discarded"],
};

const PRIORITY: Record<IssueChangeItem["draft"]["priority"], MessageKey> = { low: "issues.priorityLow", normal: "issues.priorityNormal", high: "issues.priorityHigh", critical: "issues.priorityCritical" };

/**
 * The issues a website asked to file (target "issues", task U02): one row per staged issue with its
 * fields. Nothing is in the project's issues until Apply; Discard drops them all.
 */
function IssueChangeSetPanel({ changeSet: set, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("apply");
  const items = set.items.filter((i): i is IssueChangeItem => i.kind === "issue");
  const [selected, setSelected] = useState(items[0]?.id);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const item = items.find((i) => i.id === selected) ?? items[0];
  const open = set.state === "open";
  const pending = items.filter((i) => i.status === "pending" && !i.excluded).length;
  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const exclude = (i: IssueChangeItem, excluded: boolean) => act(() => core.call("changeset.exclude", { changeSetId: set.id, itemId: i.id, excluded }));
  return (
    <section className="review" aria-label={t("cs.issueReview")}>
      <div className="review-head">
        <span className="t3-label">{t("cs.issueReview")}</span>
        <span className="t3-tag">{t(SET_STATE[set.state])}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      {open && <p className="t3-muted hint review-note">{t("cs.issuesNothingYet")}</p>}
      <ul className="review-items">
        {items.map((i) => {
          const [cls, key] = i.status === "pending" && i.excluded ? (["t3-status--ring", "cs.leftOut"] as const) : ISSUE_STATUS[i.status];
          return (
            <li key={i.id} className="review-item" aria-current={i.id === item?.id}>
              {open && i.status === "pending" ? (
                <label className="review-tick"><input type="checkbox" className="review-check" aria-label={t("cs.include", { name: i.draft.title })} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} /></label>
              ) : (
                <span className="review-check" />
              )}
              <button className="review-pick" onClick={() => setSelected(i.id)}>
                <span className="review-path" title={i.draft.title}>{i.draft.title}</span>
                <span className="t3-faint review-sub">
                  <span className={`t3-status ${cls}`}>{t(key)}</span>
                  <span>{t(PRIORITY[i.draft.priority])}</span>
                  <span>{i.from.label ?? i.from.id}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="review-diff">
        {item && (
          <>
            <div className="review-diff-head">
              <span>{t("cs.newIssue")}</span>
              {item.issueId && <span className="t3-faint t3-data">{t("cs.filedAs", { id: item.issueId })}</span>}
              {item.message && <span className={`hint ${item.status === "failed" ? "err" : "warn"}`}>{item.message}</span>}
            </div>
            <dl className="t3-data">
              <dt>{t("issues.title")}</dt><dd>{item.draft.title}</dd>
              <dt>{t("issues.priority")}</dt><dd>{t(PRIORITY[item.draft.priority])}</dd>
              {item.draft.discipline && (<><dt>{t("issues.discipline")}</dt><dd>{item.draft.discipline}</dd></>)}
              {item.draft.labels.length > 0 && (<><dt>Labels</dt><dd>{item.draft.labels.join(", ")}</dd></>)}
              {item.draft.elements.length > 0 && (<><dt>{t("issues.elementsN", { count: item.draft.elements.length })}</dt><dd>{item.draft.elements.slice(0, 20).map((e) => e.elementId ?? e.guid ?? e.name).join(", ")}</dd></>)}
              <dt>{t("issues.description")}</dt><dd>{item.draft.description || "—"}</dd>
            </dl>
          </>
        )}
      </div>
      {error && <p className="hint err review-err" role="alert">{error}</p>}
      {open && (
        <div className="perm-actions review-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || pending === 0 || !!lock} onClick={() => void act(() => core.call("changeset.apply", { changeSetId: set.id }))}>
            {t("cs.applyIssues", { count: pending })}
          </button>
          <LockText lock={lock} />
          <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("changeset.discard", { changeSetId: set.id }))}>{t("common.discard")}</button>
        </div>
      )}
    </section>
  );
}
