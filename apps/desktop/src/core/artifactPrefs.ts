import { useSyncExternalStore } from "react";

/**
 * Settings → Artifacts: "Run scripts in HTML artifacts" (decision QA7). Off by default: a page
 * with scripts can send data out over WebRTC, which CSP cannot stop; the frame's guard is best
 * effort only. A per-PC view setting, kept in localStorage; blocked storage means off.
 */
const KEY = "t3.artifactScripts";
const listeners = new Set<() => void>();

export function loadArtifactScripts(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

export function saveArtifactScripts(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: stays off after a restart */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** The switch's value, updated when Settings changes it. */
export const useArtifactScripts = (): boolean => useSyncExternalStore(subscribe, loadArtifactScripts, loadArtifactScripts);
