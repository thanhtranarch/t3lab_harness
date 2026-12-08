/**
 * The rail's own icons: one family drawn on a 24 px grid, 1.6 px round strokes, currentColor,
 * so they share the weight and corners of the T3Lab mark instead of mixing codicon styles.
 * Each one names its view in BIM terms (a sheet for Drawings, a cube for Models).
 */
import type { ReactNode } from "react";

export type RailIconName = "chat" | "inbox" | "grid" | "drawings" | "models" | "knowledge" | "memory" | "batch" | "schedules" | "skills" | "agents" | "improve" | "connections" | "settings" | "light" | "dark" | "system";

const PATHS: Record<RailIconName, ReactNode> = {
  // A speech bubble with two lines of text.
  chat: (
    <>
      <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H11l-4 3v-3H5A1.5 1.5 0 0 1 3.5 15.5V7A1.5 1.5 0 0 1 5 5.5z" />
      <path d="M7.5 10h9M7.5 13h5.5" />
    </>
  ),
  // A tray: what waits for you.
  inbox: (
    <>
      <path d="M4 13.5l2.2-7.4A1.5 1.5 0 0 1 7.6 5h8.8a1.5 1.5 0 0 1 1.4 1.1l2.2 7.4v5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5z" />
      <path d="M4 13.5h4.5l1 2h5l1-2H20" />
    </>
  ),
  // Four panes: several chats side by side.
  grid: (
    <>
      <rect x="3.5" y="4.5" width="7.5" height="6.5" rx="1.5" />
      <rect x="13" y="4.5" width="7.5" height="6.5" rx="1.5" />
      <rect x="3.5" y="13" width="7.5" height="6.5" rx="1.5" />
      <rect x="13" y="13" width="7.5" height="6.5" rx="1.5" />
    </>
  ),
  // A drawing sheet with a title block.
  drawings: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M3.5 15.5h17M14 15.5v4M7 8l3.5 3.5L14 8" />
    </>
  ),
  // A model: an isometric cube.
  models: (
    <>
      <path d="M12 3.5l7.5 4.25v8.5L12 20.5l-7.5-4.25v-8.5z" />
      <path d="M4.5 7.75L12 12l7.5-4.25M12 12v8.5" />
    </>
  ),
  // An open book.
  knowledge: (
    <>
      <path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z" />
      <path d="M12 6.5v13" />
    </>
  ),
  // A bookmark.
  memory: <path d="M7 3.5h10a1 1 0 0 1 1 1v16l-6-4-6 4v-16a1 1 0 0 1 1-1z" />,
  // A clock: checks that run on a schedule.
  schedules: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  // A list of checked rows.
  batch: (
    <>
      <path d="M4 7l1.5 1.5L8 6M4 12.5L5.5 14 8 11.5M4 18l1.5 1.5L8 17" />
      <path d="M11 7.5h9M11 13h9M11 18.5h9" />
    </>
  ),
  // A spark: skills are reusable recipes.
  skills: (
    <>
      <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z" />
      <path d="M18.5 16v4M16.5 18h4" />
    </>
  ),
  // Three agents joined to one.
  agents: (
    <>
      <circle cx="12" cy="5.5" r="2" />
      <circle cx="5.5" cy="18" r="2" />
      <circle cx="12" cy="18" r="2" />
      <circle cx="18.5" cy="18" r="2" />
      <path d="M12 7.5V16M12 11.5H5.5V16M12 11.5h6.5V16" />
    </>
  ),
  // A rising line on axes.
  improve: (
    <>
      <path d="M4 4.5v15h16" />
      <path d="M7.5 15l3.5-4 3 2.5 5-6" />
      <path d="M15.5 7.5H19V11" />
    </>
  ),
  // A plug.
  connections: (
    <>
      <path d="M9 3.5v4M15 3.5v4" />
      <path d="M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0z" />
      <path d="M12 16v4.5" />
    </>
  ),
  // Themes: a sun, a moon, and a screen split in two for "as the system".
  light: (
    <>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3.5v2M12 18.5v2M20.5 12h-2M5.5 12h-2M18 6l-1.4 1.4M7.4 16.6L6 18M18 18l-1.4-1.4M7.4 7.4L6 6" />
    </>
  ),
  dark: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  system: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="1.5" />
      <path d="M12 4.5v12M8.5 20h7" />
      <path d="M12 6.5h6.5v8H12z" fill="currentColor" stroke="none" opacity=".35" />
    </>
  ),
  // A gear.
  settings: (
    <>
      <path d="M17.67 9.04 L20.38 10.06 L20.38 13.94 L17.67 14.96 L18.11 13.92 L19.30 16.55 L16.55 19.30 L13.92 18.11 L14.96 17.67 L13.94 20.38 L10.06 20.38 L9.04 17.67 L10.08 18.11 L7.45 19.30 L4.70 16.55 L5.89 13.92 L6.33 14.96 L3.62 13.94 L3.62 10.06 L6.33 9.04 L5.89 10.08 L4.70 7.45 L7.45 4.70 L10.08 5.89 L9.04 6.33 L10.06 3.62 L13.94 3.62 L14.96 6.33 L13.92 5.89 L16.55 4.70 L19.30 7.45 L18.11 10.08Z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
};

export function RailIcon({ name }: { name: RailIconName }) {
  return (
    <svg className="rail-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
