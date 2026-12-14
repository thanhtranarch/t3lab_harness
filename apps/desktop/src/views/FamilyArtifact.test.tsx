import { FAMILY_SPEC_SCHEMA, familyGeometry, parseFamilySpec, type ArtifactVersionInfo, type FamilySpec } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { artifactFile } from "../core/artifactSave";
import { frameTheme } from "../core/artifactTheme";
import { editFamilySpec, familyView } from "../core/familyDrawing";
import { ARTIFACT_ICON, ARTIFACT_TYPE_KEY } from "./ArtifactCard";
import { ArtifactPanel, artifactView, hasPreviewSwitch } from "./ArtifactPanel";
import { FamilyArtifact, FamilyForm } from "./FamilyArtifact";

vi.mock("../i18n", async (orig) => {
  const m = await orig<typeof import("../i18n")>();
  return { ...m, useT: () => m.t, useLang: () => "en" as const };
});
vi.mock("./Segmented", () => ({ Segmented: ({ children }: { children: ReactNode }) => <div className="t3-seg">{children}</div> }));

/** A door leaf 900 × 2100 × 40 with a vision panel cut through it, in two widths. */
const DOOR = {
  schema: FAMILY_SPEC_SCHEMA,
  name: "Door leaf",
  category: "GenericModels",
  template: null,
  parameters: [
    { name: "Width", kind: "length", scope: "type", value_mm: 900, min_mm: 600, max_mm: 1200, source: { file: "C:/docs/door.pdf", page: 3 } },
    { name: "Height", kind: "length", scope: "type", value_mm: 2100, source: { url: "https://example.com/door", quote: "leaf height 2100" } },
    { name: "Thickness", kind: "length", scope: "type", value_mm: 40, source: { assumed: true } },
    { name: "Vision Width", kind: "length", scope: "type", value_mm: 200, source: { assumed: true } },
    { name: "Vision Sill", kind: "length", scope: "instance", formula: "Height - 700" },
  ],
  planes: [
    { name: "Left", axis: "x", at: "-Width / 2" },
    { name: "Right", axis: "x", at: "Width / 2" },
    { name: "Front", axis: "y", at: 0 },
    { name: "Back", axis: "y", at: "Thickness" },
    { name: "Vision Left", axis: "x", at: "-Vision Width / 2" },
    { name: "Vision Right", axis: "x", at: "Vision Width / 2" },
  ],
  solids: [
    { kind: "extrusion", profile: ["Left", "Right", "Front", "Back"], from: 0, to: "Height", void: false },
    { kind: "extrusion", profile: ["Vision Left", "Vision Right", "Front", "Back"], from: "Vision Sill", to: "Vision Sill + 400", void: true },
  ],
  types: [{ name: "900", values_mm: {} }, { name: "1000", values_mm: { Width: 1000 } }],
};
const TEXT = JSON.stringify(DOOR);
const spec = (): FamilySpec => {
  const r = parseFamilySpec(TEXT);
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r.spec;
};
const boxes = (type?: string) => {
  const g = familyGeometry(spec(), type);
  if (!g.ok) throw new Error(g.errors.join("\n"));
  return g.geometry.boxes;
};
/** The `<rect>` tags of one view of some markup. */
const rects = (html: string, view: "plan" | "front") => {
  const svg = new RegExp(`<svg[^>]*data-view="${view}"[\\s\\S]*?</svg>`).exec(html)?.[0] ?? "";
  return svg.match(/<rect[^>]*>/g) ?? [];
};

describe("the outlines of a view", () => {
  it("draws the plan from above with the front at the bottom", () => {
    const v = familyView(boxes(), "plan")!;
    expect(v).toMatchObject({ width: 900, height: 40 });
    expect(v.outlines).toEqual([
      { solid: 0, x: 0, y: 0, width: 900, height: 40, void: false },
      { solid: 1, x: 350, y: 0, width: 200, height: 40, void: true },
    ]);
  });

  it("draws the front with the reference level at the bottom", () => {
    const v = familyView(boxes(), "front")!;
    expect(v).toMatchObject({ width: 900, height: 2100 });
    expect(v.outlines).toEqual([
      { solid: 0, x: 0, y: 0, width: 900, height: 2100, void: false },
      { solid: 1, x: 350, y: 300, width: 200, height: 400, void: true },
    ]);
    const [x, y, w, h] = v.viewBox.split(" ").map(Number);
    expect(x! < 0 && y! < 0 && x! + w! > 900 && y! + h! > 2100).toBe(true);
  });

  it("follows the type and has nothing to draw without a box", () => {
    expect(familyView(boxes("1000"), "front")!.outlines[1]).toMatchObject({ x: 400, width: 200 });
    expect(familyView([], "plan")).toBeUndefined();
  });
});

describe("the family form", () => {
  const html = renderToStaticMarkup(<FamilyArtifact text={TEXT} />);

  it("draws a plan and a front view as SVG with one outline per solid", () => {
    expect(html).toContain('aria-label="Plan, 900 × 40 mm"');
    expect(html).toContain('aria-label="Front, 900 × 2100 mm"');
    expect(rects(html, "plan")).toEqual([
      '<rect class="family-svg__solid" data-solid="0" x="0" y="0" width="900" height="40">',
      '<rect class="family-svg__solid family-svg__solid--void" data-solid="1" x="350" y="0" width="200" height="40">',
    ]);
    expect(rects(html, "front")).toEqual([
      '<rect class="family-svg__solid" data-solid="0" x="0" y="0" width="900" height="2100">',
      '<rect class="family-svg__solid family-svg__solid--void" data-solid="1" x="350" y="300" width="200" height="400">',
    ]);
    // The overall sizes are written on the drawing.
    expect(html).toMatch(/<text[^>]*>900<\/text>/);
    expect(html).toMatch(/<text[^>]*>2100<\/text>/);
    // Drawn by the app: no frame, no script.
    expect(html).not.toMatch(/<iframe|<script/);
  });

  it("lists every parameter with its value, formula and source, assumed ones marked", () => {
    for (const p of DOOR.parameters) expect(html).toContain(`<td>${p.name}</td>`);
    expect(html).toContain("= Height - 700");
    expect(html).toContain(">1400</span>");
    expect(html).toContain("door.pdf, page 3");
    expect(html).toContain("“leaf height 2100”");
    expect(html).not.toContain("<a ");
    expect(html.match(/family-row--assumed/g)).toHaveLength(2);
    expect(html).toContain("t3-status--warn");
    expect(html).toContain("Assumed values were not found in a source");
  });

  it("lists the types and only shows values when it cannot save", () => {
    expect(html).toContain("<td>900</td>");
    expect(html).toContain("<td>1000</td>");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Save as new version");
  });

  it("has a field for every value the user may change", () => {
    const edit = renderToStaticMarkup(<FamilyArtifact text={TEXT} onEdit={() => {}} />);
    // 4 lengths with a value in the parameters table, and 4 per type in the types table; the formula has none.
    expect(edit.match(/<input/g)).toHaveLength(4 + 2 * 4);
    expect(edit).toContain('aria-label="Width, mm"');
    expect(edit).toContain('aria-label="Width of type 1000, mm"');
    expect(edit).not.toContain('aria-label="Vision Sill, mm"');
  });

  it("draws the type that is picked", () => {
    const wide = renderToStaticMarkup(<FamilyForm spec={spec()} type="1000" onType={() => {}} />);
    expect(rects(wide, "front")[0]).toContain('width="1000" height="2100"');
    expect(wide).toContain('aria-label="Plan, 1000 × 40 mm"');
  });

  it("says why a text is not a family spec and draws nothing", () => {
    const bad = renderToStaticMarkup(<FamilyArtifact text={JSON.stringify({ ...DOOR, types: [] })} />);
    expect(bad).toContain('role="alert"');
    expect(bad).toContain("not a valid family spec");
    expect(bad).not.toContain("<svg");
    expect(renderToStaticMarkup(<FamilyArtifact text="<svg onload=alert(1)>" />)).toContain("The text is not JSON");
  });
});

describe("an edit of the form", () => {
  it("changes a value and names the user as its source", () => {
    const r = editFamilySpec(spec(), { parameter: "Thickness", mm: 45 });
    if (!r.ok) throw new Error(r.errors.join("\n"));
    expect(r.spec.parameters[2]).toMatchObject({ name: "Thickness", value_mm: 45, source: { user: true } });
    expect(r.spec.parameters[0]!.source).toEqual({ file: "C:/docs/door.pdf", page: 3 });
    expect(parseFamilySpec(r.text)).toMatchObject({ ok: true });
  });

  it("sets and clears a type's own value", () => {
    const set = editFamilySpec(spec(), { type: "900", parameter: "Width", mm: 800 });
    if (!set.ok) throw new Error(set.errors.join("\n"));
    expect(set.spec.types[0]!.values_mm).toEqual({ Width: 800 });
    const cleared = editFamilySpec(set.spec, { type: "900", parameter: "Width", mm: undefined });
    expect(cleared).toMatchObject({ ok: true, spec: { types: [{ name: "900", values_mm: {} }, { name: "1000" }] } });
  });

  it("refuses a value the spec does not allow", () => {
    expect(editFamilySpec(spec(), { type: "1000", parameter: "Width", mm: 5000 })).toMatchObject({ ok: false });
    expect(editFamilySpec(spec(), { parameter: "Thickness", mm: 0 })).toMatchObject({ ok: false });
    expect(editFamilySpec(spec(), { parameter: "Thickness", mm: Number.NaN })).toMatchObject({ ok: false });
  });
});

describe("the family type in the artifact panel", () => {
  const ver = (n: number): ArtifactVersionInfo => ({ version: n, bytes: 10, sha256: "a".repeat(64), createdAt: "2026-05-01T09:30:00.000Z", author: { kind: "agent", id: "agent-1" } });
  const panel = (version: number, extra: Partial<Parameters<typeof ArtifactPanel>[0]> = {}) =>
    renderToStaticMarkup(
      <ArtifactPanel
        artifact={{ id: "art_01ARZ3NDEKTSV4RRFFQ69G5FAV", title: "Door leaf", type: "family", latestVersion: 2 }}
        versions={[ver(1), ver(2)]} version={version} text={TEXT} origin="http://127.0.0.1:41234" theme={frameTheme("dark")}
        onVersion={() => {}} onClose={() => {}} {...extra}
      />,
    );

  it("is drawn by the app, with the spec as its source", () => {
    expect(artifactView("family", "preview")).toBe("family");
    expect(artifactView("family", "source")).toBe("code");
    expect(hasPreviewSwitch("family")).toBe(true);
    expect(ARTIFACT_ICON.family).toBeTruthy();
    expect(ARTIFACT_TYPE_KEY.family).toBe("artifact.typeFamily");
    expect(artifactFile({ title: "Door leaf", type: "family" }, TEXT)).toMatchObject({ name: "Door-leaf.json", mime: "application/json;charset=utf-8" });
  });

  it("shows the form, editable on the latest version only", () => {
    const latest = panel(2, { onEdit: () => {} });
    expect(latest).toContain("family-form");
    expect(latest).toContain("<svg");
    expect(latest).not.toContain("<iframe");
    expect(latest).toContain("<input");
    expect(panel(1, { onEdit: () => {} })).not.toContain("<input");
    expect(panel(2)).not.toContain("<input");
  });
});
