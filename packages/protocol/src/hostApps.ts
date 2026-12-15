/**
 * The design apps that are not an installable add-in: SketchUp, Tekla and Archicad
 * (roadmap/u-host-adapter.md, HA05). Their T3Lab MCP is installed by its own installer (a copy of
 * the repository's script, or the .rbz), which also puts `t3lab-host.json` in %APPDATA%\<dataDir>.
 * The Harness starts them from that installed descriptor (a missing or damaged file falls back to
 * the built-in copy) and shows their real state in Connections → Design apps.
 */
import type { HostAddinInstance } from "./hostAddins.js";
import type { HostId } from "./hostSpec.js";

export const HOST_APP_IDS = ["sketchup", "tekla", "archicad"] as const satisfies readonly HostId[];
export type HostAppId = (typeof HOST_APP_IDS)[number];

export interface HostAppStatus {
  id: HostAppId;
  /** As the descriptor names it ("SketchUp", "Tekla", "Archicad"). */
  app: string;
  transport: "wire" | "mcp";
  /** The T3Lab bridge is on this PC: its descriptor or bridge file is in the host's data folder. */
  installed: { version: string; folder: string; descriptor: "installed" | "builtin" } | null;
  /** Running windows that answer: the wire's `health` (SketchUp, Tekla), or Archicad's own JSON API. */
  running: HostAddinInstance[];
  /** False when the running windows were not asked (`probe: false`): `running` is empty, not "none". */
  probed?: boolean;
  /** Why the installed descriptor was not used, or a wire version that is not supported. */
  note?: string;
  /** Windows only (the Core runs elsewhere). */
  windowsOnly?: boolean;
}

export interface HostAppCheck {
  ok: boolean;
  /** What the check found, for the user. */
  output: string;
  status: HostAppStatus;
}
