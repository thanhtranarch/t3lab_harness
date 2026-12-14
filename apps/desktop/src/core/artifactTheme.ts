/**
 * The colours and fonts the app sends to the artifact frame (roadmap/e-artifacts.md, E.5.5, A05).
 * Values are copied from design/t3lab-designsystem/tokens.css (dark = Night, light = Paper); keep them
 * in step. The frame cannot load the app's fonts, so the stacks fall back to the system faces.
 * Font names use single quotes so every value passes `SAFE_VALUE`.
 */
export type FrameThemeMode = "light" | "dark";

export interface FrameTheme {
  /** Tile colour (`--t3-surface-1`): an empty frame is not a white flash in Night. */
  background: string;
  /** Raised surface (`--t3-surface-2`): code blocks. */
  raised: string;
  text: string;
  /** `--t3-text-2` */
  textMuted: string;
  line: string;
  lineStrong: string;
  /** `--t3-info` (data cyan): links. */
  accent: string;
  /** `--t3-warn` */
  warning: string;
  /** Every other table row (`--t3-surface-2`). */
  tableStripe: string;
  fontUi: string;
  fontDisplay: string;
  fontMono: string;
}

const FONTS = {
  fontUi: "'Inter', 'Inter Variable', -apple-system, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  fontDisplay: "'Barlow Condensed', 'Bahnschrift SemiCondensed', 'SF Pro Display Condensed', 'Arial Narrow', sans-serif",
  fontMono: "'JetBrains Mono', 'SF Mono', 'Cascadia Mono', Consolas, monospace",
} as const;

const THEMES: Record<FrameThemeMode, FrameTheme> = {
  dark: {
    background: "#141416",
    raised: "#1B1B1E",
    text: "#ECECEF",
    textMuted: "#A1A1AA",
    line: "#222226",
    lineStrong: "#34343A",
    accent: "#3FD0E8",
    warning: "#EFD443",
    tableStripe: "#1B1B1E",
    ...FONTS,
  },
  light: {
    background: "#FFFFFF",
    raised: "#F5F5F5",
    text: "#0A0A0A",
    textMuted: "#52525B",
    line: "rgba(0, 0, 0, 0.08)",
    lineStrong: "rgba(0, 0, 0, 0.16)",
    accent: "#0B9DB8",
    warning: "#B08F00",
    tableStripe: "#F5F5F5",
    ...FONTS,
  },
};

/** The CSS variable each value becomes; the app's token names, so `html` pages can use them. */
export const FRAME_THEME_VARS: Record<keyof FrameTheme, string> = {
  background: "--t3-surface-1",
  raised: "--t3-surface-2",
  text: "--t3-text",
  textMuted: "--t3-text-2",
  line: "--t3-line",
  lineStrong: "--t3-line-strong",
  accent: "--t3-info",
  warning: "--t3-warn",
  tableStripe: "--t3-table-stripe",
  fontUi: "--t3-font-ui",
  fontDisplay: "--t3-font-display",
  fontMono: "--t3-font-data",
};

/** No value may hold `;`, `{`, `}`, `<`, `"`, `\` or a line break, so none can leave its declaration. */
export const SAFE_VALUE = /^[#a-zA-Z0-9 ,.()%'-]+$/;

export function frameTheme(mode: FrameThemeMode): FrameTheme {
  return { ...THEMES[mode] };
}

export function frameBaseCss(theme: FrameTheme): string {
  const vars = (Object.keys(FRAME_THEME_VARS) as (keyof FrameTheme)[]).map((key) => {
    const value = theme[key];
    if (typeof value !== "string" || !SAFE_VALUE.test(value)) throw new Error(`frame theme: unsafe value for ${key}`);
    return `${FRAME_THEME_VARS[key]}: ${value};`;
  });
  return [
    `:root { ${vars.join(" ")} }`,
    "body { margin: 0; padding: 16px; background: var(--t3-surface-1); color: var(--t3-text); font: 13px/1.45 var(--t3-font-ui); overflow-wrap: anywhere; }",
    "h1, h2 { font-family: var(--t3-font-display); font-weight: 600; line-height: 1.15; margin: 20px 0 8px; }",
    "h1 { font-size: 28px; } h2 { font-size: 20px; }",
    "h3 { font-size: 15px; font-weight: 600; line-height: 1.3; margin: 16px 0 6px; }",
    "p, ul, ol, blockquote, pre, table { margin: 0 0 12px; }",
    "blockquote { padding-left: 12px; border-left: 1px solid var(--t3-line-strong); color: var(--t3-text-2); }",
    "hr { border: 0; border-top: 1px solid var(--t3-line); margin: 16px 0; }",
    "code { font: 12px/1.4 var(--t3-font-data); background: var(--t3-surface-2); border-radius: 4px; padding: 1px 4px; }",
    "pre { background: var(--t3-surface-2); border: 1px solid var(--t3-line); border-radius: 7px; padding: 8px 12px; overflow: auto; }",
    "pre code { background: none; padding: 0; }",
    "table { border-collapse: collapse; font-size: 12px; }",
    "th { font-family: var(--t3-font-display); font-weight: 600; text-transform: uppercase; letter-spacing: .04em; text-align: left; border-bottom: 1px solid var(--t3-line-strong); }",
    "th, td { padding: 6px 8px; } td { border-bottom: 1px solid var(--t3-line); }",
    "tbody tr:nth-child(even) { background: var(--t3-table-stripe); }",
    ".link { color: var(--t3-info); }",
    "img { max-width: 100%; }",
  ].join("\n");
}
