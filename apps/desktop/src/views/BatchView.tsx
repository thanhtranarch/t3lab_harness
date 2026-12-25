import { BATCH_CHECKS, BATCH_CHECK_LABELS, BATCH_WORKSHARED_NOTE, batchCopyFolder, batchCounts, type BatchCheckId, type BatchFile, type BatchRule, type BatchRun, type BatchTask } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { ruleDraft, samePath, seedOf, toRule, type RuleDraft, type Seed } from "./batchSeed";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { ExportButtons } from "./IssueExport";
import { fmtDuration } from "../core/runView";
import { useT, t } from "../i18n";
import { ViewBody, ViewHeader, ViewShell } from "./ViewShell";
import { Segmented } from "./Segmented";
import { FolderField } from "./FolderField";
import { DOT, Dot } from "./Dots";
import { Missing } from "./Fixes";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const STATE: Record<BatchRun["state"], [string, MessageKey]> = {
  proposed: ["t3-status--ring", "batch.sProposed"],
  running: ["t3-status--run", "common.running"],
  review: ["t3-status--warn", "batch.sReview"],
  applying: ["t3-status--run", "batch.sApplying"],
  done: ["t3-status--ok", "common.done"],
  applied: ["t3-status--ok", "cs.applied"],
  cancelled: ["t3-status--ring", "batch.sCancelled"],
};

const FILE: Record<BatchFile["status"], [string, MessageKey]> = {
  waiting: ["t3-status--ring", "common.waiting"],
  running: ["t3-status--run", "batch.fOpen"],
  done: ["t3-status--ok", "common.done"],
  refused: ["t3-status--warn", "models.notOpened"],
  failed: ["t3-status--err", "common.failed"],
  cancelled: ["t3-status--ring", "batch.sCancelled"],
  applied: ["t3-status--ok", "batch.fSaved"],
  skipped: ["t3-status--ring", "cs.leftOut"],
};

const CHECK_KEY: Record<BatchCheckId, MessageKey> = { counts: "batch.cCounts", warnings: "batch.cWarnings", sheets: "batch.cSheets", views: "batch.cViews", levels: "batch.cLevels", naming: "batch.cNaming" };
const checkLabel = (c: BatchCheckId) => (CHECK_KEY[c] ? t(CHECK_KEY[c]) : BATCH_CHECK_LABELS[c]);

/** "3 files: 2 done, 1 failed". */
function countLine(b: BatchRun): string {
  const c = batchCounts(b);
  const parts = (Object.keys(FILE) as BatchFile["status"][]).filter((k) => c[k]).map((k) => `${c[k]} ${t(FILE[k][1]).toLowerCase()}`);
  return `${t("run.files", { count: b.files.length })}: ${parts.join(", ")}`;
}

const ruleText = (r: BatchRule) => (r.kind === "setParameter" ? `${t("batch.ruleSet", { param: r.parameter, cat: r.category, value: String(r.value) })}${r.where ? ` ${t("batch.ruleWhere", { param: r.where.parameter, value: r.where.equals })}` : ""}` : t("batch.ruleRename", { what: r.what, field: r.field, find: r.find, replace: r.replace }));

function taskLine(task: BatchTask): string {
  if (task.kind === "check") return `${t("batch.readOnly")}: ${task.checks.map((c) => checkLabel(c)).join(", ")}`;
  return `${t("batch.staged")}: ${task.rules.map(ruleText).join("; ")}`;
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

/** The new-batch form. `from`: "Run again" fills it with that batch's values; it never starts it. */
function NewBatch({ from, onStarted, notice }: { from?: BatchRun; onStarted: (b: BatchRun) => void; notice?: ReactNode }) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("propose");
  const { project } = useAppState();
  const [seed] = useState<Seed | undefined>(() => (from ? seedOf(from) : undefined));
  /** What the user typed, picked or scanned; until then the project folder is offered. */
  const [typed, setTyped] = useState(seed?.folder);
  const folder = typed ?? project?.rootFolder ?? "";
  const [recursive, setRecursive] = useState(seed?.recursive ?? false);
  /** Files of the earlier batch that the scan did not find. */
  const [gone, setGone] = useState<string[]>([]);
  const scans = useRef(0);
  const [found, setFound] = useState<{ path: string; name: string; size: number }[]>();
  const [windows, setWindows] = useState<{ id: string; version: string; document?: string }[]>([]);
  const [session, setSession] = useState(from?.session ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const task0 = from?.task;
  const [kind, setKind] = useState<"check" | "write">(task0?.kind ?? "check");
  const [checks, setChecks] = useState<Set<BatchCheckId>>(new Set(task0?.kind === "check" ? task0.checks : ["counts", "warnings", "sheets"]));
  const [sheetPattern, setSheetPattern] = useState((task0?.kind === "check" && task0.naming?.sheetNumber) || "");
  const [viewPattern, setViewPattern] = useState((task0?.kind === "check" && task0.naming?.viewName) || "");
  const [rule, setRule] = useState<RuleDraft>(() => ruleDraft(task0?.kind === "write" ? task0.rules[0] : undefined));
  // The form edits one rule. A batch with several keeps them all, shown as they are.
  const [kept, setKept] = useState(task0?.kind === "write" && task0.rules.length > 1 ? task0.rules : undefined);
  // Never carried over: upgrading Revit files is ticked again by the user, each time.
  const [allowUpgrade, setAllowUpgrade] = useState(false);
  const [timeout, setTimeoutSec] = useState(from?.options.fileTimeoutSec ?? 600);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  /** Reads the folder only. */
  const scan = async (dir = folder) => {
    if (!dir.trim()) return;
    const mine = ++scans.current;
    setError(undefined);
    setTyped(dir);
    try {
      const r = await core.call("batch.scan", { folder: dir.trim(), recursive });
      if (mine !== scans.current) return;
      // The earlier batch's choice of files counts only in its own folder.
      const earlier = seed?.folder && samePath(dir, seed.folder) ? from!.files : undefined;
      setFound(r.files);
      setPicked(new Set(r.files.filter((f) => !earlier || earlier.some((x) => samePath(x.path, f.path))).map((f) => f.path)));
      setGone(earlier ? earlier.filter((x) => !r.files.some((f) => samePath(x.path, f.path))).map((x) => x.name) : []);
      setWindows(r.windows);
      setSession((s) => (r.windows.some((w) => w.id === s) ? s : (r.windows[0]?.id ?? "")));
    } catch (e) {
      if (mine !== scans.current) return;
      setFound(undefined);
      setGone([]);
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (seed?.folder) void scan(seed.folder);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const task = (): BatchTask => {
    if (kind === "check") {
      const naming = { ...(sheetPattern.trim() ? { sheetNumber: sheetPattern.trim() } : {}), ...(viewPattern.trim() ? { viewName: viewPattern.trim() } : {}) };
      return { kind: "check", checks: BATCH_CHECKS.filter((c) => checks.has(c)), ...(checks.has("naming") ? { naming } : {}) };
    }
    return { kind: "write", rules: kept ?? [toRule(rule)] };
  };
  const ruleOk = !!kept || (rule.kind === "setParameter" ? !!rule.category.trim() && !!rule.parameter.trim() : !!rule.find);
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
    <>
      <ViewHeader title={t("batch.newRun")} lead={t("batch.lead")} />
      <ViewBody className="batch-new">
      {notice}

      <section className="t3-card batch-step" aria-label={t("checks.files")}>
        <span className="t3-label">1<Dot />{t("checks.files")}</span>
        <form className="batch-row" onSubmit={(e) => (e.preventDefault(), void scan())}>
          <FolderField className="grow" placeholder={t("batch.folderPh")} aria-label={t("batch.folder")} value={folder} onChange={setTyped} onPick={(p) => void scan(p)} />
          <label className="batch-check"><input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} /> {t("batch.subfolders")}</label>
          <button className="t3-btn" type="submit" disabled={!folder.trim()}>{t("batch.findFiles")}</button>
        </form>
        {seed && !seed.folder && <p className="hint warn" role="alert">{t("batch.severalFolders", { names: from!.files.map((f) => f.path).join(", ") })}</p>}
        {gone.length > 0 && <p className="hint warn" role="alert">{t("batch.filesGone", { count: gone.length, names: gone.join(", ") })}</p>}
        {found && found.length === 0 && <p className="t3-muted hint">{t("batch.noRvt")}</p>}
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
          ? <p className="hint warn">{t("batch.noWindow")}</p>
          : windows.length > 1 && (
            <label className="batch-row">
              <span className="t3-muted">{t("batch.revitWindow")}</span>
              <select className="t3-select" value={session} onChange={(e) => setSession(e.target.value)}>
                {windows.map((w) => <option key={w.id} value={w.id}>Revit {w.version}<Dot />{w.document ?? t("batch.noDocument")} ({w.id})</option>)}
              </select>
            </label>
          ))}
      </section>

      <section className="t3-card batch-step" aria-label={t("hub.task")}>
        <span className="t3-label">2<Dot />{t("hub.task")}</span>
        <Segmented label={t("batch.taskKind")}>
          <button type="button" aria-pressed={kind === "check"} onClick={() => setKind("check")}>{t("batch.readOnly")}</button>
          <button type="button" aria-pressed={kind === "write"} onClick={() => setKind("write")}>{t("batch.staged")}</button>
        </Segmented>
        {kind === "check" ? (
          <>
            <div className="batch-row batch-wrap">
              {BATCH_CHECKS.map((c) => (
                <label key={c} className="batch-check">
                  <input type="checkbox" checked={checks.has(c)} onChange={(e) => setChecks((s) => { const n = new Set(s); if (e.target.checked) n.add(c); else n.delete(c); return n; })} /> {checkLabel(c)}
                </label>
              ))}
            </div>
            {checks.has("naming") && (
              <div className="batch-row batch-wrap">
                <input className="t3-input t3-data" placeholder={t("batch.sheetPattern")} aria-label={t("batch.sheetPatternAria")} value={sheetPattern} onChange={(e) => setSheetPattern(e.target.value)} />
                <input className="t3-input t3-data" placeholder={t("batch.viewPattern")} aria-label={t("batch.viewPattern")} value={viewPattern} onChange={(e) => setViewPattern(e.target.value)} />
              </div>
            )}
            <p className="t3-faint hint">{t("batch.detached")}</p>
          </>
        ) : kept ? (
          <>
            <ul className="hint">{kept.map((r, i) => <li key={i}>{ruleText(r)}</li>)}</ul>
            <div className="batch-row">
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setKept(undefined)}>{t("batch.oneRule")}</button>
            </div>
            <p className="t3-faint hint">{t("batch.dryRun2")}</p>
          </>
        ) : (
          <>
            <div className="batch-row batch-wrap">
              <select className="t3-select" aria-label={t("batch.rule")} value={rule.kind} onChange={(e) => setRule(e.target.value === "rename" ? { kind: "rename", what: "sheets", field: "number", find: "", replace: "" } : ruleDraft())}>
                <option value="setParameter">{t("batch.setParam")}</option>
                <option value="rename">{t("batch.renameSV")}</option>
              </select>
              {rule.kind === "setParameter" ? (
                <>
                  <input className="t3-input" placeholder={t("batch.catPh")} aria-label={t("cs.category")} value={rule.category} onChange={(e) => setRule({ ...rule, category: e.target.value })} />
                  <input className="t3-input" placeholder={t("batch.paramPh")} aria-label={t("cs.parameter")} value={rule.parameter} onChange={(e) => setRule({ ...rule, parameter: e.target.value })} />
                  <input className="t3-input" placeholder={t("batch.newValue")} aria-label={t("batch.newValue")} value={rule.value} onChange={(e) => setRule({ ...rule, value: e.target.value })} />
                  <input className="t3-input" placeholder={t("batch.wherePh")} aria-label={t("batch.whereAria")} value={rule.whereParameter} onChange={(e) => setRule({ ...rule, whereParameter: e.target.value })} />
                  {rule.whereParameter.trim() && <input className="t3-input" placeholder={t("batch.equalsPh")} aria-label={t("batch.equals")} value={rule.whereEquals} onChange={(e) => setRule({ ...rule, whereEquals: e.target.value })} />}
                </>
              ) : (
                <>
                  <select className="t3-select" aria-label={t("batch.what")} value={rule.what} onChange={(e) => setRule({ ...rule, what: e.target.value as "sheets" | "views" })}>
                    <option value="sheets">{t("checks.sheets")}</option>
                    <option value="views">{t("checks.views")}</option>
                  </select>
                  {rule.what === "sheets" && (
                    <select className="t3-select" aria-label={t("cs.field")} value={rule.field} onChange={(e) => setRule({ ...rule, field: e.target.value as "number" | "name" })}>
                      <option value="number">{t("batch.number")}</option>
                      <option value="name">{t("common.name")}</option>
                    </select>
                  )}
                  <input className="t3-input t3-data" placeholder={t("batch.findPh")} aria-label={t("aps.find")} value={rule.find} onChange={(e) => setRule({ ...rule, find: e.target.value })} />
                  <input className="t3-input t3-data" placeholder={t("batch.replacePh")} aria-label={t("batch.replace")} value={rule.replace} onChange={(e) => setRule({ ...rule, replace: e.target.value })} />
                </>
              )}
            </div>
            <p className="t3-faint hint">{t("batch.dryRun2")}</p>
          </>
        )}
      </section>

      <section className="t3-card batch-step" aria-label={t("batch.options")}>
        <span className="t3-label">3<Dot />{t("batch.options")}</span>
        <label className="batch-check"><input type="checkbox" checked={allowUpgrade} onChange={(e) => setAllowUpgrade(e.target.checked)} /> {t("batch.allowUpgrade")}</label>
        {from?.options.allowUpgrade && !allowUpgrade && <p className="hint warn" role="note">{t("batch.upgradeWasOn")}</p>}
        <label className="batch-row">
          <span className="t3-muted">{t("batch.timeLimit")}</span>
          <input className="t3-input t3-data batch-num" type="number" min={10} max={3600} value={timeout} onChange={(e) => setTimeoutSec(Math.max(10, Math.min(3600, Number(e.target.value) || 600)))} />
          <span className="t3-faint">s</span>
        </label>
      </section>

      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--primary" disabled={!ready || busy || !!lock} onClick={() => void start()}>
          {t("batch.startOn", { files: t("run.files", { count: found ? picked.size : 0 }) })}
        </button>
        <LockText lock={lock} />
      </div>
      </ViewBody>
    </>
  );
}

/* ---------- one batch ---------- */

/** Revit dialogs and failure messages of a file during the batch, and how they were answered. */
export function DialogLog({ f }: { f: BatchFile }) {
  const t = useT();
  if (!f.dialogs?.length) return null;
  return (
    <table className="t3-table batch-sub" aria-label={t("batch.dialogsIn", { name: f.name })}>
      <thead><tr><th>{t("batch.revitDialog")}</th><th>{t("dwg.text")}</th><th>{t("hub.answer")}</th></tr></thead>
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
  const t = useT();
  if (b.task.kind === "check") {
    if (!f.details?.length) return f.dialogs?.length ? <DialogLog f={f} /> : <p className="t3-faint hint">{t("batch.noDetails")}</p>;
    return (
      <>
        <table className="t3-table batch-sub">
          <thead><tr><th>{t("run.check")}</th><th>{t("summary.item")}</th><th>{t("batch.value")}</th></tr></thead>
          <tbody>{f.details.map((d, i) => <tr key={i}><td>{checkLabel(d.check)}</td><td className="t3-data">{d.item}</td><td className="t3-data">{d.value}</td></tr>)}</tbody>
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
          <thead><tr><th className="n">{t("cs.element")}</th><th>{t("cs.category")}</th><th>{t("common.name")}</th><th>{t("cs.parameter")}</th><th>{t("cs.beforeAfter")}</th><th>{t("summary.state")}</th></tr></thead>
          <tbody>
            {f.rows.map((r, i) => (
              <tr key={i}>
                <td className="n t3-data">{r.elementId}</td>
                <td>{r.category ?? ""}</td>
                <td className="rv-name">{r.elementName ?? ""}</td>
                <td>{r.parameter}</td>
                <td className="t3-data rv-val"><span className="rv-before">{r.before ?? "—"}</span> → <span className="rv-after">{r.after ?? "—"}</span></td>
                <td>
                  <span className={`t3-status ${r.status === "applied" ? "t3-status--ok" : r.status === "failed" ? "t3-status--err" : "t3-status--warn"}`}>{r.status === "pending" ? t("cs.staged") : r.status === "conflict" ? t("batch.skippedChanged") : r.status === "applied" ? t("cs.applied") : t("common.failed")}</span>
                  {r.warnings.map((w, k) => <span key={k} className="hint warn rv-msg">{w}</span>)}
                  {r.message && <span className="hint rv-msg">{r.message}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!f.refusedRows?.length && (
        <p className="t3-faint hint">{t("batch.refused")}: {f.refusedRows.map((r) => `${r.elementId} ${r.parameter}: ${r.reason}`).join("; ")}</p>
      )}
    </>
  );
}

function BatchDetail({ b, onRunAgain, notice }: { b: BatchRun; onRunAgain: () => void; notice?: ReactNode }) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("apply");
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"copy" | "inPlace">("copy");
  // The same default a phone must use (it may not choose another folder).
  const [copyFolder, setCopyFolder] = useState(batchCopyFolder(b));
  const [csvNote, setCsvNote] = useState<string>();
  const [cls, labelKey] = STATE[b.state];
  const label = t(labelKey);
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
      if (r.file) setCsvNote(t("batch.alsoSaved", { file: r.file }));
    });

  return (
    <>
      <ViewHeader
        title={b.title}
        actions={<span className={`t3-status ${cls}`}>{label}</span>}
        sub={<>
        {taskLine(b.task)}<Dot />{countLine(b)}
        {b.revitVersion && `${DOT}Revit ${b.revitVersion}`}
        {b.proposedBy !== "You" && `${DOT}${t("batch.proposedBy", { who: b.proposedBy })}`}
        {b.options.allowUpgrade && `${DOT}${t("batch.upgradeAllowed")}`}
        </>}
      />
      <ViewBody className="batch-detail">
      {notice}
      {b.message && <p className="t3-muted hint">{b.message}</p>}
      {(b.state === "running" || b.state === "applying") && (
        <div className="batch-progress" role="status">
          <span className="t3-meter" aria-hidden="true"><i style={{ width: `${Math.round((100 * done) / Math.max(1, b.files.length))}%` }} /></span>
          <span className="t3-data">{done} / {b.files.length}</span>
          {b.current !== undefined && <span className="t3-faint">{b.state === "applying" ? t("batch.sApplying") : t("batch.workingOn")} {b.files[b.current]?.name}</span>}
        </div>
      )}

      <div className="batch-table-wrap">
        <table className="t3-table batch-table" aria-label={t("batch.report")}>
          <thead>
            <tr>
              {b.state === "review" && <th aria-label={t("cs.includeCol")} />}
              <th>{t("dwg.file")}</th>
              <th>{t("summary.state")}</th>
              {cols.map((c) => <th key={c.key} className="n">{c.label}</th>)}
              {b.task.kind === "write" && <th className="n">{t("run.changesLabel")}</th>}
              <th className="n">{t("run.time")}</th>
              <th>{t("clash.note")}</th>
              <th aria-label={t("summary.details")} />
            </tr>
          </thead>
          <tbody>
            {b.files.map((f) => {
              const [fc, flKey] = FILE[f.status];
              const fl = t(flKey);
              const vals = new Map((f.values ?? []).map((v) => [`${v.check}:${v.metric}`, v.value]));
              const expanded = open === f.path;
              const note = [f.message, f.detached ? t("batch.openedDetached") : "", f.upgraded ? t("batch.upgraded") : "", f.dialogs?.length ? t("batch.nDialogs", { count: f.dialogs.length }) : ""].filter(Boolean).join(DOT);
              return (
                <Fragment key={f.path}>
                  <tr className={f.excluded ? "rv-out" : undefined}>
                    {b.state === "review" && (
                      <td>{f.status === "done" && !!f.rows?.length && <input type="checkbox" className="review-check" aria-label={t("cs.include", { name: f.name })} checked={!f.excluded} disabled={busy} onChange={(e) => void act(() => core.call("batch.exclude", { id: b.id, path: f.path, excluded: !e.target.checked }))} />}</td>
                    )}
                    <td className="batch-file" title={f.path}>{f.name}{f.info?.format && f.info.format !== b.revitVersion && <span className="t3-tag batch-tag">{f.info.format}</span>}{f.info?.workshared && <span className="t3-tag batch-tag">{t("batch.workshared")}</span>}</td>
                    <td><span className={`t3-status ${fc}`}>{fl}</span></td>
                    {cols.map((c) => <td key={c.key} className="n t3-data">{vals.get(c.key) ?? ""}</td>)}
                    {b.task.kind === "write" && <td className="n t3-data">{f.rows ? f.rows.length : ""}</td>}
                    <td className="n t3-data">{f.durationMs !== undefined ? fmtDuration(f.durationMs) : ""}</td>
                    <td className={`batch-note${f.status === "failed" ? " err" : ""}`}>{note}</td>
                    <td>
                      {(f.details?.length || f.rows?.length || f.refusedRows?.length || f.dialogs?.length) ? (
                        <button className="t3-icon-btn" title={expanded ? t("batch.hideDetails") : t("batch.showDetails")} aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : f.path)}>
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
        <section className="t3-card batch-step" aria-label={t("common.apply")}>
          <span className="t3-label">{t("common.apply")}</span>
          <label className="batch-check"><input type="radio" name="save" checked={mode === "copy"} onChange={() => setMode("copy")} /> {t("batch.saveCopyTo")}</label>
          {mode === "copy" && <FolderField aria-label={t("batch.copiesFolder")} value={copyFolder} onChange={setCopyFolder} />}
          <label className="batch-check"><input type="radio" name="save" checked={mode === "inPlace"} onChange={() => setMode("inPlace")} /> {t("batch.inPlace2")}</label>
          {b.files.some((f) => f.info?.workshared && f.status === "done" && !f.excluded && f.rows?.length) && <p className="hint warn batch-workshared" role="note">{t("batch.worksharedNote")}</p>}
          <p className="t3-faint hint">{t("batch.applyHint")}</p>
        </section>
      )}

      {csvNote && <p className="t3-faint hint">{csvNote}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        {b.state === "proposed" && <button className="t3-btn t3-btn--primary" disabled={busy || !!lock} onClick={() => void act(() => core.call("batch.start", { id: b.id }))}>{t("batch.startOn", { files: t("run.files", { count: b.files.length }) })}</button>}
        {b.state === "review" && (
          <button className="t3-btn t3-btn--primary" disabled={busy || !!lock || !rowsToApply || (mode === "copy" && !copyFolder.trim())} onClick={() => void act(() => core.call("batch.apply", { id: b.id, save: mode === "copy" ? { mode: "copy", folder: copyFolder.trim() } : { mode: "inPlace" } }))}>
            {t("batch.applyIn", { changes: t("run.changes", { count: rowsToApply }), files: t("run.files", { count: toApply.length }) })}
          </button>
        )}
        {(b.state === "proposed" || b.state === "review") && <LockText lock={lock} />}
        {(b.state === "running" || b.state === "applying") && <button className="t3-btn" disabled={busy || !!b.message} onClick={() => void act(() => core.call("batch.cancel", { id: b.id }))}>{t("common.cancel")}</button>}
        {b.state !== "proposed" && b.state !== "running" && b.state !== "applying" && <button className="t3-btn" onClick={onRunAgain}>{t("batch.runAgain")}</button>}
        {b.state !== "proposed" && b.state !== "running" && <button className="t3-btn" disabled={busy} onClick={() => void exportCsv()}>{t("batch.exportCsv")}</button>}
        {(b.state === "proposed" || b.state === "review") && <button className="t3-btn t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("batch.discard", { id: b.id }))}>{t("common.discard")}</button>}
      </div>
      {b.state !== "proposed" && b.state !== "running" && <ExportButtons source={{ kind: "batch", id: b.id }} />}
      </ViewBody>
    </>
  );
}

/** Batch runs over closed Revit files (docs/architecture.md 6.7): history on the left, a new run or one run's report on the right. */
export function BatchView() {
  const t = useT();
  const core = useCore();
  const [runs, setRuns] = useState<BatchRun[]>([]);
  const [selected, setSelected] = useState<string | "new">("new");
  /** "Run again": the batch the new form is filled with; `n` makes a fresh form each time. */
  const [again, setAgain] = useState<{ n: number; from?: BatchRun }>({ n: 0 });
  const blank = () => (setAgain((a) => (a.from ? { n: a.n + 1 } : a)), setSelected("new"));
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
    <ViewShell
      view="batch"
      label={t("batch.run")}
      sideLabel={t("batch.runs")}
      className="batch-main"
      side={<>
        <div className="side-head">
          <span className="t3-label">{t("batch.runs")}</span>
          <button className="t3-icon-btn" title={t("batch.newRun")} aria-pressed={selected === "new"} onClick={blank}>
            <i className="codicon codicon-add" aria-hidden="true" />
          </button>
        </div>
        <div className="side-body">
          {runs.length === 0 && <div className="side-empty"><Missing text={t("batch.noRuns")}><button type="button" className="t3-btn t3-btn--sm" onClick={blank}>{t("batch.newRun")}</button></Missing></div>}
          {runs.map((r) => (
            <button key={r.id} className="item batch-item" aria-current={r.id === selected} onClick={() => setSelected(r.id)}>
              <span className="item-title">{r.title}</span>
              <span className="batch-item-sub">
                <span className={`t3-status ${STATE[r.state][0]}`}>{t(STATE[r.state][1])}</span>
                <span className="t3-faint t3-data">{t("run.files", { count: r.files.length })}</span>
              </span>
            </button>
          ))}
        </div>
      </>}
    >
        {selected === "new" || !current
          ? <NewBatch key={again.n} {...(again.from ? { from: again.from } : {})} onStarted={(b) => (upsert(b), setAgain((a) => ({ n: a.n + 1 })), setSelected(b.id))} notice={error ? <p className="hint err">{error}</p> : null} />
          : <BatchDetail key={current.id} b={current} onRunAgain={() => (setAgain((a) => ({ n: a.n + 1, from: current })), setSelected("new"))} notice={error ? <p className="hint err">{error}</p> : null} />}
    </ViewShell>
  );
}
