import { CHECK_KIND_LABEL, type CheckDef, type CheckKind } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";

/** One line about what a check looks at. */
export function checkSummary(c: CheckDef): string {
  switch (c.kind) {
    case "revit_warnings":
      return c.maxNew ? `at most ${c.maxNew} new` : "no new warnings";
    case "revit_naming":
      return `${c.target === "sheets" ? `sheet ${c.field}` : c.target === "views" ? "view name" : `${c.category ?? "?"} ${c.field}`} matches ${c.pattern} · ${c.scope === "document" ? "whole model" : "changed elements"}`;
    case "revit_parameters":
      return `${c.parameters.join(", ")} on ${c.categories.join(", ")} · ${c.scope === "document" ? "whole model" : "changed elements"}`;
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
  const name = d.name.trim() || CHECK_KIND_LABEL[d.kind];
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
    default:
      return { ...base, kind: d.kind, glob: d.glob.trim() || (d.kind === "json_parse" ? "**/*.json" : d.kind === "yaml_parse" ? "**/*.{yml,yaml}" : "**/*.md") };
  }
}

export interface ProjectChecksViewProps {
  checks: CheckDef[];
  defaults: boolean;
  error?: string;
  onChange: (checks: CheckDef[]) => void;
}

/** Checks after Apply, in the project settings: a list with on / off and Remove, and a form to add one. Changes save at once. */
export function ProjectChecksView({ checks, defaults, error, onChange }: ProjectChecksViewProps) {
  const [d, setD] = useState<Draft>(empty);
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const next = checkOf(d, `${d.kind.replace(/_/g, "-")}-${Date.now().toString(36)}`);
  const revit = d.kind.startsWith("revit_");
  return (
    <div className="proj-checks" aria-label="Checks after Apply">
      <span className="t3-label">Checks after Apply</span>
      <p className="t3-faint hint">They run after each change set is applied, also to a copy. Failures show in the review panel and the run summary.{defaults ? " These are the defaults until you change them." : ""}</p>
      <ul className="proj-check-list">
        {checks.map((c, i) => (
          <li key={c.id}>
            <input type="checkbox" checked={c.enabled} aria-label={`Run ${c.name}`} onChange={(e) => onChange(checks.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} />
            <span className="proj-check-text">
              <span>{c.name}</span>
              <span className="t3-faint t3-data">{CHECK_KIND_LABEL[c.kind]} · {checkSummary(c)}</span>
            </span>
            <button className="t3-icon-btn" title={`Remove ${c.name}`} onClick={() => onChange(checks.filter((_, j) => j !== i))}>
              <i className="codicon codicon-trash" aria-hidden="true" />
            </button>
          </li>
        ))}
        {!checks.length && <li className="t3-faint">No checks.</li>}
      </ul>
      <div className="proj-check-form">
        <select className="t3-select" aria-label="Kind of check" value={d.kind} onChange={(e) => set({ kind: e.target.value as CheckKind })}>
          {(Object.keys(CHECK_KIND_LABEL) as CheckKind[]).map((k) => <option key={k} value={k}>{CHECK_KIND_LABEL[k]}</option>)}
        </select>
        <input className="t3-input" aria-label="Check name" placeholder={CHECK_KIND_LABEL[d.kind]} value={d.name} onChange={(e) => set({ name: e.target.value })} />
        {d.kind === "revit_naming" && (
          <>
            <select className="t3-select" aria-label="Names of" value={d.target} onChange={(e) => set({ target: e.target.value as Draft["target"], field: e.target.value === "sheets" ? "number" : "name" })}>
              <option value="sheets">Sheets</option>
              <option value="views">Views</option>
              <option value="category">A category</option>
            </select>
            {d.target === "category" && <input className="t3-input" aria-label="Category" placeholder="Rooms or OST_Rooms" value={d.category} onChange={(e) => set({ category: e.target.value })} />}
            {d.target !== "views" && <input className="t3-input t3-data" aria-label="Field" placeholder="number, name or a parameter" value={d.field} onChange={(e) => set({ field: e.target.value })} />}
            <input className="t3-input t3-data" aria-label="Regular expression" value={d.pattern} onChange={(e) => set({ pattern: e.target.value })} />
          </>
        )}
        {d.kind === "revit_parameters" && (
          <>
            <input className="t3-input" aria-label="Categories" placeholder="Walls, Doors" value={d.categories} onChange={(e) => set({ categories: e.target.value })} />
            <input className="t3-input" aria-label="Parameters" placeholder="Mark, Fire Rating" value={d.parameters} onChange={(e) => set({ parameters: e.target.value })} />
          </>
        )}
        {d.kind === "revit_warnings" && <input className="t3-input t3-data" aria-label="New warnings allowed" type="number" min={0} value={d.maxNew} onChange={(e) => set({ maxNew: e.target.value })} />}
        {!revit && <input className="t3-input t3-data" aria-label="Files" placeholder={d.kind === "markdown_links" ? "**/*.md" : d.kind === "json_parse" ? "**/*.json" : "**/*.{yml,yaml}"} value={d.glob} onChange={(e) => set({ glob: e.target.value })} />}
        {(d.kind === "revit_naming" || d.kind === "revit_parameters") && (
          <select className="t3-select" aria-label="Elements" value={d.scope} onChange={(e) => set({ scope: e.target.value as Draft["scope"] })}>
            <option value="changed">Changed elements</option>
            <option value="document">Whole model</option>
          </select>
        )}
        <button className="t3-btn t3-btn--sm" disabled={!next} onClick={() => next && (onChange([...checks, next]), setD(empty))}>Add check</button>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}

export function ProjectChecks({ projectId }: { projectId: string }) {
  const core = useCore();
  const [data, setData] = useState<{ checks: CheckDef[]; defaults: boolean }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("checks.get", { projectId }).then(setData, (e: Error) => setError(e.message));
  }, [core, projectId]);
  if (!data) return error ? <p className="hint err">{error}</p> : null;
  return (
    <ProjectChecksView
      {...data} {...(error ? { error } : {})}
      onChange={(checks) => {
        setError(undefined);
        core.call("checks.set", { projectId, checks }).then(setData, (e: Error) => setError(e.message));
      }}
    />
  );
}
