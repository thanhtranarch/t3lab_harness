/**
 * The real tool schemas the BIM eval items may offer (evals/bim): the pinned Revit add-in snapshot,
 * the drawings tools and the artifact tools (family form, BH09). Nothing is connected or run: an
 * eval only scores the first tool call.
 */
import type { ToolSpec } from "@t3lab/protocol";
import { DrawingIndex } from "../drawings/index.js";
import { pinnedSnapshotServer } from "../hosts/snapshot.js";
import { ARTIFACT_TOOL_DEFS } from "../tools/artifacts.js";
import { DrawingsServer } from "../tools/drawings.js";
import { ToolHost } from "../tools/host.js";
import type { ToolOutput, ToolServer } from "../tools/types.js";

/** The artifact tools as schemas only: a call fails (the eval never runs one). */
function artifactSchemas(): ToolServer {
  return {
    id: "artifacts",
    label: "Artifacts",
    kind: "builtin",
    start: async () => {},
    stop: async () => {},
    info: () => ({ id: "artifacts", label: "Artifacts", kind: "builtin", status: "ready", detail: "eval schemas", toolCount: ARTIFACT_TOOL_DEFS.length }),
    listTools: () => ARTIFACT_TOOL_DEFS,
    call: async (): Promise<ToolOutput> => ({ text: "Not run in an eval.", isError: true }),
  };
}

export function bimToolSpecs(): ToolSpec[] {
  const host = new ToolHost();
  host.add(pinnedSnapshotServer("revit"));
  host.add(new DrawingsServer(new DrawingIndex()));
  host.add(artifactSchemas());
  return host.specs();
}
