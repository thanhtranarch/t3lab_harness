import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILTIN_SKILLS } from "../src/skills/builtin.js";

const repo = (path: string) => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

/** Keeps the docs in step with the built-in skills: a skill added or renamed must be named there. */
describe("built-in skill docs", () => {
  const slugs = BUILTIN_SKILLS.map((s) => s.slug);
  const setSlugs = slugs.filter((s) => s.startsWith("set-"));

  it("has the seven drawing-set skills", () => {
    expect(setSlugs).toHaveLength(7);
  });

  it("the feature notes name every built-in skill", () => {
    const readme = repo("docs/features.md");
    for (const slug of slugs) expect(readme, slug).toContain(`\`${slug}\``);
  });

  it("the drawing-set guide names every set skill and its default view name, scale and series", () => {
    const guide = repo("docs/user/drawing-set-skills.md");
    for (const { slug, text } of BUILTIN_SKILLS.filter((s) => s.slug.startsWith("set-"))) {
      expect(guide, slug).toContain(`\`${slug}\``);
      const series = /- name: series\n\s+description: .*\n\s+default: "([^"]+)"/.exec(text)?.[1];
      expect(series, slug).toBeTruthy();
      expect(guide, `${slug} series`).toContain(series!);
      const scale = /- name: scale\n\s+description: .*\n\s+default: "(\d+)"/.exec(text)?.[1];
      if (scale) expect(guide, `${slug} scale`).toContain(`1:${scale}`);
      for (const m of text.matchAll(/- name: (?:view_name_pattern|plan_name_pattern|view3d_name_pattern)\n\s+description: .*\n\s+default: "([^"]+)"/g)) {
        expect(guide, `${slug} view name`).toContain(m[1]!);
      }
    }
  });

  it("the user guide index links the drawing-set guide", () => {
    expect(repo("docs/user/README.md")).toContain("(drawing-set-skills.md)");
  });
});
