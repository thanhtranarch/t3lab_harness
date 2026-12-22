import { CHECK_KIND_LABEL, type CheckDef, type CheckKind, type DisciplineProfile } from "@t3lab/protocol";
import { useState } from "react";
import { checkKindLabel } from "../i18n/labels";
import { useT, t } from "../i18n";
import { DOT, Dot } from "./Dots";
import { Info } from "./Sections";

/** One line about what a check looks at. */
export function checkSummary(c: CheckDef): string {
  switch (c.kind) {
    case "revit_warnings":
      return c.maxNew ? t("checks.atMostNew", { n: c.maxNew }) : t("checks.noNew");
    case "revit_naming":
      return `${t("checks.matches", { what: c.target === "sheets" ? t("checks.sheetField", { field: c.field }) : c.target === "views" ? t("checks.viewName") : `${c.category ?? "?"} ${c.field}`, pattern: c.pattern })}${DOT}${c.scope === "document" ? t("checks.wholeModel") : t("checks.changedElements")}`;
    case "revit_parameters":
      return `${t("checks.paramsOn", { params: c.parameters.join(", "), cats: c.categories.join(", ") })}${DOT}${c.scope === "document" ? t("checks.wholeModel") : t("checks.changedElements")}`;
    case "rule_pack":
      return `${t("checks.rulePack", { pack: c.pack })}${c.rules?.length ? ` (${c.rules.join(", ")})` : ""}${DOT}${c.scope === "document" ? t("checks.wholeModel") : t("checks.changedElements")}`;
    default:
      return c.glob;
  }
}

interface Draft {
  kind: CheckKind;
  name: string;
  target: "sheets" | "views" | "category";
  category: string;
  field: string;
  pattern: string;
  categories: string;
  parameters: string;
  glob: string;
  maxNew: string;
  scope: "changed" | "document";
}

const empty: Draft = { kind: "revit_naming", name: "", target: "sheets", category: "", field: "number", pattern: "^[A-Z]\\d{3}$", categories: "Walls", parameters: "Mark", glob: "", maxNew: "0", scope: "changed" };

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** The check a draft makes, or undefined when it is not complete. */
export function checkOf(d: Draft, id: string): CheckDef | undefined {
  const name = d.name.trim() || checkKindLabel(d.kind);
  const base = { id, name, enabled: true };
  switch (d.kind) {
    case "revit_warnings":
      return { ...base, kind: d.kind, maxNew: Math.max(0, Number(d.maxNew) || 0) };
    case "revit_naming":
      if (!d.pattern.trim() || (d.target === "category" && !d.category.trim())) return undefined;
      return { ...base, kind: d.kind, target: d.target, ...(d.target === "category" ? { category: d.category.trim() } : {}), field: d.target === "views" ? "name" : d.field.trim() || "name", pattern: d.pattern.trim(), scope: d.scope };
    case "revit_parameters":
      if (!list(d.categories).length || !list(d.parameters).length) return undefined;
      return { ...base, kind: d.kind, categories: list(d.categories), parameters: list(d.parameters), scope: d.scope };
    case "rule_pack":
      // Rule pack checks come from the pack page (BK04), not from this form.
      return undefined;
    default:
      return { ...base, kind: d.kind, glob: d.glob.trim() || (d.kind === "json_parse" ? "**/*.json" : d.kind === "yaml_parse" ? "**/*.{yml,yaml}" : "**/*.md") };
  }
}

/** At most this many checks in a project (ChecksSchema, checks.json). */
const MAX_CHECKS = 100;
/** A check id is at most this long (CheckDefSchema). */
const MAX_ID = 60;

/** A discipline's checks with their ids prefixed by the discipline id ("mep-sheet-numbers"), once. */
export function disciplineChecks(p: DisciplineProfile): CheckDef[] {
  const prefix = `${p.id}-`;
  return p.checks.map((c) => ({ ...c, id: (c.id.startsWith(prefix) ? c.id : `${prefix}${c.id}`).slice(0, MAX_ID) }));
}

/**
 * The project's checks with a discipline's checks added at the end. A check whose id is already in
 * the list is not added again, so adding the same discipline twice gives its checks once. Stops at
 * the project's limit; `skipped` counts what did not fit.
 */
export function addDisciplineChecks(checks: CheckDef[], p: DisciplineProfile): { checks: CheckDef[]; added: number; skipped: number } {
  const ids = new Set(checks.map((c) => c.id));
  const fresh = disciplineChecks(p).filter((c) => !ids.has(c.id));
  const room = Math.max(0, MAX_CHECKS - checks.length);
  const add = fresh.slice(0, room);
  return { checks: add.length ? [...checks, ...add] : checks, added: add.length, skipped: fresh.length - add.length };
}

/** "Add checks of a discipline": a list from disciplines.list and one button; a note says what it did. */
export function DisciplineChecksPicker({ checks, disciplines, onChange }: { checks: CheckDef[]; disciplines: DisciplineProfile[]; onChange: (checks: CheckDef[]) => void }) {
  const t = useT();
  const withChecks = disciplines.filter((p) => p.checks.length > 0);
  const [id, setId] = useState(withChecks[0]?.id ?? "");
  const [note, setNote] = useState<string>();
  if (!withChecks.length) return null;
  const picked = withChecks.find((p) => p.id === id) ?? withChecks[0]!;
  const add = () => {
    const r = addDisciplineChecks(checks, picked);
    const parts = [r.added ? t("checks.discAdded", { count: r.added, code: picked.code }) : t("checks.discAlready", { code: picked.code })];
    if (r.skipped) parts.push(t("checks.discFull", { count: r.skipped }));
    setNote(parts.join(" "));
    if (r.added) onChange(r.checks);
  };
  return (
    <div className="proj-check-disc">
      <span className="t3-label">{t("checks.discTitle")}</span>
      <div className="proj-check-disc-row">
        <select className="t3-select" aria-label={t("checks.discPick")} value={picked.id} onChange={(e) => { setId(e.target.value); setNote(undefined); }}>
          {withChecks.map((p) => <option key={p.id} value={p.id}>{t("checks.discOption", { code: p.code, name: p.name, count: p.checks.length })}</option>)}
        </select>
        <button className="t3-btn t3-btn--sm" onClick={add}>{t("checks.discAdd")}</button>
      </div>
      {note && <p className="t3-faint hint" role="status">{note}</p>}
    </div>
  );
}

export interface ProjectChecksViewProps {
  checks: CheckDef[];
  defaults: boolean;
  error?: string;
  /** The discipline profiles (disciplines.list); none: no "Add checks of a discipline". */
  disciplines?: DisciplineProfile[];
  onChange: (checks: CheckDef[]) => void;
}

/** Checks after Apply, in the project dialog: a list with on / off and Remove, and a form to add one. Changes are kept with the rest of the dialog until Save. */
export function ProjectChecksView({ checks, defaults, error, disciplines, onChange }: ProjectChecksViewProps) {
  const t = useT();
  const [d, setD] = useState<Draft>(empty);
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const next = checkOf(d, `${d.kind.replace(/_/g, "-")}-${Date.now().toString(36)}`);
  const revit = d.kind.startsWith("revit_");
  return (
    <div className="proj-checks" aria-label={t("issues.checksAfter")}>
      <span className="t3-label">{t("issues.checksAfter")}<Info text={`${t("checks.hint")}${defaults ? ` ${t("checks.defaults")}` : ""}`} /></span>
      <ul className="proj-check-list">
        {checks.map((c, i) => (
          <li key={c.id}>
            <input type="checkbox" checked={c.enabled} aria-label={t("checks.runName", { name: c.name })} onChange={(e) => onChange(checks.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} />
            <span className="proj-check-text">
              <span>{c.name}</span>
              <span className="t3-faint t3-data">{checkKindLabel(c.kind)}<Dot />{checkSummary(c)}</span>
            </span>
            <button className="t3-icon-btn" title={t("composer.removeName", { name: c.name })} onClick={() => onChange(checks.filter((_, j) => j !== i))}>
              <i className="codicon codicon-trash" aria-hidden="true" />
            </button>
          </li>
        ))}
        {!checks.length && <li className="t3-faint">{t("checks.noChecks")}</li>}
      </ul>
      {disciplines && disciplines.length > 0 && <DisciplineChecksPicker checks={checks} disciplines={disciplines} onChange={onChange} />}
      <div className="proj-check-form">
        <select className="t3-select" aria-label={t("checks.kind")} value={d.kind} onChange={(e) => set({ kind: e.target.value as CheckKind })}>
          {(Object.keys(CHECK_KIND_LABEL) as CheckKind[]).filter((k) => k !== "rule_pack").map((k) => <option key={k} value={k}>{checkKindLabel(k)}</option>)}
        </select>
        <input className="t3-input" aria-label={t("checks.name")} placeholder={checkKindLabel(d.kind)} value={d.name} onChange={(e) => set({ name: e.target.value })} />
        {d.kind === "revit_naming" && (
          <>
            <select className="t3-select" aria-label={t("checks.namesOf")} value={d.target} onChange={(e) => set({ target: e.target.value as Draft["target"], field: e.target.value === "sheets" ? "number" : "name" })}>
              <option value="sheets">{t("checks.sheets")}</option>
              <option value="views">{t("checks.views")}</option>
              <option value="category">{t("checks.aCategory")}</option>
            </select>
            {d.target === "category" && <input className="t3-input" aria-label={t("cs.category")} placeholder={t("checks.categoryPh")} value={d.category} onChange={(e) => set({ category: e.target.value })} />}
            {d.target !== "views" && <input className="t3-input t3-data" aria-label={t("cs.field")} placeholder={t("checks.fieldPh")} value={d.field} onChange={(e) => set({ field: e.target.value })} />}
            <input className="t3-input t3-data" aria-label={t("checks.regex")} value={d.pattern} onChange={(e) => set({ pattern: e.target.value })} />
          </>
        )}
        {d.kind === "revit_parameters" && (
          <>
            <input className="t3-input" aria-label={t("checks.categories")} placeholder="Walls, Doors" value={d.categories} onChange={(e) => set({ categories: e.target.value })} />
            <input className="t3-input" aria-label={t("checks.parameters")} placeholder="Mark, Fire Rating" value={d.parameters} onChange={(e) => set({ parameters: e.target.value })} />
          </>
        )}
        {d.kind === "revit_warnings" && <input className="t3-input t3-data" aria-label={t("checks.newAllowed")} type="number" min={0} value={d.maxNew} onChange={(e) => set({ maxNew: e.target.value })} />}
        {!revit && <input className="t3-input t3-data" aria-label={t("checks.files")} placeholder={d.kind === "markdown_links" ? "**/*.md" : d.kind === "json_parse" ? "**/*.json" : "**/*.{yml,yaml}"} value={d.glob} onChange={(e) => set({ glob: e.target.value })} />}
        {(d.kind === "revit_naming" || d.kind === "revit_parameters") && (
          <select className="t3-select" aria-label={t("checks.elements")} value={d.scope} onChange={(e) => set({ scope: e.target.value as Draft["scope"] })}>
            <option value="changed">{t("checks.changedEls")}</option>
            <option value="document">{t("checks.wholeModelOpt")}</option>
          </select>
        )}
        <button className="t3-btn t3-btn--sm" disabled={!next} onClick={() => next && (onChange([...checks, next]), setD(empty))}>{t("checks.addCheck")}</button>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
