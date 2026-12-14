/**
 * One icon of T3 Space Solid, the T3Lab design system's icon set, as inline SVG. It takes the
 * `codicon` class too, so it picks up the size and colour rules the app already has for icons
 * (`.crumb-item .codicon`, `.tchat-icon` and so on) and sits where a codicon sat. Codicons stay
 * only for the small UI glyphs (close, add, arrows, chevrons, check), as the design system says.
 */
import { icons, type T3IconName } from "./t3Icons";
import { LOCAL_ICONS, type LocalIconName } from "./t3IconsLocal";

export type AppIconName = T3IconName | LocalIconName;

export function t3IconParts(name: AppIconName): readonly string[] {
  return name in LOCAL_ICONS ? LOCAL_ICONS[name as LocalIconName] : icons[name as T3IconName].parts;
}

export function T3Icon({ name, className }: { name: AppIconName; className?: string }) {
  return (
    <svg className={`codicon t3i t3i-${name}${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" fill="currentColor"
      fillRule="evenodd" clipRule="evenodd" aria-hidden="true" focusable="false">
      {t3IconParts(name).map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

/**
 * Codicons that stand for an app thing (a team, a PDF, a plan, a project) and so are drawn with the
 * T3 Space Solid icon for it. Small UI glyphs (close, add, arrows, chevrons, check) are left out on
 * purpose and stay codicons.
 */
const T3_FOR_CODICON: Record<string, AppIconName> = {
  organization: "team",
  hubot: "agent",
  comment: "chat",
  "comment-discussion": "chat",
  "file-pdf": "pdf",
  book: "knowledge",
  "settings-gear": "settings",
  gear: "settings",
  folder: "project",
  "folder-opened": "project",
  checklist: "plan",
  table: "sheet",
  refresh: "mcp-reload",
  vm: "device-desktop",
  "device-mobile": "device-phone",
  files: "runs",
  "type-hierarchy-sub": "runs",
  sparkle: "models",
  wand: "skills",
  watch: "routines",
  shield: "approvals",
  "symbol-structure": "host-revit",
};

const isAppIcon = (name: string): name is AppIconName => name in icons || name in LOCAL_ICONS;

/** The T3 icon for `name` (an icon of the set, or a codicon with one in the set), else that codicon. */
export function Glyph({ name, className }: { name: string; className?: string }) {
  const t3 = isAppIcon(name) ? name : T3_FOR_CODICON[name];
  return t3 ? <T3Icon name={t3} className={className} /> : <i className={`codicon codicon-${name}${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
