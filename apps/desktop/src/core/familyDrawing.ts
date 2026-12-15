import { checkFamilySpec, familySpecText, type FamilyBox, type FamilySource, type FamilySpec } from "@t3lab/protocol";

/**
 * The drawings and the edits of a `family` artifact (roadmap/y-bim-harness.md BH07). Pure: the
 * boxes of a family spec (familyGeometry) become the outlines of a plan and a front view, and an
 * edit of the form becomes a new spec. FamilyArtifact.tsx draws them.
 */

export type FamilyViewKind = "plan" | "front";

/** One extrusion in a view, in the view's own units (mm, y down). */
export interface FamilyOutline {
  /** Its place in the spec's `solids`. */
  solid: number;
  x: number;
  y: number;
  width: number;
  height: number;
  void: boolean;
}

export interface FamilyView {
  kind: FamilyViewKind;
  /** The size of everything drawn, mm: plan = width × depth, front = width × height. */
  width: number;
  height: number;
  /** The space around the outlines, for the two dimension lines. */
  pad: number;
  /** `min-x min-y width height` of the svg. */
  viewBox: string;
  /** Far ones first, so a near outline is drawn over them; voids last. */
  outlines: FamilyOutline[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** A length as the drawings and the form show it: mm, at most one decimal. */
export const mmText = (n: number): string => String(Math.round(n * 10) / 10);

/**
 * The outlines of one view. Plan: seen from above, the front (smallest y) at the bottom. Front:
 * seen from the front, the reference level at the bottom. `undefined` when there is no box.
 */
export function familyView(boxes: readonly FamilyBox[], kind: FamilyViewKind): FamilyView | undefined {
  if (boxes.length === 0) return undefined;
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const lo = Math.min(...boxes.map((b) => (kind === "plan" ? b.y0 : b.z0)));
  const hi = Math.max(...boxes.map((b) => (kind === "plan" ? b.y1 : b.z1)));
  const width = r3(x1 - x0);
  const height = r3(hi - lo);
  const pad = r3(Math.max(width, height) * 0.16);
  // Plan: lowest first, the top last. Front: the back first, the front last. Voids come after the solids they cut.
  const order = [...boxes].sort((a, b) => Number(a.void) - Number(b.void) || (kind === "plan" ? a.z1 - b.z1 : b.y0 - a.y0) || a.solid - b.solid);
  const outlines = order.map((b): FamilyOutline => {
    const top = kind === "plan" ? b.y1 : b.z1;
    const bottom = kind === "plan" ? b.y0 : b.z0;
    return { solid: b.solid, x: r3(b.x0 - x0), y: r3(hi - top), width: r3(b.x1 - b.x0), height: r3(top - bottom), void: b.void };
  });
  return { kind, width, height, pad, viewBox: `${-pad} ${-pad / 2} ${r3(width + pad * 1.5)} ${r3(height + pad * 1.5)}`, outlines };
}

/** How a source reads in the form's Source column. */
export type FamilySourceKind = "file" | "url" | "assumed" | "user";

export function familySourceKind(s: FamilySource): FamilySourceKind {
  return "file" in s ? "file" : "url" in s ? "url" : "assumed" in s ? "assumed" : "user";
}

export type FamilyEdit =
  /** A length parameter's own value. */
  | { parameter: string; mm: number }
  /** A type's value of a length parameter; `undefined` takes the type's own value away. */
  | { type: string; parameter: string; mm: number | undefined };

export type FamilyEditResult = { ok: true; spec: FamilySpec; text: string } | { ok: false; errors: string[] };

/**
 * A spec with one edit of the form, checked again. A parameter the user changes gets the source
 * `user`: the datasheet no longer stands behind the number.
 */
export function editFamilySpec(spec: FamilySpec, edit: FamilyEdit): FamilyEditResult {
  if (edit.mm !== undefined && !Number.isFinite(edit.mm)) return { ok: false, errors: ["Type a number of mm."] };
  const next: FamilySpec =
    "type" in edit
      ? {
          ...spec,
          types: spec.types.map((t) => {
            if (t.name !== edit.type) return t;
            const { [edit.parameter]: _old, ...rest } = t.values_mm;
            return { ...t, values_mm: edit.mm === undefined ? rest : { ...rest, [edit.parameter]: edit.mm } };
          }),
        }
      : { ...spec, parameters: spec.parameters.map((p) => (p.name === edit.parameter && edit.mm !== undefined ? { ...p, value_mm: edit.mm, source: { user: true as const } } : p)) };
  const r = checkFamilySpec(next);
  return r.ok ? { ok: true, spec: r.spec, text: familySpecText(r.spec) } : r;
}
