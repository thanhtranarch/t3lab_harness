import { CLASH_MAKE_ISSUES_MAX, CLASH_STATUSES, type Clash, type ClashElement, type ClashSet, type ClashSetWithClashes, type ClashStatus, type Project } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { formatDateTime, type MessageKey, useT, t } from "../i18n";
import { clashGroups, clashViewReducer, initialClashView, selectionState, showTargets, statusCounts } from "../models/clashView";
import type { ModelFocus } from "./ModelsView";
import { NoFolderNote } from "./ProjectBar";
import { ExportButtons } from "./IssueExport";
import { Segmented } from "./Segmented";
import { DOT, Dot } from "./Dots";
import { Info } from "./Sections";

const STATUS_KEY: Record<ClashStatus, MessageKey> = { new: "cs.new", active: "memory.active", reviewed: "clash.reviewed", approved: "clash.approved", resolved: "clash.resolved" };
const statusLabel = (s: ClashStatus) => t(STATUS_KEY[s]);
/** New and active clashes are red (DESIGN.md: red is for clashes), reviewed yellow, approved and resolved green. */
const STATUS_COLOR: Record<ClashStatus, string> = { new: "var(--t3-data-8)", active: "var(--t3-data-8)", reviewed: "var(--t3-data-3)", approved: "var(--t3-data-4)", resolved: "var(--t3-data-4)" };
const FORMAT: Record<ClashSet["format"], string> = { "navisworks-xml": "Navisworks XML", "navisworks-html": "Navisworks HTML", csv: "CSV" };

const elLabel = (e: ClashElement) => e.name ?? e.type ?? (e.elementId !== undefined ? t("clash.elementN", { id: e.elementId }) : e.guid ?? t("common.unknown"));
const elIds = (e: ClashElement) => [e.elementId !== undefined ? `id ${e.elementId}` : "", e.guid ?? "", e.layer ?? ""].filter(Boolean).join(DOT);

/** Ticks or clears every clash the filters show; a dash when only some of them are ticked. */
function SelectAllShown({ selected, ids, onToggle }: { selected: string[]; ids: string[]; onToggle: () => void }) {
  const t = useT();
  const box = useRef<HTMLInputElement>(null);
  const state = selectionState(selected, ids);
  useEffect(() => {
    if (box.current) box.current.indeterminate = state === "some";
  }, [state]);
  return <input ref={box} type="checkbox" className="clash-select-all" aria-label={t("clash.selectAll")} disabled={!ids.length} checked={state === "all"} onChange={onToggle} />;
}

/** The Clashes view: import a report, filter, group by test, show in the model or Revit, make issues. */
/** `frame` places the two parts in the view shell: the reports (side list) and the clash table (body). */
export function ClashesPanel({ project, hasIfc, onShowInModel, frame }: { project: Project; hasIfc: boolean; onShowInModel: (f: Omit<ModelFocus, "key">) => void; frame: (side: ReactNode, main: ReactNode) => ReactNode }) {
  const t = useT();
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
  /** Ids of the issues the last "Make issues" created, for their own export. */
  const [made, setMade] = useState<string[]>([]);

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
    setMade([]);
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
      return `${t("clash.imported", { count: s.count, file: s.file })}${s.warnings.length ? `. ${t("clash.notes", { n: s.warnings.length, text: s.warnings.slice(0, 3).join(" ") })}` : "."}`;
    });

  const clashes = data?.clashes ?? [];
  const groups = useMemo(() => clashGroups(view, clashes), [view, clashes]);
  const counts = useMemo(() => statusCounts(clashes), [clashes]);
  const focused = clashes.find((c) => c.id === view.focused);
  const shownIds = groups.flatMap((g) => g.clashes.map((c) => c.id));
  const tooMany = view.selected.length > CLASH_MAKE_ISSUES_MAX;

  const showModel = (c: Clash) => {
    const t = showTargets(c);
    onShowInModel({ guids: t.guids, ...(c.point ? { point: c.point } : {}), label: `${c.test} / ${c.name}` });
  };
  const showRevit = (c: Clash) =>
    act(async () => {
      const r = await core.call("clash.showInRevit", { projectId: project.id, setId: setId!, clashId: c.id, side: "both" });
      return `${t("cs.selected", { elements: t("run.elements", { count: r.selected }) })}${r.missing.length ? ` ${t("cs.notFound", { ids: r.missing.join(", ") })}` : ""}`;
    });
  const makeIssues = (ids: string[]) =>
    act(async () => {
      setMade([]);
      const r = await core.call("clash.makeIssues", { projectId: project.id, setId: setId!, clashIds: ids });
      setMade(r.created.map((i) => i.id));
      dispatch({ type: "clearSelection" });
      return `${t("clash.made", { n: r.created.length })}${r.skipped ? `; ${t("clash.skipped", { n: r.skipped })}` : ""}. ${t("clash.exportable")}`;
    });

  return frame(
      <>
        <div className="side-head"><span className="t3-label">{t("clash.importReport")}</span></div>
        <div className="proj-body clash-import">
          {!project.rootFolder ? (
            <NoFolderNote text={t("models.noFolder")} />
          ) : files.length ? (
            <>
              <select className="t3-select" aria-label={t("clash.reportFile")} value={pick} onChange={(e) => setPick(e.target.value)}>
                {files.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
              </select>
              <button className="t3-btn t3-btn--sm" disabled={busy || !pick} onClick={() => void importReport()}>{t("clash.importClashes")}</button>
            </>
          ) : (
            <p className="t3-muted hint">{t("clash.noFiles")}</p>
          )}
          <Info text={t("clash.how")} />
        </div>
        <div className="side-head"><span className="t3-label">{t("clash.sets")}</span></div>
        <div className="side-body">
          {sets?.length === 0 && <p className="t3-muted side-empty">{t("clash.noReport")}</p>}
          {sets?.map((s) => (
            <button key={s.id} className="item" aria-current={s.id === setId} onClick={() => setSetId(s.id)} title={s.file}>
              <span className="item-title">{s.file.split("/").pop()}</span>
              <span className="item-sub t3-faint t3-data">{FORMAT[s.format]}<Dot />{t("clash.nClashes", { count: s.count })}<Dot />{formatDateTime(s.importedAt)}</span>
            </button>
          ))}
        </div>
      </>,
      <>
      <section className="clash-main" aria-label={t("models.clashes")}>
        {!data ? (
          <p className="t3-muted">{setId ? t("clash.reading") : t("clash.importFirst")}</p>
        ) : (
          <>
            <div className="clash-filters">
              <input className="t3-input clash-search" type="search" placeholder={t("clash.filterPh")} aria-label={t("clash.filter")} value={view.query} onChange={(e) => dispatch({ type: "query", query: e.target.value })} />
              <select className="t3-select clash-test" aria-label={t("clash.test")} value={view.test} onChange={(e) => dispatch({ type: "test", test: e.target.value })}>
                <option value="">{t("clash.allTests", { n: data.tests.length })}</option>
                {data.tests.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count})</option>)}
              </select>
              <Segmented label={t("common.status")}>
                {CLASH_STATUSES.map((st) => (
                  <button key={st} aria-pressed={view.statuses.includes(st)} onClick={() => dispatch({ type: "toggleStatus", status: st })}>
                    {statusLabel(st)} <span className="t3-data t3-faint">{counts[st]}</span>
                  </button>
                ))}
              </Segmented>
              <label className="guard-switch">
                <input type="checkbox" checked={view.groupByTest} onChange={(e) => dispatch({ type: "groupByTest", on: e.target.checked })} /> {t("clash.groupByTest")}
              </label>
              <span className="grow" />
              <button className="t3-btn t3-btn--sm" disabled={busy || !view.selected.length || tooMany} onClick={() => void makeIssues(view.selected)}>
                {t("clash.makeIssues")}{view.selected.length ? ` (${view.selected.length})` : ""}
              </button>
            </div>
            <ExportButtons source={{ kind: "issues", id: project.id }} projectId={project.id} label={t("clash.exportProject")} />
            {tooMany && <p className="hint err" role="alert">{t("clash.tooMany", { max: CLASH_MAKE_ISSUES_MAX, n: view.selected.length })}</p>}
            {note && <p className="t3-status t3-status--ok clash-note">{note}</p>}
            {made.length > 0 && <ExportButtons key={made[0]} source={{ kind: "issues-some", id: project.id, ids: made }} label={t("clash.exportNew", { count: made.length })} />}
            {error && <div className="run-error notice" role="alert">{error}</div>}
            {data.warnings.length > 0 && <p className="t3-faint hint">{t("clash.importNotes", { n: data.warnings.length, text: data.warnings.slice(0, 2).join(" ") })}</p>}
            <table className="t3-table clash-table">
              <thead>
                <tr>
                  <th className="clash-check"><SelectAllShown selected={view.selected} ids={shownIds} onToggle={() => dispatch({ type: "selectAll", ids: shownIds })} /></th>
                  <th>{t("clash.clash")}</th>
                  <th>{t("common.status")}</th>
                  <th className="n">{t("clash.distance")}{data.units ? ` (${data.units})` : ""}</th>
                  <th>{t("clash.gridLevel")}</th>
                  <th>{t("clash.elA")}</th>
                  <th>{t("clash.elB")}</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.test || "all"}>
                  {view.groupByTest && (
                    <tr className="clash-group">
                      <td><input type="checkbox" aria-label={t("clash.selectAllOf", { name: g.test })} checked={g.clashes.every((c) => view.selected.includes(c.id))} onChange={() => dispatch({ type: "selectAll", ids: g.clashes.map((c) => c.id) })} /></td>
                      <td colSpan={6}>
                        <button className="clash-group-btn" aria-expanded={!g.collapsed} onClick={() => dispatch({ type: "toggleGroup", test: g.test })}>
                          <i className={`codicon codicon-chevron-${g.collapsed ? "right" : "down"}`} aria-hidden="true" /> <span className="t3-label">{g.test}</span>
                        </button>{" "}
                        <span className="t3-data t3-faint">{g.clashes.length}</span>{" "}
                        {CLASH_STATUSES.filter((st) => g.counts[st]).map((st) => (
                          <span key={st} className="t3-tag" style={{ ["--c" as string]: STATUS_COLOR[st] }}>{g.counts[st]} {statusLabel(st)}</span>
                        ))}
                      </td>
                    </tr>
                  )}
                  {!g.collapsed &&
                    g.clashes.map((c) => (
                      <tr key={c.id} aria-selected={c.id === view.focused} className="clash-row" onClick={() => dispatch({ type: "focus", id: c.id })}>
                        <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={t("clash.selectOne", { name: c.name })} checked={view.selected.includes(c.id)} onChange={() => dispatch({ type: "toggleSelect", id: c.id })} /></td>
                        <td className="t3-data">{view.groupByTest ? c.name : `${c.test} / ${c.name}`}</td>
                        <td><span className="t3-tag" style={{ ["--c" as string]: STATUS_COLOR[c.status] }}>{statusLabel(c.status)}</span></td>
                        <td className="t3-data n">{c.distance?.toFixed(3) ?? ""}</td>
                        <td className="t3-data">{[c.grid, c.level].filter(Boolean).join(DOT)}</td>
                        <td><span className="clash-el">{elLabel(c.a)}</span><span className="t3-data t3-faint clash-ids">{elIds(c.a)}</span></td>
                        <td><span className="clash-el">{elLabel(c.b)}</span><span className="t3-data t3-faint clash-ids">{elIds(c.b)}</span></td>
                      </tr>
                    ))}
                </tbody>
              ))}
            </table>
            {groups.length === 0 && <p className="t3-muted">{t("clash.noMatch")}</p>}
          </>
        )}
      </section>

      {focused && (
        <section className="t3-float props-card clash-card" aria-label={t("clash.clash")}>
          <div className="clash-card-head">
            <h2 className="t3-title">{focused.name}</h2>
            <button className="t3-icon-btn" title={t("common.close")} onClick={() => dispatch({ type: "focus", id: undefined })}><i className="codicon codicon-close" aria-hidden="true" /></button>
          </div>
          <dl className="props">
            <dt className="t3-label">{t("clash.test")}</dt><dd>{focused.test}</dd>
            <dt className="t3-label">{t("common.status")}</dt><dd>{statusLabel(focused.status)}</dd>
            {focused.distance !== undefined && <><dt className="t3-label">{t("clash.distance")}</dt><dd className="t3-data">{focused.distance}{data?.units ? ` ${data.units}` : ""}</dd></>}
            {(focused.grid || focused.level) && <><dt className="t3-label">{t("clash.grid")}</dt><dd className="t3-data">{[focused.grid, focused.level].filter(Boolean).join(" : ")}</dd></>}
            {focused.point && <><dt className="t3-label">{t("clash.point")}</dt><dd className="t3-data">{focused.point.map((v) => v.toFixed(2)).join(", ")}</dd></>}
            <dt className="t3-label">A</dt><dd>{elLabel(focused.a)}<br /><span className="t3-data t3-faint">{elIds(focused.a) || "no id"}</span></dd>
            <dt className="t3-label">B</dt><dd>{elLabel(focused.b)}<br /><span className="t3-data t3-faint">{elIds(focused.b) || "no id"}</span></dd>
            {focused.description && <><dt className="t3-label">{t("clash.note")}</dt><dd>{focused.description}</dd></>}
          </dl>
          <div className="clash-card-actions">
            <button className="t3-btn t3-btn--sm" disabled={!hasIfc || !showTargets(focused).guids.length} title={!showTargets(focused).guids.length ? t("clash.noGuid") : !hasIfc ? t("clash.noIfcModel") : undefined} onClick={() => showModel(focused)}>{t("clash.showModel")}</button>
            <button className="t3-btn t3-btn--sm" disabled={busy || !showTargets(focused).elementIds.length} title={!showTargets(focused).elementIds.length ? t("clash.noElId") : undefined} onClick={() => void showRevit(focused)}>{t("clash.showRevit")}</button>
            <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void makeIssues([focused.id])}>{t("clash.makeIssue")}</button>
          </div>
        </section>
      )}
      </>,
  );
}
