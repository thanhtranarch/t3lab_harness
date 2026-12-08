import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FRAME_THEME_VARS, SAFE_VALUE, frameBaseCss, frameTheme, type FrameTheme } from "./artifactTheme";

const KEYS = Object.keys(FRAME_THEME_VARS).sort();
const tokensCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../design/design-system/tokens.css"), "utf8");

/** The raw text of a token in one block of tokens.css. */
function raw(block: "dark" | "light" | "root", name: string): string | undefined {
  const head = block === "root" ? ":root {" : `:root[data-theme="${block}"] {`;
  const start = tokensCss.indexOf(head);
  const body = tokensCss.slice(start, tokensCss.indexOf("\n}", start));
  return new RegExp(`${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
}

/** A token as the app sees it in a mode: light overrides some dark tokens; `var(...)` is followed in the same mode. */
function token(mode: "dark" | "light" | "root", name: string): string | undefined {
  const v = mode === "root" ? raw("root", name) : (raw(mode, name) ?? raw("dark", name));
  const ref = v && /^var\((--[\w-]+)\)$/.exec(v);
  return ref ? token(mode, ref[1]!) : v;
}

describe("frameTheme", () => {
  it.each(["light", "dark"] as const)("%s gives every key with a safe value", (mode) => {
    const theme = frameTheme(mode);
    expect(Object.keys(theme).sort()).toEqual(KEYS);
    expect(KEYS.length).toBeGreaterThanOrEqual(10);
    expect(KEYS.length).toBeLessThanOrEqual(14);
    for (const v of Object.values(theme)) expect(v).toMatch(SAFE_VALUE);
  });

  it.each(["light", "dark"] as const)("%s copies its colours from tokens.css", (mode) => {
    const theme = frameTheme(mode);
    const sources: Partial<Record<keyof FrameTheme, string>> = {
      background: "--t3-surface-1",
      raised: "--t3-surface-2",
      text: "--t3-text",
      textMuted: "--t3-text-2",
      line: "--t3-line",
      lineStrong: "--t3-line-strong",
      accent: "--t3-info",
      warning: "--t3-warn",
      tableStripe: "--t3-surface-2",
    };
    for (const [key, name] of Object.entries(sources)) {
      expect(theme[key as keyof FrameTheme], key).toBe(token(mode, name));
    }
  });

  it("uses the font stacks of tokens.css with single quotes", () => {
    const theme = frameTheme("dark");
    expect(theme.fontUi).toBe(token("root", "--t3-font-ui")!.replace(/"/g, "'"));
    expect(theme.fontDisplay).toBe(token("root", "--t3-font-display")!.replace(/"/g, "'"));
    expect(theme.fontMono).toBe(token("root", "--t3-font-data")!.replace(/"/g, "'"));
  });

  it("returns a copy", () => {
    frameTheme("dark").text = "red";
    expect(frameTheme("dark").text).toBe("#ECECEF");
  });
});

describe("frameBaseCss", () => {
  it.each(["light", "dark"] as const)("%s sets every variable and the base rules", (mode) => {
    const theme = frameTheme(mode);
    const css = frameBaseCss(theme);
    for (const [key, name] of Object.entries(FRAME_THEME_VARS)) expect(css).toContain(`${name}: ${theme[key as keyof FrameTheme]};`);
    for (const rule of ["body {", "table {", "code {", "h1", "h2", "h3 {"]) expect(css).toContain(rule);
    expect(css).not.toMatch(/<|"/);
  });

  it.each(["#000}</style><script>alert(1)</script>", "red; } body { background: url(x)", "a<b", "x}", 'x"', "red\n}", "x\\7d", ""])(
    "throws on the unsafe value %j",
    (bad) => {
      expect(() => frameBaseCss({ ...frameTheme("dark"), text: bad })).toThrow(/unsafe value for text/);
      expect(() => frameBaseCss({ ...frameTheme("light"), fontMono: bad })).toThrow(/unsafe value for fontMono/);
    },
  );

  it("throws on a missing value", () => {
    const { accent: _, ...rest } = frameTheme("dark");
    expect(() => frameBaseCss(rest as FrameTheme)).toThrow(/accent/);
  });
});
