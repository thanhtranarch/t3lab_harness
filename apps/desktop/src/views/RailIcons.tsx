/**
 * The rail's icons, from T3 Space Solid (./t3Icons.ts, the T3Lab design system's icon set):
 * flat, filled, one colour (currentColor), on a 24 unit grid, fill-rule evenodd so a shape inside
 * another is a hole. Each one names its view in BIM terms (a sheet for Drawings, a cube for Models).
 * The T3Lab logo is not an icon of this set and lives in Brand.tsx.
 */
import { icons, type T3IconName } from "./t3Icons";

export type RailIconName = "chat" | "inbox" | "today" | "drawings" | "models" | "knowledge" | "memory" | "batch" | "schedules" | "skills" | "agents" | "improve" | "connections" | "settings" | "light" | "dark" | "system" | "update";

/** Rail entries drawn with an icon of the set. */
const FROM_SET: Partial<Record<RailIconName, T3IconName>> = {
  chat: "chat",
  inbox: "inbox",
  drawings: "drawings",
  models: "models",
  knowledge: "knowledge",
  batch: "runs",
  schedules: "routines",
  skills: "skills",
  agents: "agent",
  settings: "settings",
  system: "device-desktop",
  update: "mcp-reload",
};

/**
 * Rail entries the set has no icon for yet (or one that reads badly in the rail), drawn here by the same
 * rules (filled, 24 grid, evenodd).
 * They belong in the design system's icons/icons.json; once there, move them to FROM_SET.
 */
const LOCAL: Partial<Record<RailIconName, readonly string[]>> = {
  // A day of the calendar with a tick cut out of it (Today's task cards).
  today: [
    "M5 4.5H19A2 2 0 0 1 21 6.5V19A2 2 0 0 1 19 21H5A2 2 0 0 1 3 19V6.5A2 2 0 0 1 5 4.5ZM7.6 13.7L9 12.3L11 14.3L15.1 10.2L16.5 11.6L11 17.1Z",
    "M7.9 2A0.9 0.9 0 0 1 8.8 2.9V4.5H7V2.9A0.9 0.9 0 0 1 7.9 2Z",
    "M16.1 2A0.9 0.9 0 0 1 17 2.9V4.5H15.2V2.9A0.9 0.9 0 0 1 16.1 2Z",
  ],
  // A bookmark.
  memory: ["M7 2.5H17A2 2 0 0 1 19 4.5V20.6A0.9 0.9 0 0 1 17.6 21.35L12 17.6L6.4 21.35A0.9 0.9 0 0 1 5 20.6V4.5A2 2 0 0 1 7 2.5Z"],
  // A rising area chart.
  improve: ["M3 15.8L8.5 10.4L12.5 13.9L19.6 6.8A0.8 0.8 0 0 1 21 7.4V18.5A2 2 0 0 1 19 20.5H5A2 2 0 0 1 3 18.5Z"],
  // A sun: a disc and eight dots.
  light: [
    "M7.8 12A4.2 4.2 0 1 0 16.2 12A4.2 4.2 0 1 0 7.8 12Z",
    "M18.85 12A1.35 1.35 0 1 0 21.55 12A1.35 1.35 0 1 0 18.85 12ZM16.45 17.8A1.35 1.35 0 1 0 19.15 17.8A1.35 1.35 0 1 0 16.45 17.8ZM10.65 20.2A1.35 1.35 0 1 0 13.35 20.2A1.35 1.35 0 1 0 10.65 20.2ZM4.85 17.8A1.35 1.35 0 1 0 7.55 17.8A1.35 1.35 0 1 0 4.85 17.8ZM2.45 12A1.35 1.35 0 1 0 5.15 12A1.35 1.35 0 1 0 2.45 12ZM4.85 6.2A1.35 1.35 0 1 0 7.55 6.2A1.35 1.35 0 1 0 4.85 6.2ZM10.65 3.8A1.35 1.35 0 1 0 13.35 3.8A1.35 1.35 0 1 0 10.65 3.8ZM16.45 6.2A1.35 1.35 0 1 0 19.15 6.2A1.35 1.35 0 1 0 16.45 6.2Z",
  ],
  // A plug at an angle. Drawn here because the set's plug (mcp-connect) reads thin in the rail.
  connections: [
    "M14.55 4.08A1.1 1.1 0 0 1 16.1 5.64L13.34 8.39L11.79 6.84Z",
    "M18.36 7.9A1.1 1.1 0 0 1 19.92 9.45L17.16 12.21L15.61 10.66Z",
    "M11.29 5.35L18.65 12.71A1.5 1.5 0 0 1 18.65 14.83L17.16 16.31A5.8 5.8 0 0 1 10.16 17.23L9.74 17.66L6.34 14.26L6.77 13.84A5.8 5.8 0 0 1 7.69 6.84L9.17 5.35A1.5 1.5 0 0 1 11.29 5.35Z",
    "M7.47 14.55L9.45 16.53L6.48 19.5A1.4 1.4 0 0 1 4.5 17.52Z",
  ],
  // A crescent moon.
  dark: ["M20 14.6A8.4 8.4 0 0 1 9.4 4A8.6 8.6 0 1 0 20 14.6Z"],
};

/** The filled paths of a rail icon. */
export function railIconParts(name: RailIconName): readonly string[] {
  const fromSet = FROM_SET[name];
  return fromSet ? icons[fromSet].parts : (LOCAL[name] ?? []);
}

export function RailIcon({ name }: { name: RailIconName }) {
  return (
    <svg className="rail-icon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" fillRule="evenodd" clipRule="evenodd" aria-hidden="true" focusable="false">
      {railIconParts(name).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
