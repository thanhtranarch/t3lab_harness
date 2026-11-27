import { BATCH_CHECKS, BATCH_CHECK_LABELS, BATCH_WORKSHARED_NOTE, batchCopyFolder, batchCounts, type BatchCheckId, type BatchFile, type BatchRule, type BatchRun, type BatchTask } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useCore } from "../core/useCore";
import { ExportButtons } from "./IssueExport";
import { fmtDuration } from "../core/runView";

const STATE: Record<BatchRun["state"], [string, string]> = {
  proposed: ["t3-status--ring", "Proposed, not started"],
  running: ["t3-status--run", "Running"],
  review: ["t3-status--warn", "Waiting for review"],
  applying: ["t3-status--run", "Applying"],
  done: ["t3-status--ok", "Done"],
  applied: ["t3-status--ok", "Applied"],
  cancelled: ["t3-status--ring", "Cancelled"],
};

const FILE: Record<BatchFile["status"], [string, string]> = {
  waiting: ["t3-status--ring", "Waiting"],
  running: ["t3-status--run", "Open in Revit"],
  done: ["t3-status--ok", "Done"],
  refused: ["t3-status--warn", "Not opened"],
  failed: ["t3-status--err", "Failed"],
  cancelled: ["t3-status--ring", "Cancelled"],
  applied: ["t3-status--ok", "Saved"],
  skipped: ["t3-status--ring", "Left out"],
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 files: 2 done, 1 failed". */
function countLine(b: BatchRun): string {
  const c = batchCounts(b);
  const parts = (Object.keys(FILE) as BatchFile["status"][]).filter((k) => c[k]).map((k) => `${c[k]} ${FILE[k][1].toLowerCase()}`);
  return `${plural(b.files.length, "file")}: ${parts.join(", ")}`;
}

function taskLine(t: BatchTask): string {
  if (t.kind === "check") return `Read-only check: ${t.checks.map((c) => BATCH_CHECK_LABELS[c]).join(", ")}`;
  return `Staged writes: ${t.rules.map((r) => (r.kind === "setParameter" ? `set ${r.parameter} of ${r.category} to ${String(r.value)}${r.where ? ` where ${r.where.parameter} = ${r.where.equals}` : ""}` : `rename ${r.what} (${r.field}) ${r.find} → ${r.replace}`)).join("; ")}`;
}

/** Metric columns of a check report: one per check metric seen in any file. */
function metricColumns(b: BatchRun): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const f of b.files) for (const v of f.values ?? []) if (v.metric !== "skipped") seen.set(`${v.check}:${v.metric}`, v.metric);
  return [...seen].map(([key, label]) => ({ key, label }));
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- new batch ---------- */

type RuleDraft = { kind: "setParameter"; category: string; parameter: string; value: string; whereParameter: string; whereEquals: string } | { kind: "rename"; what: "sheets" | "views"; field: "number" | "name"; find: string; replace: string };

function toRule(d: RuleDraft): BatchRule {
  if (d.kind === "rename") return { kind: "rename", what: d.what, field: d.what === "views" ? "name" : d.field, find: d.find, replace: d.replace };
  return { kind: "setParameter", category: d.category.trim(), parameter: d.parameter.trim(), value: d.value, ...(d.whereParameter.trim() ? { where: { parameter: d.whereParameter.trim(), equals: d.whereEquals } } : {}) };
}

function NewBatch({ onStarted }: { onStarted: (b: BatchRun) => void }) {
  const core = useCore();
  const [folder, setFolder] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [found, setFound] = useState<{ path: string; name: string; size: number }[]>();
  const [windows, setWindows] = useState<{ id: string; version: string; document?: string }[]>([]);
  const [session, setSession] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<"check" | "write">("check");
  const [checks, setChecks] = useState<Set<BatchCheckId>>(new Set(["counts", "warnings", "sheets"]));
  const [sheetPattern, setSheetPattern] = useState("");
  const [viewPattern, setViewPattern] = useState("");
  const [rule, setRule] = useState<RuleDraft>({ kind: "setParameter", category: "", parameter: "", value: "", whereParameter: "", whereEquals: "" });
  const [allowUpgrade, setAllowUpgrade] = useState(false);
  const [timeout, setTimeoutSec] = useState(600);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const scan = async () => {
    setError(undefined);
    try {
      const r = await core.call("batch.scan", { folder: folder.trim(), recursive });
      setFound(r.files);
      setPicked(new Set(r.files.map((f) => f.path)));
      setWindows(r.windows);
      setSession((s) => (r.windows.some((w) => w.id === s) ? s : (r.windows[0]?.id ?? "")));
    } catch (e) {
      setFound(undefined);
      setError((e as Error).message);
    }
  };

  const task = (): BatchTask => {
    if (kind === "check") {
      const naming = { ...(sheetPattern.trim() ? { sheetNumber: sheetPattern.trim() } : {}), ...(viewPattern.trim() ? { viewName: viewPattern.trim() } : {}) };
      return { kind: "check", checks: BATCH_CHECKS.filter((c) => checks.has(c)), ...(checks.has("naming") ? { naming } : {}) };
    }
    return { kind: "write", rules: [toRule(rule)] };
  };
  const ruleOk = rule.kind === "setParameter" ? !!rule.category.trim() && !!rule.parameter.trim() : !!rule.find;
  const ready = !!found && picked.size > 0 && windows.length > 0 && (kind === "check" ? checks.size > 0 : ruleOk);

  const start = async () => {
    setError(undefined);
    setBusy(true);
    try {
      const b = await core.call("batch.start", { folder: folder.trim(), files: found!.filter((f) => picked.has(f.path)).map((f) => f.path), task: task(), options: { allowUpgrade, fileTimeoutSec: timeout }, ...(session ? { session } : {}) });
      onStarted(b);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="batch-new">
      <h1 className="t3-display">New batch run</h1>
      <p className="t3-muted lead">
        Opens closed Revit files one at a time in the background, runs a check or stages changes in each, and closes them again. Nothing starts until you press Start; staged changes are saved only when you apply them.
      </p>

      <section className="t3-card batch-step" aria-label="Files">
        <span className="t3-label">1 · Files</span>
        <form className="batch-row" onSubmit={(e) => (e.preventDefault(), void scan())}>
          <input className="t3-input grow" placeholder="Folder with .rvt files, e.g. D:\Projects\Riverside\Models" aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
          <label className="batch-check"><input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} /> Subfolders</label>
          <button className="t3-btn" type="submit" disabled={!folder.trim()}>Find files</button>
        </form>
        {found && found.length === 0 && <p className="t3-muted hint">No .rvt files in this folder (Revit backups such as A.0001.rvt are left out).</p>}
        {found && found.length > 0 && (
          <div className="batch-files">
            {found.map((f) => (
              <label key={f.path} className="kb-file" title={f.path}>
                <input type="checkbox" checked={picked.has(f.path)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; })} />
                <span className="item-title">{f.name}</span>
                <span className="t3-faint t3-data">{(f.size / 1e6).toFixed(1)} MB</span>
              </label>
            ))}
          </div>
        )}
        {found && (windows.length === 0
          ? <p className="hint warn">No Revit window is connected. Start Revit with the T3Lab add-in; it opens the files.</p>
          : windows.length > 1 && (
            <label className="batch-row">
              <span className="t3-muted">Revit window</span>
              <select className="t3-select" value={session} onChange={(e) => setSession(e.target.value)}>
                {windows.map((w) => <option key={w.id} value={w.id}>Revit {w.version} · {w.document ?? "no document"} ({w.id})</option>)}
              </select>
            </label>
          ))}
      </section>

      <section className="t3-card batch-step" aria-label="Task">
        <span className="t3-label">2 · Task</span>
        <div className="t3-seg" role="group" aria-label="Task kind">
          <button type="button" aria-pressed={kind === "check"} onClick={() => setKind("check")}>Read-only check</button>
          <button type="button" aria-pressed={kind === "write"} onClick={() => setKind("write")}>Staged writes</button>
        </div>
        {kind === "check" ? (
          <>
            <div className="batch-row batch-wrap">
              {BATCH_CHECKS.map((c) => (
                <label key={c} className="batch-check">
                  <input type="checkbox" checked={checks.has(c)} onChange={(e) => setChecks((s) => { const n = new Set(s); if (e.target.checked) n.add(c); else n.delete(c); return n; })} /> {BATCH_CHECK_LABELS[c]}
                </label>
              ))}
            </div>
            {checks.has("naming") && (
              <div className="batch-row batch-wrap">
                <input className="t3-input t3-data" placeholder="Sheet number pattern, e.g. ^[A-Z]-\d{3}$" aria-label="Sheet number pattern" value={sheetPattern} onChange={(e) => setSheetPattern(e.target.value)} />
                <input className="t3-input t3-data" placeholder="View name pattern" aria-label="View name pattern" value={viewPattern} onChange={(e) => setViewPattern(e.target.value)} />
              </div>
            )}
            <p className="t3-faint hint">Workshared files are opened detached with their worksets, so the central model is never touched. Every file is closed without saving.</p>
          </>
        ) : (
          <>
            <div className="batch-row batch-wrap">
              <select className="t3-select" aria-label="Rule" value={rule.kind} onChange={(e) => setRule(e.target.value === "rename" ? { kind: "rename", what: "sheets", field: "number", find: "", replace: "" } : { kind: "setParameter", category: "", parameter: "", value: "", whereParameter: "", whereEquals: "" })}>
                <option value="setParameter">Set a parameter</option>
                <option value="rename">Rename sheets or views</option>
              </select>
              {rule.kind === "setParameter" ? (
                <>
                  <input className="t3-input" placeholder="Category, e.g. Doors" aria-label="Category" value={rule.category} onChange={(e) => setRule({ ...rule, category: e.target.value })} />
                  <input className="t3-input" placeholder="Parameter, e.g. Comments" aria-label="Parameter" value={rule.parameter} onChange={(e) => setRule({ ...rule, parameter: e.target.value })} />
                  <input className="t3-input" placeholder="New value" aria-label="New value" value={rule.value} onChange={(e) => setRule({ ...rule, value: e.target.value })} />
                  <input className="t3-input" placeholder="Only where parameter (optional)" aria-label="Only where parameter" value={rule.whereParameter} onChange={(e) => setRule({ ...rule, whereParameter: e.target.value })} />
                  {rule.whereParameter.trim() && <input className="t3-input" placeholder="equals" aria-label="Equals" value={rule.whereEquals} onChange={(e) => setRule({ ...rule, whereEquals: e.target.value })} />}
                </>
              ) : (
                <>
                  <select className="t3-select" aria-label="What" value={rule.what} onChange={(e) => setRule({ ...rule, what: e.target.value as "sheets" | "views" })}>
                    <option value="sheets">Sheets</option>
                    <option value="views">Views</option>
                  </select>
                  {rule.what === "sheets" && (
                    <select className="t3-select" aria-label="Field" value={rule.field} onChange={(e) => setRule({ ...rule, field: e.target.value as "number" | "name" })}>
                      <option value="number">Number</option>
                      <option value="name">Name</option>
                    </select>
                  )}
                  <input className="t3-input t3-data" placeholder="Find (regular expression)" aria-label="Find" value={rule.find} onChange={(e) => setRule({ ...rule, find: e.target.value })} />
                  <input className="t3-input t3-data" placeholder="Replace with, e.g. A-$1" aria-label="Replace" value={rule.replace} onChange={(e) => setRule({ ...rule, replace: e.target.value })} />
                </>
              )}
            </div>
            <p className="t3-faint hint">Each file gets a dry run that is rolled back; you review the rows per file, then apply. Workshared files are opened detached and saved only as a new central copy; the original central is never touched.</p>
          </>
        )}
      </section>

      <section className="t3-card batch-step" aria-label="Options">
        <span className="t3-label">3 · Options</span>
        <label className="batch-check"><input type="checkbox" checked={allowUpgrade} onChange={(e) => setAllowUpgrade(e.target.checked)} /> Allow upgrade (saved copy only): open files from an older Revit; they are upgraded in memory and never saved in place</label>
        <label className="batch-row">
          <span className="t3-muted">Time limit per file</span>
          <input className="t3-input t3-data batch-num" type="number" min={10} max={3600} value={timeout} onChange={(e) => setTimeoutSec(Math.max(10, Math.min(3600, Number(e.target.value) || 600)))} />
          <span className="t3-faint">s</span>
        </label>
      </section>

      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--primary" disabled={!ready || busy} onClick={() => void start()}>
          Start on {plural(found ? picked.size : 0, "file")}
        </button>
      </div>
    </div>
  );
}

/* ---------- one batch ---------- */

/** Revit dialogs and failure messages of a file during the batch, and how they were answered. */
export function DialogLog({ f }: { f: BatchFile }) {
  if (!f.dialogs?.length) return null;
  return (
    <table className="t3-table batch-sub" aria-label={`Revit dialogs in ${f.name}`}>
      <thead><tr><th>Revit dialog</th><th>Text</th><th>Answer</th></tr></thead>
      <tbody>
        {f.dialogs.map((d, i) => (
          <tr key={i}>
            <td className="t3-data">{d.id}</td>
            <td>{d.text}</td>
            <td><span className={`t3-status ${d.outcome === "cancelled" ? "t3-status--err" : "t3-status--ok"}`}>{d.answer}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FileDetails({ b, f }: { b: BatchRun; f: BatchFile }) {
  if (b.task.kind === "check") {
    if (!f.details?.length) return f.dialogs?.length ? <DialogLog f={f} /> : <p className="t3-faint hint">No details.</p>;
    return (
      <>
        <table className="t3-table batch-sub">
          <thead><tr><th>Check</th><th>Item</th><th>Value</th></tr></thead>
          <tbody>{f.details.map((d, i) => <tr key={i}><td>{BATCH_CHECK_LABELS[d.check]}</td><td className="t3-data">{d.item}</td><td className="t3-data">{d.value}</td></tr>)}</tbody>
        </table>
        <DialogLog f={f} />
      </>
    );
  }
  return (
    <>
      <DialogLog f={f} />
      {!!f.rows?.length && (
        <table className="t3-table batch-sub rv-table">
          <thead><tr><th className="n">Element</th><th>Category</th><th>Name</th><th>Parameter</th><th>Before → after</th><th>State</th></tr></thead>
          <tbody>
            {f.rows.map((r, i) => (
              <tr key={i}>
                <td className="n t3-data">{r.elementId}</td>
                <td>{r.category ?? ""}</td>
                <td className="rv-name">{r.elementName ?? ""}</td>
                <td>{r.parameter}</td>
                <td className="t3-data rv-val"><span className="rv-before">{r.before ?? "—"}</span> → <span className="rv-after">{r.after ?? "—"}</span></td>
                <td>
                  <span className={`t3-status ${r.status === "applied" ? "t3-status--ok" : r.status === "failed" ? "t3-status--err" : "t3-status--warn"}`}>{r.status === "pending" ? "Staged" : r.status === "conflict" ? "Skipped: changed" : r.status === "applied" ? "Applied" : "Failed"}</span>
                  {r.warnings.map((w, k) => <span key={k} className="hint warn rv-msg">{w}</span>)}
                  {r.message && <span className="hint rv-msg">{r.message}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!f.refusedRows?.length && (
        <p className="t3-faint hint">Refused by the dry run: {f.refusedRows.map((r) => `${r.elementId} ${r.parameter}: ${r.reason}`).join("; ")}</p>
      )}
    </>
  );
}

function BatchDetail({ b }: { b: BatchRun }) {
  const core = useCore();
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"copy" | "inPlace">("copy");
  // The same default a phone must use (it may not choose another folder).
  const [copyFolder, setCopyFolder] = useState(batchCopyFolder(b));
  const [csvNote, setCsvNote] = useState<string>();
  const [cls, label] = STATE[b.state];
  const cols = b.task.kind === "check" ? metricColumns(b) : [];
  const done = b.files.filter((f) => f.status !== "waiting" && f.status !== "running").length;
  const toApply = b.files.filter((f) => f.status === "done" && !f.excluded && f.rows?.some((r) => r.status === "pending"));
  const rowsToApply = toApply.reduce((n, f) => n + f.rows!.filter((r) => r.status === "pending").length, 0);

  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const exportCsv = () =>
    act(async () => {
      const r = await core.call("batch.csv", { id: b.id });
      download(`${b.title.replace(/[^\w.-]+/g, "_").slice(0, 80)}.csv`, r.csv);
      if (r.file) setCsvNote(`Also saved as ${r.file}`);
    });

  return (
    <div className="batch-detail">
      <div className="batch-head">
        <h1 className="t3-title">{b.title}</h1>
        <span className={`t3-status ${cls}`}>{label}</span>
      </div>
      <p className="t3-muted hint">
        {taskLine(b.task)} · {countLine(b)}
        {b.revitVersion && ` · Revit ${b.revitVersion}`}
        {b.proposedBy !== "You" && ` · Proposed by ${b.proposedBy}`}
        {b.options.allowUpgrade && " · Upgrade allowed (copies only)"}
      </p>
      {b.message && <p className="t3-muted hint">{b.message}</p>}
      {(b.state === "running" || b.state === "applying") && (
        <div className="batch-progress" role="status">
          <span className="t3-meter" aria-hidden="true"><i style={{ width: `${Math.round((100 * done) / Math.max(1, b.files.length))}%` }} /></span>
          <span className="t3-data">{done} / {b.files.length}</span>
          {b.current !== undefined && <span className="t3-faint">{b.state === "applying" ? "Applying" : "Working on"} {b.files[b.current]?.name}</span>}
        </div>
      )}

      <div className="batch-table-wrap">
        <table className="t3-table batch-table" aria-label="Batch report">
          <thead>
            <tr>
              {b.state === "review" && <th aria-label="Include" />}
              <th>File</th>
              <th>State</th>
              {cols.map((c) => <th key={c.key} className="n">{c.label}</th>)}
              {b.task.kind === "write" && <th className="n">Changes</th>}
              <th className="n">Time</th>
              <th>Note</th>
              <th aria-label="Details" />
            </tr>
          </thead>
          <tbody>
            {b.files.map((f) => {
              const [fc, fl] = FILE[f.status];
              const vals = new Map((f.values ?? []).map((v) => [`${v.check}:${v.metric}`, v.value]));
              const expanded = open === f.path;
              const note = [f.message, f.detached ? "opened detached" : "", f.upgraded ? "upgraded in memory" : "", f.dialogs?.length ? `${f.dialogs.length} Revit ${f.dialogs.length === 1 ? "dialog" : "dialogs"}` : ""].filter(Boolean).join(" · ");
              return (
                <Fragment key={f.path}>
                  <tr className={f.excluded ? "rv-out" : undefined}>
                    {b.state === "review" && (
                      <td>{f.status === "done" && !!f.rows?.length && <input type="checkbox" className="review-check" aria-label={`Include ${f.name}`} checked={!f.excluded} disabled={busy} onChange={(e) => void act(() => core.call("batch.exclude", { id: b.id, path: f.path, excluded: !e.target.checked }))} />}</td>
                    )}
                    <td className="batch-file" title={f.path}>{f.name}{f.info?.format && f.info.format !== b.revitVersion && <span className="t3-tag batch-tag">{f.info.format}</span>}{f.info?.workshared && <span className="t3-tag batch-tag">workshared</span>}</td>
                    <td><span className={`t3-status ${fc}`}>{fl}</span></td>
                    {cols.map((c) => <td key={c.key} className="n t3-data">{vals.get(c.key) ?? ""}</td>)}
                    {b.task.kind === "write" && <td className="n t3-data">{f.rows ? f.rows.length : ""}</td>}
                    <td className="n t3-data">{f.durationMs !== undefined ? fmtDuration(f.durationMs) : ""}</td>
                    <td className={`batch-note${f.status === "failed" ? " err" : ""}`}>{note}</td>
                    <td>
                      {(f.details?.length || f.rows?.length || f.refusedRows?.length || f.dialogs?.length) ? (
                        <button className="t3-icon-btn" title={expanded ? "Hide details" : "Show details"} aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : f.path)}>
                          <i className={`codicon codicon-chevron-${expanded ? "up" : "down"}`} aria-hidden="true" />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="batch-expand"><td colSpan={99}><FileDetails b={b} f={f} /></td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {b.state === "review" && (
        <section className="t3-card batch-step" aria-label="Apply">
          <span className="t3-label">Apply</span>
          <label className="batch-check"><input type="radio" name="save" checked={mode === "copy"} onChange={() => setMode("copy")} /> Save a copy to</label>
          {mode === "copy" && <input className="t3-input t3-data" aria-label="Folder for the copies" value={copyFolder} onChange={(e) => setCopyFolder(e.target.value)} />}
          <label className="batch-check"><input type="radio" name="save" checked={mode === "inPlace"} onChange={() => setMode("inPlace")} /> Save in place (changes the original files; never for upgraded or workshared files)</label>
          {b.files.some((f) => f.info?.workshared && f.status === "done" && !f.excluded && f.rows?.length) && <p className="hint warn batch-workshared" role="note">{BATCH_WORKSHARED_NOTE}</p>}
          <p className="t3-faint hint">Each file is opened again, its ticked rows are applied as one transaction group, then it is saved and closed. A row whose value changed since the dry run is skipped.</p>
        </section>
      )}

      {csvNote && <p className="t3-faint hint">{csvNote}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {b.state === "proposed" && <button className="t3-btn t3-btn--primary" disabled={busy} onClick={() => void act(() => core.call("batch.start", { id: b.id }))}>Start on {plural(b.files.length, "file")}</button>}
        {b.state === "review" && (
          <button className="t3-btn t3-btn--primary" disabled={busy || !rowsToApply || (mode === "copy" && !copyFolder.trim())} onClick={() => void act(() => core.call("batch.apply", { id: b.id, save: mode === "copy" ? { mode: "copy", folder: copyFolder.trim() } : { mode: "inPlace" } }))}>
            Apply {plural(rowsToApply, "change")} in {plural(toApply.length, "file")}
          </button>
        )}
        {(b.state === "running" || b.state === "applying") && <button className="t3-btn" disabled={busy || !!b.message} onClick={() => void act(() => core.call("batch.cancel", { id: b.id }))}>Cancel</button>}
        {b.state !== "proposed" && b.state !== "running" && <button className="t3-btn" disabled={busy} onClick={() => void exportCsv()}>Export CSV</button>}
        {(b.state === "proposed" || b.state === "review") && <button className="t3-btn t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("batch.discard", { id: b.id }))}>Discard</button>}
      </div>
      {b.state !== "proposed" && b.state !== "running" && <ExportButtons source={{ kind: "batch", id: b.id }} />}
    </div>
  );
}

/** Batch runs over closed Revit files (docs/architecture.md 6.7): history on the left, a new run or one run's report on the right. */
export function BatchView() {
  const core = useCore();
  const [runs, setRuns] = useState<BatchRun[]>([]);
  const [selected, setSelected] = useState<string | "new">("new");
  const [error, setError] = useState<string>();

  // Pushes and RPC answers can cross: keep the copy with the higher rev.
  const upsert = useCallback((b: BatchRun) => setRuns((rs) => {
    const cur = rs.find((r) => r.id === b.id);
    if (cur && (cur.rev ?? 0) > (b.rev ?? 0)) return rs;
    return [b, ...rs.filter((r) => r.id !== b.id)].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  }), []);
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    core.call("batch.list", {}).then((r) => alive && setRuns(r)).catch((e: Error) => setError(e.message));
    // A listener of its own per effect run, so a StrictMode re-run cannot remove the live one.
    const listener = (b: BatchRun) => upsert(b);
    void core.watchBatches(listener).then((f) => (alive ? (off = f) : f()));
    return () => {
      alive = false;
      off?.();
    };
  }, [core, upsert]);

  const current = useMemo(() => runs.find((r) => r.id === selected), [runs, selected]);

  return (
    <>
      <aside className="side t3-tile" aria-label="Batch runs">
        <div className="side-head">
          <span className="t3-label">Batch runs</span>
          <button className="t3-icon-btn" title="New batch run" aria-pressed={selected === "new"} onClick={() => setSelected("new")}>
            <i className="codicon codicon-add" aria-hidden="true" />
          </button>
        </div>
        <div className="side-body">
          {runs.length === 0 && <p className="t3-muted side-empty">No batch runs yet. An agent can also propose one; it waits here for you.</p>}
          {runs.map((r) => (
            <button key={r.id} className="item batch-item" aria-current={r.id === selected} onClick={() => setSelected(r.id)}>
              <span className="item-title">{r.title}</span>
              <span className="batch-item-sub">
                <span className={`t3-status ${STATE[r.state][0]}`}>{STATE[r.state][1]}</span>
                <span className="t3-faint t3-data">{plural(r.files.length, "file")}</span>
              </span>
            </button>
          ))}
        </div>
      </aside>
      <main className="t3-tile scroll-view batch-main" aria-label="Batch run">
        {error && <p className="hint err">{error}</p>}
        {selected === "new" || !current ? <NewBatch onStarted={(b) => (upsert(b), setSelected(b.id))} /> : <BatchDetail key={current.id} b={current} />}
      </main>
    </>
  );
}
