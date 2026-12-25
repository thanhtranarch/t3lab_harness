import { buildReviewGuide, revitDocumentName, type ChangeSet, type ReviewStop, type ReviewStopLevel, type RevitChangeItem } from "@t3lab/protocol";
import { useMemo, useState } from "react";
import type { CoreClient } from "../core/client";
import { useCoreData } from "../core/coreData";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ApplyToCopy, CheckResults, ExportButtons, SET_STATE } from "./IssueExport";
import { OverlapNote, useChangeSetOverlaps } from "./ChangeSetOverlap";
import type { MessageKey } from "../i18n";
import { useT, t } from "../i18n";
import { DOT, Dot } from "./Dots";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const STATUS: Record<RevitChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  copied: ["t3-status--ok", "cs.inCopy"],
  conflict: ["t3-status--warn", "cs.conflictRevit"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.notApplied"],
};

function rowState(i: RevitChangeItem): [string, string] {
  if (i.status === "pending" && i.excluded) return ["t3-status--ring", t("cs.leftOut")];
  const [cls, key] = STATUS[i.status];
  return [cls, t(key)];
}

/** Why Revit refused the preview token (stale_preview `reason`); another code is shown as it is. */
const STALE_REASON: Record<string, MessageKey> = {
  model_changed: "cs.staleModelChanged",
  arguments_changed: "cs.staleArgumentsChanged",
  expired: "cs.staleExpired",
  already_used: "cs.staleAlreadyUsed",
  unknown_token: "cs.staleUnknownToken",
  other_document: "cs.staleOtherDocument",
  other_tool: "cs.staleOtherTool",
};

export function staleReason(reason: string): string {
  const key = STALE_REASON[reason];
  return key ? t(key) : t("cs.staleOther", { reason });
}

/** A value as Revit shows it; an empty value is shown as a dash. */
const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/** The field column of a row: a parameter name, or what happens to the element (preview rows). */
function fieldLabel(i: RevitChangeItem): string {
  return i.change === "created" ? t("cs.createdElement") : i.change === "deleted" ? t("cs.deletedElement") : i.change === "modified" ? t("cs.modifiedElement") : i.parameter;
}

const LEVEL: Record<ReviewStopLevel, [string, MessageKey]> = {
  look_closely: ["rv-level--look", "cs.guideLook"],
  normal: ["rv-level--normal", "cs.guideNormal"],
  routine: ["rv-level--routine", "cs.guideRoutine"],
};

/** Items `changeset.select` takes at most. */
const SELECT_MAX = 2000;

/** A stop's key that stays the same while the set changes: its rule, category and parameter. */
const stopKey = (s: ReviewStop) => JSON.stringify([s.rule, s.category ?? null, s.parameter ?? null]);

const selectedLine = (selected: number, missing: number[] = []) =>
  `${t("cs.selected", { elements: t("run.elements", { count: selected }) })}${missing.length ? ` ${t("cs.notFound", { ids: missing.join(", ") })}` : ""}`;

/**
 * Selects elements a check failed on and returns the line to show (throws the error). Elements with
 * a row in the set use the panel's own changeset.select (it stays with the set's Revit window).
 * A check of the whole document can name others: those go to the add-in's set_selection through
 * tools.call, which the permission rules decide as usual (they may ask in the chat).
 */
export async function selectFailed(core: Pick<CoreClient, "call">, changeSet: ChangeSet, elementIds: number[]): Promise<string> {
  const ids = [...new Set(elementIds)].slice(0, SELECT_MAX);
  const itemIds = ids.map((id) => changeSet.items.find((i) => i.kind === "revit" && i.elementId === id && !(i.change === "created" && i.status === "pending"))?.id);
  if (itemIds.every((x): x is string => !!x)) {
    const r = await core.call("changeset.select", { changeSetId: changeSet.id, itemIds });
    return selectedLine(r.selected, r.missing);
  }
  const r = await core.call("tools.call", { toolId: "revit__set_selection", args: { element_ids: ids, zoom: true }, conversationId: changeSet.conversationId, client: "chat" });
  if (r.isError) throw new Error(r.text);
  return selectedLine(ids.length);
}

/** Leaves a stop's pending rows out of Apply, or puts them back, in one changeset.exclude. */
export async function excludeStopRows(core: Pick<CoreClient, "call">, changeSet: ChangeSet, stop: ReviewStop, excluded: boolean): Promise<void> {
  const ids = new Set(stop.itemIds);
  const itemIds = changeSet.items.filter((i) => ids.has(i.id) && i.status === "pending" && i.excluded !== excluded).map((i) => i.id);
  if (!itemIds.length) return;
  try {
    await core.call("changeset.exclude", { changeSetId: changeSet.id, itemIds, excluded });
  } catch {
    // The web page can be newer than the Core on the PC, which then takes one row at a time. Any
    // other reason comes back from the first row and is shown.
    for (const itemId of itemIds) await core.call("changeset.exclude", { changeSetId: changeSet.id, itemId, excluded });
  }
}

/** The Guide switch is the user's choice on this PC (off until they turn it on). */
const GUIDE_KEY = "t3.reviewGuide";

const guideRemembered = () => {
  try {
    return localStorage.getItem(GUIDE_KEY) === "1";
  } catch {
    return false;
  }
};

export const rememberGuide = (on: boolean) => {
  try {
    localStorage.setItem(GUIDE_KEY, on ? "1" : "0");
  } catch {
    // Private mode: the switch simply starts off next time.
  }
};

/**
 * A stop's title and why in the UI language, worded from its fields (rule, level, counts, category,
 * parameter) and the set's rows in it, not from the English text of buildReviewGuide.
 */
export function stopWords(stop: ReviewStop, rows: RevitChangeItem[]): { title: string; why: string } {
  const ids = new Set(stop.itemIds);
  const mine = rows.filter((r) => ids.has(r.id));
  const categories = [...new Set(mine.map((r) => r.category ?? t("cs.guideNoCategory")))].sort().join(", ");
  const n = stop.elements;
  switch (stop.rule) {
    case "deleted":
      return { title: t("cs.guideDeleted", { count: n }), why: t("cs.guideDeletedWhy", { categories }) };
    case "created":
      return { title: t("cs.guideCreated", { count: n }), why: t("cs.guideCreatedWhy", { categories }) };
    case "type_change":
      return { title: t("cs.guideType", { count: n }), why: t("cs.guideTypeWhy") };
    case "other_discipline":
      return { title: t("cs.guideOther", { count: n }), why: t("cs.guideOtherWhy", { categories }) };
    case "empty_value":
      return { title: t("cs.guideCleared", { count: stop.itemIds.length }), why: t("cs.guideClearedWhy") };
    case "group": {
      const title = `${stop.category ?? t("cs.guideNoCategory")}${DOT}${stop.parameter ?? ""}`;
      const pairs = new Set(mine.map((r) => JSON.stringify([show(r.before), show(r.after)])));
      const first = mine[0];
      const counts = `${t("run.changes", { count: stop.itemIds.length })}${DOT}${t("run.elements", { count: n })}`;
      if (pairs.size === 1 && first) {
        const vars = { before: show(first.before), after: show(first.after) };
        return { title, why: stop.level === "routine" ? t("cs.guideRoutineWhy", { ...vars, elements: t("run.elements", { count: n }) }) : `${counts}. ${t("cs.guideSameWhy", vars)}` };
      }
      return { title, why: `${counts}. ${t("cs.guideValuesWhy", { count: pairs.size })}` };
    }
  }
}

/**
 * The review guide (T28): the stops of buildReviewGuide, "look closely" first, each with its level
 * mark, why and examples. A click on a stop filters the table to it and selects its elements in
 * Revit (a second click shows all rows again); "Exclude this stop" leaves its pending rows out
 * through changeset.exclude (staged sets only: a preview is applied whole).
 */
export function ReviewGuideList({ stops, rows, focus, canExclude, busy, onFocus, onExclude }: {
  stops: ReviewStop[];
  rows: RevitChangeItem[];
  focus: string | null;
  canExclude: boolean;
  busy: boolean;
  onFocus: (stop: ReviewStop | null) => void;
  onExclude: (stop: ReviewStop, excluded: boolean) => void;
}) {
  const t = useT();
  if (!stops.length) return <p className="t3-faint hint review-note">{t("cs.guideEmpty")}</p>;
  const byId = new Map(rows.map((r) => [r.id, r]));
  return (
    <ol className="rv-guide" aria-label={t("cs.guide")}>
      {stops.map((s) => {
        const key = stopKey(s);
        const on = key === focus;
        const [cls, level] = LEVEL[s.level];
        const words = stopWords(s, rows);
        const pending = s.itemIds.map((id) => byId.get(id)).filter((r): r is RevitChangeItem => !!r && r.status === "pending");
        const allOut = pending.length > 0 && pending.every((r) => r.excluded);
        return (
          <li key={key} className="rv-stop" aria-current={on ? "true" : undefined}>
            <button className="rv-stop-pick" disabled={busy} aria-pressed={on} title={on ? t("cs.guideShowAll") : t("cs.guideShowStop")} onClick={() => onFocus(on ? null : s)}>
              <span className="rv-stop-head">
                <span className={`t3-tag ${cls}`}>{t(level)}</span>
                <span className="rv-stop-title">{words.title}</span>
              </span>
              <span className="t3-muted hint">{words.why}</span>
              {s.examples.length > 0 && <span className="t3-faint t3-data rv-stop-ex">{s.examples.join(DOT)}</span>}
            </button>
            {canExclude && pending.length > 0 && (
              <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onExclude(s, !allOut)}>{allOut ? t("cs.guideInclude") : t("cs.guideExclude")}</button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Revit change set review (screen 19, docs/architecture.md 5.8): one row per element and
 * parameter from the add-in's dry run, with before → after and Revit warnings. Nothing is
 * in the model until Apply, which makes one item in Revit's Undo list.
 *
 * A set made from a preview of the external add-in (changeSet.preview) is applied whole with its
 * token: no row can be left out, Apply is off when Revit would roll it back (the reasons are listed),
 * and after stale_preview (with Revit's reason) "Preview again" runs the dry run again and replaces the rows.
 *
 * The "Guide" switch above the table shows the set as a tour of stops (T28, buildReviewGuide).
 * `discipline` is the id of the chat's discipline profile: changes to a category the profile does
 * not list get a "look closely" stop. Without it (or with no categories) there is no such stop.
 */
export function RevitChangeSetPanel({ changeSet, onClose, discipline }: {
  changeSet: ChangeSet;
  onClose: () => void;
  discipline?: string;
}) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("apply");
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const rows = changeSet.items.filter((i): i is RevitChangeItem => i.kind === "revit");
  const sum = changeSummary(changeSet);
  const open = changeSet.state === "open";
  const doc = changeSet.document;
  const where = doc ? `${revitDocumentName(doc)}${doc.version ? ` (Revit ${doc.version})` : ""}` : "Revit";
  const pendingElements = new Set(rows.filter((i) => i.status === "pending" && !i.excluded).map((i) => i.elementId)).size;
  const applied = rows.filter((i) => i.status === "applied").length;
  const preview = changeSet.preview;
  const blocked = !!preview && (!preview.canApply || !!preview.stale);
  const overlaps = useChangeSetOverlaps(changeSet);
  const [asking, setAsking] = useState(false);
  const [guide, setGuide] = useState(guideRemembered);
  const [focus, setFocus] = useState<string | null>(null);
  const profiles = useCoreData("disciplines.list", discipline ? {} : undefined).data;
  const ownCategories = profiles?.find((d) => d.id === discipline)?.categories;
  const stops = useMemo(() => buildReviewGuide(changeSet, ownCategories?.length ? { ownCategories } : {}), [changeSet, ownCategories]);
  const focused = guide && focus !== null ? stops.find((s) => stopKey(s) === focus) : undefined;
  const shownIds = focused ? new Set(focused.itemIds) : null;
  const tableRows = shownIds ? rows.filter((i) => shownIds.has(i.id)) : rows;

  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setNote(undefined);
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
  const exclude = (i: RevitChangeItem, excluded: boolean) => act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded }));
  const excludeStop = (s: ReviewStop, excluded: boolean) => act(() => excludeStopRows(core, changeSet, s, excluded));
  const repreview = () => act(() => core.call("changeset.repreview", { changeSetId: changeSet.id }));
  const select = (itemIds?: string[]) =>
    act(async () => {
      const r = await core.call("changeset.select", { changeSetId: changeSet.id, ...(itemIds ? { itemIds } : {}) });
      setNote(selectedLine(r.selected, r.missing));
    });
  const selectChecked = (elementIds: number[]) => act(async () => setNote(await selectFailed(core, changeSet, elementIds)));

  const focusStop = (s: ReviewStop | null) => {
    setFocus(s ? stopKey(s) : null);
    if (s) void select(s.itemIds.slice(0, SELECT_MAX));
  };

  return (
    <section className="review review--revit" aria-label={doc ? t("cs.revitReviewFor", { name: revitDocumentName(doc) }) : t("cs.revitReview")}>
      <div className="review-head">
        <span className="t3-label">{t("cs.revitChanges")}</span>
        {doc && <span className="t3-data" title={doc.path || doc.title}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{t(SET_STATE[changeSet.state])}</span>
        <span className="t3-faint t3-data">{t("run.changes", { count: rows.length })}<Dot />{t("run.elements", { count: sum.elements })}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      <p className="t3-muted hint review-note">
        <span className="t3-data">{where}</span>
        {open && `${DOT}${preview ? t("cs.previewNothingYet", { tool: preview.tool }) : t("cs.revitNothingYet")}`}
        {changeSet.state === "applied" && (applied
          ? `${DOT}${preview ? t("cs.previewApplied", { tool: preview.tool }) : t("cs.revitApplied", { changes: t("run.changes", { count: applied }), name: changeSet.undoName ? ` "${changeSet.undoName}"` : "" })}`
          : `${DOT}${t("cs.nothingApplied")}`)}
        {changeSet.note && ` ${changeSet.note}`}
      </p>
      {changeSet.autoApplied && <p className="t3-muted hint review-note" role="status">{t("cs.autoApplied")}</p>}
      {preview && open && <p className="t3-faint hint review-note">{t("cs.previewWhole")}</p>}
      {preview && preview.changesTotal > rows.length && <p className="t3-faint hint review-note">{t("cs.previewShown", { shown: rows.length, total: preview.changesTotal })}</p>}
      {preview?.stale && open && (
        <p className="hint warn review-note" role="status">
          {t("cs.previewStale")}
          {preview.staleReason && <> {t("cs.staleWhy", { reason: staleReason(preview.staleReason) })}</>}
        </p>
      )}
      {preview && preview.errors.length > 0 && (
        <div className="review-note" role={open && !preview.canApply ? "alert" : undefined}>
          <span className={`hint ${open && !preview.canApply ? "err" : "warn"}`}>{open && !preview.canApply ? t("cs.previewCannotApply") : t("cs.previewErrors")}</span>
          <ul className="hint">
            {preview.errors.map((e, k) => (
              <li key={k}><span className="t3-data">{e.elementId ?? t("cs.wholeCall")}{e.field ? `${DOT}${e.field}` : ""}</span> {e.message}</li>
            ))}
          </ul>
        </div>
      )}
      {preview && preview.warnings.length > 0 && (
        <div className="review-note">
          <span className="hint warn">{t("cs.previewWarnings")}</span>
          <ul className="hint">
            {preview.warnings.map((w, k) => (
              <li key={k}>{w.message}{w.elementIds.length ? <span className="t3-data t3-faint"><Dot />{w.elementIds.join(", ")}</span> : null}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="review-note rv-guide-bar">
        <button type="button" className="t3-switch" role="switch" aria-checked={guide} aria-label={t("cs.guide")} disabled={!rows.length} onClick={() => (setGuide(!guide), rememberGuide(!guide), setFocus(null))} />
        <span className="t3-label">{t("cs.guide")}</span>
        {guide && <span className="t3-faint t3-data">{t("cs.guideStops", { count: stops.length })}</span>}
        {focused && (
          <>
            <span className="grow" />
            <span className="t3-muted hint">{t("cs.guideShowing", { stop: stopWords(focused, rows).title })}</span>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setFocus(null)}>{t("cs.guideShowAll")}</button>
          </>
        )}
      </div>
      {guide && <ReviewGuideList stops={stops} rows={rows} focus={focus} canExclude={open && !preview} busy={busy} onFocus={focusStop} onExclude={(s, ex) => void excludeStop(s, ex)} />}

      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label={t("cs.revitChanges")}>
          <thead>
            <tr>
              <th aria-label={t("cs.includeCol")} />
              <th className="n">{t("cs.element")}</th>
              <th>{t("cs.category")}</th>
              <th>{t("common.name")}</th>
              <th>{t("cs.parameter")}</th>
              <th>{t("cs.beforeAfter")}</th>
              <th>{t("summary.state")}</th>
            </tr>
          </thead>
          <tbody>
            {tableRows.map((i) => {
              const [cls, label] = rowState(i);
              return (
                <tr key={i.id} className={i.excluded ? "rv-out" : undefined}>
                  <td>
                    {open && i.status === "pending" && !preview && (
                      <input type="checkbox" className="review-check" aria-label={t("cs.includeOf", { field: i.parameter, id: i.elementId })} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} />
                    )}
                  </td>
                  <td className="n">
                    <button className="rv-id t3-data" title={t("cs.selectInRevit")} disabled={busy} onClick={() => void select([i.id])}>{i.elementId}</button>
                  </td>
                  <td>{i.category ?? ""}</td>
                  <td className="rv-name" title={i.elementName ?? undefined}>{i.elementName ?? ""}</td>
                  <td>{fieldLabel(i)}</td>
                  <td className="t3-data rv-val">
                    {i.change === "created" || i.change === "deleted" ? <span className="rv-after">{fieldLabel(i)}</span> : <><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span></>}
                  </td>
                  <td>
                    <span className={`t3-status ${cls}`}>{label}</span>
                    {i.warnings.map((w, k) => (
                      <span key={k} className="hint warn rv-msg">{w}</span>
                    ))}
                    {i.message && <span className={`hint rv-msg ${i.status === "failed" ? "err" : "warn"}`}>{i.message}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {changeSet.checks && <div className="review-note"><CheckResults checks={changeSet.checks} onSelect={(ids) => void selectChecked(ids)} /></div>}

      {open && <OverlapNote overlaps={overlaps} asking={asking} busy={busy} onApplyAnyway={() => void apply(true)} onCancel={() => setAsking(false)} />}
      {note && <p className="t3-muted hint review-err" role="status">{note}</p>}
      {error && <p className="hint err review-err" role="alert">{error}</p>}
      <div className="perm-actions review-actions">
        {open && preview?.stale && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>
        )}
        {open && (
          <button className={`t3-btn t3-btn--sm${preview?.stale ? "" : " t3-btn--primary"}`} disabled={busy || sum.pending === 0 || blocked || !!lock} title={blocked && !preview?.stale ? t("cs.previewCannotApply") : undefined} onClick={() => void apply()}>
            {t("cs.applyRevit", { changes: t("run.changes", { count: sum.pending }), elements: t("run.elements", { count: pendingElements }) })}
          </button>
        )}
        {open && preview && !preview.stale && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>}
        {open && <LockText lock={lock} />}
        {open && sum.pending > 0 && !core.isDevice && !preview && !lock && <ApplyToCopy target="revit" defaultHint={`<project>/_t3lab-copies/${changeSet.id}/${doc ? revitDocumentName(doc) : "model.rvt"}`} busy={busy} onApply={(f) => void toCopy(f)} />}
        <button className="t3-btn t3-btn--sm" disabled={busy || !rows.length} onClick={() => void select()}>{t("cs.selectInRevit")}</button>
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>{t("common.discard")}</button>}
      </div>
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}
