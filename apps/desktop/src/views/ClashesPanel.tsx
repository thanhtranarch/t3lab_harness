import { CLASH_STATUSES, type Clash, type ClashElement, type ClashSet, type ClashSetWithClashes, type ClashStatus, type Project } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useCore } from "../core/useCore";
import { clashGroups, clashViewReducer, initialClashView, showTargets, statusCounts } from "../models/clashView";
import type { ModelFocus } from "./ModelsView";
import { ExportButtons } from "./IssueExport";

const STATUS_LABEL: Record<ClashStatus, string> = { new: "New", active: "Active", reviewed: "Reviewed", approved: "Approved", resolved: "Resolved" };
/** New and active clashes are red (DESIGN.md: red is for clashes), reviewed yellow, approved and resolved green. */
const STATUS_COLOR: Record<ClashStatus, string> = { new: "var(--t3-data-8)", active: "var(--t3-data-8)", reviewed: "var(--t3-data-3)", approved: "var(--t3-data-4)", resolved: "var(--t3-data-4)" };
const FORMAT: Record<ClashSet["format"], string> = { "navisworks-xml": "Navisworks XML", "navisworks-html": "Navisworks HTML", csv: "CSV" };

const elLabel = (e: ClashElement) => e.name ?? e.type ?? (e.elementId !== undefined ? `Element ${e.elementId}` : e.guid ?? "Unknown");
const elIds = (e: ClashElement) => [e.elementId !== undefined ? `id ${e.elementId}` : "", e.guid ?? "", e.layer ?? ""].filter(Boolean).join(" · ");

/** The Clashes view: import a report, filter, group by test, show in the model or Revit, make issues. */
export function ClashesPanel({ project, hasIfc, onShowInModel }: { project: Project; hasIfc: boolean; onShowInModel: (f: Omit<ModelFocus, "key">) => void }) {
  const core = useCore();
  const [sets, setSets] = useState<ClashSet[]>();
  const [setId, setSetId] = useState<string>();
  const [data, setData] = useState<ClashSetWithClashes>();
  const [files, setFiles] = useState<{ path: string; size: number }[]>([]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [view, dispatch] = useReducer(clashViewReducer, initialClashView);

  const loadSets = useCallback(
    (select?: string) =>
      core.call("clash.sets", { projectId: project.id }).then((s) => {
        setSets(s);
        setSetId((cur) => select ?? (cur && s.some((x) => x.id === cur) ? cur : s[0]?.id));
      }, (e: Error) => setError(e.message)),
    [core, project.id],
  );
  useEffect(() => {
    void loadSets();
    if (project.rootFolder) core.call("clash.files", { projectId: project.id }).then((f) => {
      setFiles(f);
      setPick((p) => p || f[0]?.path || "");
    }).catch(() => {});
  }, [core, project.id, project.rootFolder, loadSets]);
  useEffect(() => {
    setData(undefined);
    dispatch({ type: "reset" });
    if (!setId) return;
    core.call("clash.list", { projectId: project.id, setId }).then(setData, (e: Error) => setError(e.message));
  }, [core, project.id, setId]);

  const act = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      const msg = await f();
      if (msg) setNote(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const importReport = () =>
    act(async () => {
      const s = await core.call("clash.import", { projectId: project.id, path: pick });
      await loadSets(s.id);
      return `Imported ${s.count} clashes from ${s.file}${s.warnings.length ? `. ${s.warnings.length} note(s): ${s.warnings.slice(0, 3).join(" ")}` : "."}`;
    });

  const clashes = data?.clashes ?? [];
  const groups = useMemo(() => clashGroups(view, clashes), [view, clashes]);
  const counts = useMemo(() => statusCounts(clashes), [clashes]);
  const focused = clashes.find((c) => c.id === view.focused);

  const showModel = (c: Clash) => {
    const t = showTargets(c);
    onShowInModel({ guids: t.guids, ...(c.point ? { point: c.point } : {}), label: `${c.test} / ${c.name}` });
  };
  const showRevit = (c: Clash) =>
    act(async () => {
      const r = await core.call("clash.showInRevit", { projectId: project.id, setId: setId!, clashId: c.id, side: "both" });
      return `Selected ${r.selected} element(s) in Revit.${r.missing.length ? ` Not found: ${r.missing.join(", ")}.` : ""}`;
    });
  const makeIssues = (ids: string[]) =>
    act(async () => {
      const r = await core.call("clash.makeIssues", { projectId: project.id, setId: setId!, clashIds: ids });
      dispatch({ type: "clearSelection" });
      return `Made ${r.created.length} issue(s)${r.skipped ? `; ${r.skipped} clash(es) already had one` : ""}. They can be exported with the project's issues.`;
    });

  return (
    <div className="mdl-grid clash-grid">
      <aside className="t3-tile mdl-side" aria-label="Clash reports">
        <div className="side-head"><span className="t3-label">Import a report</span></div>
        <div className="proj-body clash-import">
          {!project.rootFolder ? (
            <p className="t3-muted hint">This project has no folder. Set one in the project settings in Chat.</p>
          ) : files.length ? (
            <>
              <select className="t3-select" aria-label="Report file" value={pick} onChange={(e) => setPick(e.target.value)}>
                {files.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
              </select>
              <button className="t3-btn t3-btn--sm" disabled={busy || !pick} onClick={() => void importReport()}>Import clashes</button>
            </>
          ) : (
            <p className="t3-muted hint">No .xml, .html or .csv files in the project folder.</p>
          )}
          <p className="t3-faint hint">Navisworks Clash Detective: Report → XML or HTML (Tabular). Or any CSV with a clash name column and A / B element columns.</p>
        </div>
        <div className="side-head"><span className="t3-label">Clash sets</span></div>
        <div className="side-body">
          {sets?.length === 0 && <p className="t3-muted side-empty">No report imported yet.</p>}
          {sets?.map((s) => (
            <button key={s.id} className="item" aria-current={s.id === setId} onClick={() => setSetId(s.id)} title={s.file}>
              <span className="item-title">{s.file.split("/").pop()}</span>
              <span className="item-sub t3-faint t3-data">{FORMAT[s.format]} · {s.count} clashes · {s.importedAt.slice(0, 16).replace("T", " ")}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className="t3-tile scroll-view clash-main" aria-label="Clashes">
        {!data ? (
          <p className="t3-muted">{setId ? "Reading the clash set…" : "Import a clash report to list its clashes."}</p>
        ) : (
          <>
            <div className="clash-filters">
              <input className="t3-input clash-search" type="search" placeholder="Filter by name, element, id, grid or level" aria-label="Filter clashes" value={view.query} onChange={(e) => dispatch({ type: "query", query: e.target.value })} />
              <select className="t3-select clash-test" aria-label="Test" value={view.test} onChange={(e) => dispatch({ type: "test", test: e.target.value })}>
                <option value="">All tests ({data.tests.length})</option>
                {data.tests.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count})</option>)}
              </select>
              <div className="t3-seg" role="group" aria-label="Status">
                {CLASH_STATUSES.map((st) => (
                  <button key={st} aria-pressed={view.statuses.includes(st)} onClick={() => dispatch({ type: "toggleStatus", status: st })}>
                    {STATUS_LABEL[st]} <span className="t3-data t3-faint">{counts[st]}</span>
                  </button>
                ))}
              </div>
              <label className="guard-switch">
                <input type="checkbox" checked={view.groupByTest} onChange={(e) => dispatch({ type: "groupByTest", on: e.target.checked })} /> Group by test
              </label>
              <span className="grow" />
              <button className="t3-btn t3-btn--sm" disabled={busy || !view.selected.length} onClick={() => void makeIssues(view.selected)}>
                Make issues{view.selected.length ? ` (${view.selected.length})` : ""}
              </button>
            </div>
            <ExportButtons source={{ kind: "issues", id: project.id }} label="Export project issues" />
            {note && <p className="t3-status t3-status--ok clash-note">{note}</p>}
            {error && <div className="run-error notice" role="alert">{error}</div>}
            {data.warnings.length > 0 && <p className="t3-faint hint">{data.warnings.length} note(s) from the import: {data.warnings.slice(0, 2).join(" ")}</p>}
            <table className="t3-table clash-table">
              <thead>
                <tr>
                  <th className="clash-check"><span className="sr-only">Select</span></th>
                  <th>Clash</th>
                  <th>Status</th>
                  <th className="n">Distance{data.units ? ` (${data.units})` : ""}</th>
                  <th>Grid · level</th>
                  <th>Element A</th>
                  <th>Element B</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.test || "all"}>
                  {view.groupByTest && (
                    <tr className="clash-group">
                      <td><input type="checkbox" aria-label={`Select all of ${g.test}`} checked={g.clashes.every((c) => view.selected.includes(c.id))} onChange={() => dispatch({ type: "selectAll", ids: g.clashes.map((c) => c.id) })} /></td>
                      <td colSpan={6}>
                        <button className="clash-group-btn" aria-expanded={!g.collapsed} onClick={() => dispatch({ type: "toggleGroup", test: g.test })}>
                          <i className={`codicon codicon-chevron-${g.collapsed ? "right" : "down"}`} aria-hidden="true" /> <span className="t3-label">{g.test}</span>
                        </button>{" "}
                        <span className="t3-data t3-faint">{g.clashes.length}</span>{" "}
                        {CLASH_STATUSES.filter((st) => g.counts[st]).map((st) => (
                          <span key={st} className="t3-tag" style={{ ["--c" as string]: STATUS_COLOR[st] }}>{g.counts[st]} {STATUS_LABEL[st]}</span>
                        ))}
                      </td>
                    </tr>
                  )}
                  {!g.collapsed &&
                    g.clashes.map((c) => (
                      <tr key={c.id} aria-selected={c.id === view.focused} className="clash-row" onClick={() => dispatch({ type: "focus", id: c.id })}>
                        <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${c.name}`} checked={view.selected.includes(c.id)} onChange={() => dispatch({ type: "toggleSelect", id: c.id })} /></td>
                        <td className="t3-data">{view.groupByTest ? c.name : `${c.test} / ${c.name}`}</td>
                        <td><span className="t3-tag" style={{ ["--c" as string]: STATUS_COLOR[c.status] }}>{STATUS_LABEL[c.status]}</span></td>
                        <td className="t3-data n">{c.distance?.toFixed(3) ?? ""}</td>
                        <td className="t3-data">{[c.grid, c.level].filter(Boolean).join(" · ")}</td>
                        <td><span className="clash-el">{elLabel(c.a)}</span><span className="t3-data t3-faint clash-ids">{elIds(c.a)}</span></td>
                        <td><span className="clash-el">{elLabel(c.b)}</span><span className="t3-data t3-faint clash-ids">{elIds(c.b)}</span></td>
                      </tr>
                    ))}
                </tbody>
              ))}
            </table>
            {groups.length === 0 && <p className="t3-muted">No clash matches the filters.</p>}
          </>
        )}
      </section>

      {focused && (
        <section className="t3-float props-card clash-card" aria-label="Clash">
          <div className="clash-card-head">
            <h2 className="t3-title">{focused.name}</h2>
            <button className="t3-icon-btn" title="Close" onClick={() => dispatch({ type: "focus", id: undefined })}><i className="codicon codicon-close" aria-hidden="true" /></button>
          </div>
          <dl className="props">
            <dt className="t3-label">Test</dt><dd>{focused.test}</dd>
            <dt className="t3-label">Status</dt><dd>{STATUS_LABEL[focused.status]}</dd>
            {focused.distance !== undefined && <><dt className="t3-label">Distance</dt><dd className="t3-data">{focused.distance}{data?.units ? ` ${data.units}` : ""}</dd></>}
            {(focused.grid || focused.level) && <><dt className="t3-label">Grid</dt><dd className="t3-data">{[focused.grid, focused.level].filter(Boolean).join(" : ")}</dd></>}
            {focused.point && <><dt className="t3-label">Point</dt><dd className="t3-data">{focused.point.map((v) => v.toFixed(2)).join(", ")}</dd></>}
            <dt className="t3-label">A</dt><dd>{elLabel(focused.a)}<br /><span className="t3-data t3-faint">{elIds(focused.a) || "no id"}</span></dd>
            <dt className="t3-label">B</dt><dd>{elLabel(focused.b)}<br /><span className="t3-data t3-faint">{elIds(focused.b) || "no id"}</span></dd>
            {focused.description && <><dt className="t3-label">Note</dt><dd>{focused.description}</dd></>}
          </dl>
          <div className="clash-card-actions">
            <button className="t3-btn t3-btn--sm" disabled={!hasIfc || !showTargets(focused).guids.length} title={!showTargets(focused).guids.length ? "This clash has no IFC GlobalId" : !hasIfc ? "No IFC model in the project folder" : undefined} onClick={() => showModel(focused)}>Show in model</button>
            <button className="t3-btn t3-btn--sm" disabled={busy || !showTargets(focused).elementIds.length} title={!showTargets(focused).elementIds.length ? "This clash has no Revit ElementId" : undefined} onClick={() => void showRevit(focused)}>Show in Revit</button>
            <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void makeIssues([focused.id])}>Make issue</button>
          </div>
        </section>
      )}
    </div>
  );
}
