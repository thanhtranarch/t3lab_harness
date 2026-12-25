/**
 * Shared by the Core, the `t3lab` CLI and the UI. No Node imports here: the UI uses it too.
 */

/**
 * Where the Core keeps its data. Pure, so the CLI and the Core agree without
 * sharing Node code. The caller passes env, platform and the home folder.
 */
export function dataDirFor(env: Record<string, string | undefined>, platform: string, home: string): string {
  if (env.T3_DATA_DIR) return env.T3_DATA_DIR;
  const sep = platform === "win32" ? "\\" : "/";
  const join = (...p: string[]) => p.join(sep);
  if (platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "T3Lab", "Harness", "data");
  if (platform === "darwin") return join(home, "Library", "Application Support", "T3Lab Harness", "data");
  return join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "t3lab-harness", "data");
}

/** File the Core writes in its data folder when CLI access is on: `{ port, token, pid }`. */
export const CLI_DISCOVERY_FILE = "core.json";

/**
 * How every agent changes Revit, AutoCAD, SketchUp, Archicad and Tekla Structures (owner rule, 2026-12-02): straight in
 * the open model or drawing through the host's tools. Writing DXF/DWG/RVT/SKP/PLN files to draw, or
 * opening them in the host program for that, crashes the program and makes the drawing lag. Reading
 * data from an existing file with the dxf / ifc / drawings tools is fine (they do not open it in the
 * host program).
 */
export const HOST_DRAWING_RULE =
  "Revit, AutoCAD, SketchUp, Archicad and Tekla Structures: draw and change things directly in the model or drawing that is open, with that program's tools (for AutoCAD: add_entities, update_entities, create_layout, add_viewport, …). Never create DXF, DWG, RVT, SKP or PLN files to draw (no ezdxf or similar libraries), and never open such files in AutoCAD, Revit, SketchUp, Archicad or Tekla for that: it crashes the program and makes the drawing lag. If a tool you need is missing, say so and ask the user instead of working around it with files.";

/**
 * Tool servers that act on an open host program: the add-ins' own servers (revit, autocad) and the
 * catalogue's T3Lab bridges. Tool ids are `<server>__<tool>`; a run with any of them gets HOST_DRAWING_RULE.
 */
export const HOST_DRAWING_SERVERS = ["revit", "autocad", "t3lab-revit-mcp", "t3lab-autocad", "t3lab-sketchup", "t3lab-archicad", "t3lab-tekla", "t3lab-lite"] as const;

/** Whether a tool id (`<server>__<tool>`) belongs to a server that acts on an open host program. */
export function isHostDrawingTool(toolId: string): boolean {
  const i = toolId.indexOf("__");
  return i > 0 && (HOST_DRAWING_SERVERS as readonly string[]).includes(toolId.slice(0, i));
}

/**
 * The note an agent gets instead of every tool schema. Paste it into CLAUDE.md,
 * AGENTS.md or GEMINI.md. The agent asks for details only when it needs them.
 */
export const AGENT_CLI_GUIDE = `## T3Lab Harness tools (CLI)
Use the \`t3lab\` command for project files, BIM and PDF tools. Do not guess tool names.
- \`t3lab tools\` lists tools: name, access (read / ASKS), short summary.
- \`t3lab help <tool>\` shows its arguments (* = required).
- \`t3lab call <tool> key=value ...\` runs it. Values are JSON when valid (5, true, ["a"]), else text.
  For long or nested input: \`t3lab call <tool> --input -\` and pipe JSON on stdin.
- Add \`--json\` for JSON output. Output is cut at 4000 characters; continue with \`--offset N\` as the note says, or set \`--max-chars N\`.
- Tools marked ASKS change data: the user approves each call in the T3Lab app. If denied, stop and ask the user.
- Exit codes: 0 ok, 1 tool error or denied, 2 bad usage, 3 Core not reachable.
- ${HOST_DRAWING_RULE}`;
