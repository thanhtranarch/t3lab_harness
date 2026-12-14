/**
 * Light and dark: the tokens (design/t3lab-designsystem/tokens.css) have both, keyed on
 * html[data-theme]. "system" follows the OS and changes with it. The choice is a per-PC view
 * preference, so it lives in localStorage; a blocked storage just means "system".
 */
export type ThemePref = "system" | "light" | "dark";
export const THEME_KEY = "t3.theme";
const ORDER: ThemePref[] = ["system", "light", "dark"];

export function loadTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function saveTheme(p: ThemePref): void {
  try {
    if (p === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, p);
  } catch {
    /* storage blocked: the choice lasts until the window closes */
  }
}

/** The theme in force for a preference: "system" asks the OS. */
export function resolveTheme(p: ThemePref, prefersDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches): "light" | "dark" {
  return p === "system" ? (prefersDark ? "dark" : "light") : p;
}

export function applyTheme(p: ThemePref): void {
  const t = resolveTheme(p);
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
}

export const nextTheme = (p: ThemePref): ThemePref => ORDER[(ORDER.indexOf(p) + 1) % ORDER.length]!;
