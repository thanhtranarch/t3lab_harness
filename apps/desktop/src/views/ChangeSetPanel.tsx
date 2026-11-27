import { diffHunks, lineDiff, type ChangeItemContent, type ChangeSet, type FileChangeItem } from "@t3lab/protocol";
import { AutocadChangeSetPanel } from "./AutocadChangeSetPanel";
import { useEffect, useMemo, useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { RevitChangeSetPanel } from "./RevitChangeSetPanel";
import { ApplyToCopy, CheckResults, ExportButtons, SET_STATE } from "./IssueExport";

const STATUS: Record<FileChangeItem["status"], [string, string]> = {
  pending: ["t3-status--warn", "Staged"],
  applied: ["t3-status--ok", "Applied"],
  copied: ["t3-status--ok", "In the copy"],
  conflict: ["t3-status--warn", "Not written: changed on disk"],
  failed: ["t3-status--err", "Failed"],
  discarded: ["t3-status--ring", "Discarded"],
  undone: ["t3-status--ring", "Undone"],
};

function itemState(i: FileChangeItem): [string, string] {
  if (i.mode === "staged" && i.status === "pending" && i.excluded) return ["t3-status--ring", "Left out"];
  if (i.mode === "written" && i.status === "applied") return ["t3-status--ok", "Written by the agent"];
  return STATUS[i.status];
}

/** The text diff of one item: changed lines with 3 lines around them. */
function Diff({ content }: { content: ChangeItemContent }) {
  const rows = useMemo(() => diffHunks(lineDiff(content.before, content.after)), [content]);
  if (content.before === content.after) return <p className="t3-faint hint">No change in the text.</p>;
  return (
    <div className="diff t3-data" role="table" aria-label="Text diff">
      {rows.map((r, i) =>
        "skipped" in r ? (
          <div key={i} className="diff-skip" role="row">{r.skipped} unchanged {r.skipped === 1 ? "line" : "lines"}</div>
        ) : (
          <div key={i} className={`diff-line diff-line--${r.kind}`} role="row">
            <span className="diff-no">{r.a ?? ""}</span>
            <span className="diff-no">{r.b ?? ""}</span>
            <span className="diff-sign" aria-label={r.kind === "add" ? "added" : r.kind === "del" ? "removed" : undefined}>{r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}</span>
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
 * external agent already wrote can be undone.
 */
export function ChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  if (changeSet.target === "autocad") return <AutocadChangeSetPanel changeSet={changeSet} onClose={onClose} />;
  return changeSet.target === "revit" ? <RevitChangeSetPanel changeSet={changeSet} onClose={onClose} /> : <FileChangeSetPanel changeSet={changeSet} onClose={onClose} />;
}

function FileChangeSetPanel({ changeSet: set, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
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
  const apply = () => act(() => core.call("changeset.apply", { changeSetId: changeSet.id }));
  const discard = () => act(() => core.call("changeset.discard", { changeSetId: changeSet.id }));
  const toCopy = (folder?: string) => act(() => core.call("changeset.applyToCopy", { changeSetId: changeSet.id, ...(folder ? { folder } : {}) }));
  const exclude = (i: FileChangeItem, excluded: boolean) => act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded }));
  const undo = (i: FileChangeItem) => act(() => core.call("changeset.undo", { changeSetId: changeSet.id, itemId: i.id }));

  return (
    <section className="review" aria-label="Change set review">
      <div className="review-head">
        <span className="t3-label">Change set</span>
        <span className="t3-tag">{SET_STATE[changeSet.state]}</span>
        <span className="t3-faint t3-data">{sum.files} {sum.files === 1 ? "file" : "files"} · +{sum.added} −{sum.removed}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close review" onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      {agents.length > 0 && (
        <p className="t3-muted hint review-note">
          {agents.join(", ")} already wrote {sum.written === 1 ? "one file" : "these files"} when you allowed it. This is a review after the write, not a preview. Undo puts back the old text.
        </p>
      )}
      {staged && open && <p className="t3-muted hint review-note">Nothing below is in the project folder yet. Apply writes the files that are ticked.</p>}
      {changeSet.copy && <p className="t3-muted hint review-note">Written to the copy folder <span className="t3-data">{changeSet.copy.path}</span>. The project files are unchanged.</p>}

      <ul className="review-items">
        {changeSet.items.map((i) => {
          const [cls, label] = itemState(i);
          return (
            <li key={i.id} className="review-item" aria-current={i.id === item?.id}>
              {i.mode === "staged" && open && i.status === "pending" ? (
                <input type="checkbox" className="review-check" aria-label={`Include ${i.path}`} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} />
              ) : (
                <span className="review-check" />
              )}
              <button className="review-pick" onClick={() => setSelected(i.id)}>
                <span className="t3-data review-path" title={i.path}>{i.path}</span>
                <span className="t3-faint review-sub">
                  <span className={`t3-status ${cls}`}>{label}</span>
                  <span className="t3-data">{i.op === "create" ? "New" : "Changed"} · +{i.added} −{i.removed}</span>
                  <span>{i.from.label ?? i.from.id}</span>
                </span>
              </button>
              {i.mode === "written" && i.status === "applied" && (
                <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void undo(i)}>Undo</button>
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
            {content ? <Diff content={content} /> : <p className="t3-faint hint">Loading…</p>}
          </>
        )}
      </div>

      {changeSet.checks && <div className="review-note"><CheckResults checks={changeSet.checks} /></div>}

      {error && <p className="hint err review-err" role="alert">{error}</p>}
      {open && (
        <div className="perm-actions review-actions">
          {staged ? (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0} onClick={() => void apply()}>
              Apply {sum.pending} {sum.pending === 1 ? "file" : "files"}
            </button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void apply()}>Keep changes</button>
          )}
          {staged && sum.pending > 0 && !core.isDevice && <ApplyToCopy target="files" defaultHint={`<project>/_t3lab-copies/${changeSet.id}/`} busy={busy} onApply={(f) => void toCopy(f)} />}
          {staged && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>Discard</button>}
        </div>
      )}
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}
