import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** app.css against DESIGN.md and design/t3lab-designsystem/tokens.css (task U04). */
const css = readFileSync(fileURLToPath(new URL("./app.css", import.meta.url)), "utf8");
const lines = css.split("\n");

describe("app.css follows the T3 Lattice tokens", () => {
  it("has no text under 11 px, the floor in DESIGN.md (Typography)", () => {
    const small = lines.filter((l) => [...l.matchAll(/font-size:\s*([\d.]+)px/g)].some((m) => Number(m[1]) < 11));
    expect(small).toEqual([]);
  });

  it("takes colours from the tokens: no hex colours", () => {
    expect(lines.filter((l) => /#[0-9a-fA-F]{3,8}\b/.test(l.replace(/\/\*.*?\*\//g, "")))).toEqual([]);
  });

  it("uses the radius tokens for pills and the tile radii", () => {
    expect(lines.filter((l) => /border-radius:\s*(999px|10px|14px|20px)/.test(l))).toEqual([]);
  });

  it("moves nothing when a panel opens: the artifact panel only fades in (DESIGN.md, Motion)", () => {
    const frames = css.match(/@keyframes art-panel-in \{[^\n]*\}/)?.[0] ?? "";
    expect(frames).toContain("opacity");
    expect(frames).not.toContain("transform");
  });

  it("opens menus, popovers and dialogs with a fade and the small scale (DESIGN.md Motion, Open)", () => {
    const frames = css.match(/@keyframes t3-open \{[^\n]*\}/)?.[0] ?? "";
    expect(frames).toContain("opacity: 0");
    expect(frames).toContain("scale(var(--t3-scale-enter))");
    const open = lines.find((l) => /^[^@]*\.proj-dialog\[open\][^{]*\{ animation: t3-open /.test(l)) ?? "";
    for (const sel of [".crumb-pop", ".cite-pop", ".proj-dialog[open]"]) expect(open).toContain(sel);
    expect(open).toContain("var(--t3-dur-enter) var(--t3-ease)");
    expect(css).toMatch(/\.proj-dialog\[open\]::backdrop \{ animation: t3-fade-in /);
  });

  it("drops the scale under reduced motion but keeps the opacity fade", () => {
    const fade = css.match(/@keyframes t3-fade-in \{[^\n]*\}/)?.[0] ?? "";
    expect(fade).toContain("opacity");
    expect(fade).not.toContain("transform");
    const reduced = lines.find((l) => l.startsWith("@media (prefers-reduced-motion: reduce)") && l.includes(".proj-dialog[open]")) ?? "";
    expect(reduced).toContain("t3-fade-in");
    expect(reduced).not.toContain("t3-open");
    expect(reduced).not.toContain("scale");
  });

  it("gives the composer the largest radius, a round send button and the user's message a block", () => {
    expect(css).toMatch(/^\.box \{[^}]*border-radius: var\(--t3-r-xl\)/m);
    expect(css).toMatch(/^\.send-btn \{[^}]*width: 30px; height: 30px;[^}]*border-radius: var\(--t3-r-pill\)/m);
    expect(css).toMatch(/^\.u-bubble \{[^}]*border-radius: var\(--t3-r-lg\); background: var\(--t3-surface-2\)/m);
  });

  it("fades streamed batches in over --t3-dur and the caret out when the answer is done", () => {
    expect(css).toMatch(/^\.stream-chunk \{ animation: t3-fade-in var\(--t3-dur\) /m);
    expect(css).toMatch(/^\.caret--done \{ animation: t3-fade-out var\(--t3-dur-exit\) /m);
  });

  it("has one loop, the running-step shimmer: var(--t3-shimmer), only without reduced motion (DESIGN.md, Motion)", () => {
    expect(css).toMatch(/@keyframes t3-shimmer \{[^\n]*background-position[^\n]*\}/);
    const block = css.match(/@media \(prefers-reduced-motion: no-preference\) \{\n  \.t3-shimmer \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(block).toContain("animation: t3-shimmer var(--t3-shimmer) linear infinite");
    expect(block).toContain("var(--t3-running)");
    // The only infinite animation in app.css, and nowhere outside that media block.
    expect(css.match(/infinite/g)).toHaveLength(1);
    expect(css.replace(block, "")).not.toMatch(/animation:[^;]*t3-shimmer/);
  });
});

describe("the mini chat window follows the T3Lab design system (.t3-glass, mockups/mini)", () => {
  const mini = css.slice(css.indexOf("/* ---- Mini chat window"), css.indexOf("@media (prefers-reduced-motion: reduce) { .mini {"));
  const rule = (sel: string) => mini.match(new RegExp(`^${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{[^}]*\\}`, "m"))?.[0] ?? "";

  it("takes its glass from the glass tokens, not written-out values", () => {
    expect(rule(".mini")).toContain("background: var(--t3-glass-tint)");
    expect(rule(".mini")).toContain("blur(var(--t3-blur-glass)) saturate(var(--t3-blur-glass-saturate))");
    expect(rule(".mini")).toContain("var(--t3-glass-edge)");
    expect(mini).not.toMatch(/blur\(\d/);
  });

  it("draws its cards as solid blocks: no border and no shadow on either card, no line above the footer", () => {
    for (const sel of [".mini-progress", ".mini-chat", ".mini-foot"]) {
      expect(rule(sel), sel).not.toMatch(/box-shadow|border(-top)?:\s*\d/);
    }
  });

  it("shows Expand as an icon on a grey pill", () => {
    expect(rule(".mini-expand")).toContain("border-radius: var(--t3-r-pill)");
    expect(rule(".mini-expand")).toContain("background: var(--t3-surface-3)");
  });

  it("hangs the steps off the state line as a tree drawn in grey line tokens", () => {
    expect(rule(".mini-tree")).toContain("--tree-line: var(--t3-line-strong)");
    expect(rule(".mini-tree > li::before")).toContain("border-left: 1px solid var(--tree-line)");
    expect(rule(".mini-tree > li::before")).toContain("border-bottom: 1px solid var(--tree-line)");
    expect(rule(".mini-tree > li::before")).toContain("border-bottom-left-radius: var(--t3-r-sm)");
    expect(rule(".mini-tree > li:not(:last-child)::after")).toContain("border-left: 1px solid var(--tree-line)");
  });
});

describe("DESIGN.md says what tokens.css holds (U12)", () => {
  const design = readFileSync(fileURLToPath(new URL("../../../DESIGN.md", import.meta.url)), "utf8");
  const tokens = readFileSync(fileURLToPath(new URL("../../../design/t3lab-designsystem/tokens.css", import.meta.url)), "utf8");
  const [, front = "", body = ""] = design.split(/^---$/m);
  /** The dark theme block of tokens.css: the one with `--t3-canvas: #0A0A0A`. */
  const dark = tokens.slice(tokens.lastIndexOf("--t3-canvas: #0A0A0A"));
  const token = (name: string) => dark.match(new RegExp(`--t3-${name}: (#[0-9A-Fa-f]{6});`))?.[1]?.toUpperCase();
  const frontColor = (name: string) => front.match(new RegExp(`^  ${name}: "(#[0-9A-Fa-f]{6})"`, "m"))?.[1]?.toUpperCase();

  it("gives every colour written in the text the value of its front-matter entry", () => {
    const named = [...body.matchAll(/\(\{colors\.([a-z-]+)\}\), `(#[0-9A-Fa-f]{6})`/g)];
    expect(named.length).toBeGreaterThan(8);
    for (const [, name, hex] of named) expect(hex!.toUpperCase(), name).toBe(frontColor(name!));
  });

  it("takes the Night surfaces of the front matter from tokens.css", () => {
    const pairs: [string, string][] = [["canvas", "canvas"], ["surface", "surface-1"], ["surface-raised", "surface-2"], ["surface-hover", "surface-3"], ["surface-pressed", "surface-4"], ["overlay", "overlay"], ["hairline", "line"], ["hairline-strong", "line-strong"], ["on-surface", "text"], ["on-surface-muted", "text-2"], ["on-surface-subtle", "text-3"]];
    for (const [design, tok] of pairs) expect(frontColor(design), design).toBe(token(tok));
  });

  it("gives the shell the sidebar width of the tokens", () => {
    const width = tokens.match(/--t3-sidebar-w: (\d+)px/)?.[1];
    expect(body).toContain(`a ${width} px sidebar tile`);
    expect(front).toContain(`sidebar-width: ${width}px`);
  });
});
