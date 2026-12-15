import { familyGeometry, parseFamilySpec, type FamilyParameter, type FamilySource, type FamilySpec } from "@t3lab/protocol";
import { useEffect, useMemo, useState } from "react";
import { editFamilySpec, familySourceKind, familyView, mmText, type FamilyEdit, type FamilyView } from "../core/familyDrawing";
import { useT } from "../i18n";

/** One view of the family as SVG: an outline per extrusion and the two overall sizes. Drawn by the app, not in the artifact frame. */
export function FamilyDrawing({ view }: { view: FamilyView }) {
  const t = useT();
  const { width: w, height: h, pad } = view;
  const name = t(view.kind === "plan" ? "artifact.familyPlan" : "artifact.familyFront");
  const off = pad * 0.5;
  const tick = pad * 0.12;
  const fs = pad * 0.3;
  return (
    <figure className="family-view">
      <figcaption className="t3-label">{name}</figcaption>
      <svg className="family-svg" data-view={view.kind} viewBox={view.viewBox} role="img" aria-label={t("artifact.familyViewLabel", { view: name, w: mmText(w), h: mmText(h) })}>
        {view.kind === "front" && <line className="family-svg__level" x1={-pad / 2} y1={h} x2={w + pad / 2} y2={h} />}
        {view.outlines.map((o) => (
          <rect key={o.solid} className={`family-svg__solid${o.void ? " family-svg__solid--void" : ""}`} data-solid={o.solid} x={o.x} y={o.y} width={o.width} height={o.height} />
        ))}
        <g className="family-svg__dim">
          <path d={`M0 ${h + off}H${w}M0 ${h + off - tick}V${h + off + tick}M${w} ${h + off - tick}V${h + off + tick}`} />
          <text x={w / 2} y={h + off + fs * 1.2} fontSize={fs} textAnchor="middle">{mmText(w)}</text>
          <path d={`M${-off} 0V${h}M${-off - tick} 0H${-off + tick}M${-off - tick} ${h}H${-off + tick}`} />
          <text x={-off - fs * 0.4} y={h / 2} fontSize={fs} textAnchor="middle" transform={`rotate(-90 ${-off - fs * 0.4} ${h / 2})`}>{mmText(h)}</text>
        </g>
      </svg>
    </figure>
  );
}

function SourceCell({ source }: { source: FamilySource | undefined }) {
  const t = useT();
  if (!source) return <span className="t3-muted">–</span>;
  const kind = familySourceKind(source);
  if (kind === "assumed") return <span className="t3-status t3-status--warn family-src family-src--assumed">{t("artifact.familySrcAssumed")}</span>;
  if (kind === "user") return <span className="family-src">{t("artifact.familySrcUser")}</span>;
  if ("file" in source) return <span className="family-src" title={source.file}>{t("artifact.familySrcFile", { file: source.file.split(/[\\/]/).pop() ?? source.file, page: source.page })}</span>;
  // An address a model wrote: shown as text, never as a link.
  return <span className="family-src" title={"url" in source ? source.url : undefined}>{"url" in source ? `“${source.quote}”` : ""}</span>;
}

/** A number of mm the user may change. It is applied when the field loses focus or on Enter. */
function MmInput({ value, placeholder, label, onCommit }: { value: number | undefined; placeholder?: string; label: string; onCommit: (mm: number | undefined) => void }) {
  const shown = value === undefined ? "" : mmText(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const s = text.trim().replace(",", ".");
    if (s === shown) return;
    if (s === "") return placeholder !== undefined ? onCommit(undefined) : setText(shown);
    const n = Number(s);
    if (Number.isFinite(n)) onCommit(n);
    else setText(shown);
  };
  return (
    <input
      className="t3-input family-mm"
      inputMode="decimal"
      aria-label={label}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape" && text !== shown) {
          e.preventDefault();
          setText(shown);
        }
      }}
    />
  );
}

const hasOwnValue = (p: FamilyParameter) => p.kind === "length" && p.value_mm !== undefined;

export interface FamilyFormProps {
  spec: FamilySpec;
  /** The type the drawings and the Value column show. */
  type: string;
  onType: (name: string) => void;
  /** An edit of a value. Without it the form only shows. */
  onEdit?: ((edit: FamilyEdit) => void) | undefined;
}

/** The form of a family spec: the two drawings, the parameters with their sources, and the types. */
export function FamilyForm({ spec, type, onType, onEdit }: FamilyFormProps) {
  const t = useT();
  const shown = spec.types.find((x) => x.name === type) ?? spec.types[0]!;
  const geo = useMemo(() => familyGeometry(spec, shown.name), [spec, shown.name]);
  const values = geo.ok ? geo.geometry.values : {};
  const plan = geo.ok ? familyView(geo.geometry.boxes, "plan") : undefined;
  const front = geo.ok ? familyView(geo.geometry.boxes, "front") : undefined;
  const typed = spec.parameters.filter((p) => hasOwnValue(p) && p.scope === "type");
  const anyAssumed = spec.parameters.some((p) => p.source && familySourceKind(p.source) === "assumed");

  const valueCell = (p: FamilyParameter) => {
    if (p.formula !== undefined) {
      return <><span className="t3-data">{values[p.name] !== undefined ? mmText(values[p.name]!) : "–"}</span> <code className="family-formula">= {p.formula}</code></>;
    }
    if (p.kind === "length") {
      const over = shown.values_mm[p.name];
      if (onEdit && over === undefined) return <MmInput value={p.value_mm} label={t("artifact.familyValueOf", { name: p.name })} onCommit={(mm) => mm !== undefined && onEdit({ parameter: p.name, mm })} />;
      return <span className="t3-data">{mmText(over ?? p.value_mm ?? 0)}</span>;
    }
    if (typeof p.value === "boolean") return t(p.value ? "common.yes" : "common.no");
    return <span className={typeof p.value === "number" ? "t3-data" : undefined}>{String(p.value ?? "–")}</span>;
  };

  return (
    <div className="family-form">
      <div className="family-form__head">
        <span className="t3-label">{spec.category}</span>
        {spec.product && (spec.product.maker || spec.product.model) && <span className="t3-muted">{[spec.product.maker, spec.product.model].filter(Boolean).join(" · ")}</span>}
        <span className="art-panel__spacer" />
        <label className="family-form__type">
          <span className="t3-label">{t("artifact.familyType")}</span>
          <select className="t3-select" value={shown.name} onChange={(e) => onType(e.target.value)}>
            {spec.types.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
          </select>
        </label>
      </div>

      {!geo.ok ? (
        <ul className="family-errors" role="alert">{geo.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
      ) : plan && front ? (
        <div className="family-views">
          <FamilyDrawing view={plan} />
          <FamilyDrawing view={front} />
        </div>
      ) : (
        <p className="t3-muted art-body__note">{t("artifact.familyNoSolids")}</p>
      )}

      <section className="family-section" aria-label={t("artifact.familyParameters")}>
        <h3 className="t3-label">{t("artifact.familyParameters")}</h3>
        <table className="t3-table family-table">
          <thead>
            <tr>
              <th>{t("artifact.familyColName")}</th>
              <th className="n">{t("artifact.familyColValue")}</th>
              <th>{t("artifact.familyColScope")}</th>
              <th>{t("artifact.familyColSource")}</th>
            </tr>
          </thead>
          <tbody>
            {spec.parameters.map((p) => {
              const assumed = !!p.source && familySourceKind(p.source) === "assumed";
              return (
                <tr key={p.name} className={assumed ? "family-row--assumed" : undefined}>
                  <td>{p.name}</td>
                  <td className="n">{valueCell(p)}{p.kind === "length" ? " mm" : p.kind === "angle" ? "°" : ""}</td>
                  <td>{t(p.scope === "type" ? "artifact.familyScopeType" : "artifact.familyScopeInstance")}</td>
                  <td><SourceCell source={p.source} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {anyAssumed && <p className="hint t3-muted">{t("artifact.familyAssumedNote")}</p>}
      </section>

      <section className="family-section" aria-label={t("artifact.familyTypes")}>
        <h3 className="t3-label">{t("artifact.familyTypes")}</h3>
        <table className="t3-table family-table">
          <thead>
            <tr>
              <th>{t("artifact.familyColName")}</th>
              {typed.map((p) => <th key={p.name} className="n">{p.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {spec.types.map((x) => (
              <tr key={x.name} aria-current={x.name === shown.name ? "true" : undefined}>
                <td>{x.name}</td>
                {typed.map((p) => (
                  <td key={p.name} className="n">
                    {onEdit ? (
                      <MmInput
                        value={x.values_mm[p.name]}
                        placeholder={mmText(p.value_mm ?? 0)}
                        label={t("artifact.familyTypeValueOf", { name: p.name, type: x.name })}
                        onCommit={(mm) => onEdit({ type: x.name, parameter: p.name, mm })}
                      />
                    ) : (
                      <span className={x.values_mm[p.name] === undefined ? "t3-data t3-muted" : "t3-data"}>{mmText(x.values_mm[p.name] ?? p.value_mm ?? 0)}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export interface FamilyArtifactProps {
  /** The text of the shown version: a family spec as JSON. */
  text: string;
  /** Saves the edited spec as a new version by the user. Without it the form only shows (an older version, a phone). */
  onEdit?: ((text: string) => void) | undefined;
}

/**
 * The preview of a `family` artifact (roadmap/y-bim-harness.md BH07): the spec as a form with a
 * plan and a front view. Edits stay in the panel until the user saves them as a new version; the
 * artifact itself never calls a tool.
 */
export function FamilyArtifact({ text, onEdit }: FamilyArtifactProps) {
  const t = useT();
  const saved = useMemo(() => parseFamilySpec(text), [text]);
  const [draft, setDraft] = useState<{ spec: FamilySpec; text: string }>();
  const [errors, setErrors] = useState<string[]>([]);
  const [type, setType] = useState<string>();
  // Another version or another artifact: what was typed belongs to the old text.
  useEffect(() => {
    setDraft(undefined);
    setErrors([]);
  }, [text]);

  if (!saved.ok) {
    return (
      <div className="family-form">
        <p className="hint err" role="alert">{t("artifact.familyInvalid")}</p>
        <ul className="family-errors">{saved.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
      </div>
    );
  }
  const spec = draft?.spec ?? saved.spec;
  const edit = (e: FamilyEdit) => {
    const r = editFamilySpec(spec, e);
    if (!r.ok) return setErrors(r.errors);
    setErrors([]);
    setDraft(r.text === text ? undefined : { spec: r.spec, text: r.text });
  };
  return (
    <>
      <FamilyForm spec={spec} type={type ?? spec.types[0]!.name} onType={setType} onEdit={onEdit ? edit : undefined} />
      {errors.length > 0 && <ul className="family-errors" role="alert">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {onEdit && draft && (
        <div className="family-save" role="status">
          <span className="t3-muted">{t("artifact.familyUnsaved")}</span>
          <span className="art-panel__spacer" />
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setDraft(undefined), setErrors([]))}>{t("common.discard")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onEdit(draft.text)}>{t("artifact.familySave")}</button>
        </div>
      )}
    </>
  );
}
