import type { CoreClient } from "./client";
import { readCacheFor } from "./coreData";
import { FEATURES_READ, useLabs } from "./labs";

/**
 * Settings → Artifacts: "Run scripts in HTML artifacts" (decision QA7). Off by default: a page
 * with scripts can send data out over WebRTC, which CSP cannot stop; the frame's guard is best
 * effort only. The switch is the Core's `artifactScripts` feature (FT09).
 */
export async function saveArtifactScripts(core: Pick<CoreClient, "call">, on: boolean): Promise<void> {
  readCacheFor(core).setKey(FEATURES_READ, await core.call("features.set", { id: "artifactScripts", on }));
}

/** The switch's value; off until the Core has answered. */
export const useArtifactScripts = (): boolean => useLabs("artifactScripts");
