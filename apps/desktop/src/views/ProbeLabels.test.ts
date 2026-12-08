import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { attackCases } from "../core/artifactProbe";
import { loadLanguage, translate } from "../i18n";
import { attackLabelKey } from "./DiagnosticsSettings";

describe("sandbox check row labels (U01)", () => {
  beforeAll(() => loadLanguage("vi"));

  it("every attack page has a label in English and in Vietnamese", () => {
    const cases = attackCases();
    expect(cases.length).toBeGreaterThanOrEqual(28);
    for (const c of cases) {
      const key = attackLabelKey(c.id);
      const en = translate("en", key);
      const vi = translate("vi", key);
      expect(en, `${c.id} en`).not.toBe(key);
      expect(vi, `${c.id} vi`).not.toBe(key);
      expect(vi, `${c.id} vi differs`).not.toBe(en);
    }
  });

  it("the label does not replace the technical attack text, which stays the fixture's own", () => {
    for (const c of attackCases()) expect(c.attack, c.id).not.toBe("");
  });
});

describe("the artifact frame fills the panel when it reports no height (U01)", () => {
  const css = readFileSync(fileURLToPath(new URL("../app.css", import.meta.url)), "utf8");

  it("the frame body has one stretching row on the desktop too, not only on the phone", () => {
    expect(css).toMatch(/^\.art-body--frame \{[^}]*grid-template-rows: minmax\(0, 1fr\)/m);
  });

  it("a frame with a reported height is sized by it, not stretched", () => {
    expect(css).toMatch(/\.art-frame:not\(\.art-frame--fill\) \{[^}]*align-self: start[^}]*height: auto/);
  });
});
