/**
 * Desktop control (roadmap/ad-desktop-control.md): agents see the screen of this PC and, when the
 * user turned Live on, use the mouse and keyboard, through the `desktop_control.*` tools and the
 * Shell's Windows helper. Off by default; every session asks the user once, also in Auto
 * (desktopStartReason, on the hard list of permissions.ts).
 *
 * The setting and Stop are the person's at the desktop (DEVICE_NEVER_METHODS).
 */
import { z } from "zod";

/** The tool server's id: its tools are `desktop_control__start`, `__screenshot`, `__act` and `__stop`. */
export const DESKTOP_CONTROL_SERVER = "desktop_control";
export const DESKTOP_START_TOOL = `${DESKTOP_CONTROL_SERVER}__start`;

/** off: no tools. dry-run: sees the screen and plans, no input. live: a session may also use the mouse and keyboard. */
export const DESKTOP_CONTROL_MODES = ["off", "dry-run", "live"] as const;
export type DesktopControlMode = (typeof DESKTOP_CONTROL_MODES)[number];
export type DesktopSessionMode = Exclude<DesktopControlMode, "off">;

/** Why it cannot run here: it needs the Windows app (policy: the IT policy turned it off). */
export type DesktopControlUnavailable = "not_windows" | "no_helper" | "policy";

export const DESKTOP_END_REASONS = ["agent", "user", "esc", "run_ended", "idle", "limit", "settings", "failed"] as const;
/** What ended the last session. */
export type DesktopEndReason = (typeof DESKTOP_END_REASONS)[number];

export interface DesktopSessionInfo {
  mode: DesktopSessionMode;
  goal: string;
  conversationId: string;
  startedAt: string;
}

export interface DesktopControlState {
  mode: DesktopControlMode;
  unavailable: DesktopControlUnavailable | null;
  session: DesktopSessionInfo | null;
  last: { reason: DesktopEndReason; at: string; error?: string } | null;
}

export const DesktopControlRequestSchemas = {
  /** The setting, the running session and how the last one ended. UI only. */
  "desktop.get": z.object({}),
  /** Off, Dry run or Live. A stricter setting ends the running session. UI only. */
  "desktop.set": z.object({ mode: z.enum(DESKTOP_CONTROL_MODES) }),
  /** Ends the session now and stops its run. UI only. */
  "desktop.stop": z.object({}),
};

export interface DesktopControlResults {
  "desktop.get": DesktopControlState;
  "desktop.set": DesktopControlState;
  "desktop.stop": DesktopControlState;
}

/** Why starting a session asks, or undefined for any other call. Says what the one approval covers. */
export function desktopStartReason(toolId: string | undefined, args: unknown): string | undefined {
  if (toolId !== DESKTOP_START_TOOL) return undefined;
  const live = !!args && typeof args === "object" && (args as Record<string, unknown>).mode === "live";
  return live
    ? "it lets the agent see your screen and use your mouse and keyboard until the session ends; the screenshots go to the model you chose"
    : "it lets the agent see your screen until the session ends, without using the mouse or keyboard (dry run); the screenshots go to the model you chose";
}
