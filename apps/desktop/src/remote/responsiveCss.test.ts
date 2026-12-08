import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The phone and tablet rules of the paired web app: remote/responsive.css, and the .remote rules of app.css. */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("./responsive.css");
const appRemote = read("../app.css").split("\n").filter((l) => /\.remote\b|\.remote-/.test(l)).join("\n");
const html = read("../../index.html");
const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";

describe("paired web app: phones and tablets", () => {
  it("is loaded after app.css, and the page covers the notch area", () => {
    const main = read("../main.tsx");
    expect(main.indexOf('import "./remote/responsive.css"')).toBeGreaterThan(main.indexOf('import "./app.css"'));
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/);
    expect(html).toMatch(/name="viewport"[^>]*interactive-widget=resizes-content/);
  });

  it("the app is as tall as what is visible: dvh, then the visual viewport (keyboard)", () => {
    expect(rule(".remote")).toMatch(/height: 100vh; height: 100dvh; height: var\(--remote-vvh, 100dvh\)/);
    expect(rule(".remote-pair")).toContain("min-height: 100dvh");
    expect(rule(".remote-sheet-wrap")).toContain("var(--remote-vvh, 100dvh)");
    // 100vh only as the fallback right before 100dvh.
    for (const text of [css, appRemote]) for (const l of text.split("\n").filter((x) => /\b100vh\b/.test(x))) expect(l).toMatch(/100vh; (min-)?height: 100dvh/);
    expect(css).toContain('html[data-keyboard="open"] .remote-tabs { display: none; }');
  });

  it("keeps clear of the notch and the home bar on every side", () => {
    for (const side of ["top", "right", "bottom", "left"]) expect(css).toContain(`env(safe-area-inset-${side}, 0px)`);
    expect(rule(".remote-bar")).toMatch(/var\(--sa-t\).*var\(--sa-r\).*var\(--sa-l\)/);
    expect(rule(".remote-tabs")).toMatch(/var\(--sa-b\).*var\(--sa-l\).*var\(--sa-r\)/);
    expect(rule(".remote-pair")).toMatch(/var\(--sa-t\).*var\(--sa-r\).*var\(--sa-b\).*var\(--sa-l\)/);
    for (const s of [".remote-page", ".remote-msgs", ".remote-composer", ".remote-sheet"]) expect(rule(s)).toMatch(/var\(--sa-l\)/);
  });

  it("tap targets are 44 px and fields 16 px (no zoom on focus in iOS)", () => {
    expect(css).toContain("--remote-tap: 44px;");
    expect(css).toContain("--remote-field-fs: 16px;");
    expect(css).toMatch(/\.remote button, \.remote select, \.remote summary[^{]*\{ min-height: var\(--remote-tap\); \}/);
    expect(rule(".remote .t3-icon-btn")).toMatch(/width: var\(--remote-tap\); height: var\(--remote-tap\)/);
    expect(rule(".remote .t3-input, .remote .t3-select, .remote-pair .t3-input")).toContain("font-size: var(--remote-field-fs)");
    expect(rule(".remote .t3-textarea, .remote textarea")).toContain("font-size: var(--remote-field-fs)");
  });

  it("has no text under 11 px and takes sizes and colours from the tokens", () => {
    for (const text of [css, appRemote]) {
      const small = text.split("\n").filter((l) => [...l.matchAll(/font-size:\s*([\d.]+)px/g)].some((m) => Number(m[1]) < 11));
      expect(small).toEqual([]);
    }
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(bare.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(bare.match(/font-size:\s*[\d.]+px/g) ?? []).toEqual([]);
    expect(bare.match(/\brgba?\(/g) ?? []).toEqual([]);
  });

  it("tablets get the list beside the detail, and long text wraps", () => {
    expect(css).toMatch(/@media \(min-width: 720px\) \{\n  \.remote-split \{ grid-template-columns: minmax\(240px, 34%\) minmax\(0, 1fr\); \}/);
    expect(css).toMatch(/\.remote-msgs \.a-text, \.remote-msgs \.u-bubble,[^{]*\{ overflow-wrap: anywhere; \}/);
    expect(rule(".remote-page")).toContain("overflow-x: hidden");
    expect(rule(".remote-msgs")).toContain("overflow-x: hidden");
  });
});
