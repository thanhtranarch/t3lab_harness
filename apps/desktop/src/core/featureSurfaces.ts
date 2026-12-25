/**
 * What OFF hides (roadmap/al-tasks-assistant-switches.md AL.3.3 point 1): the rail, Go to, slash
 * commands, Settings and Connections sections and the phone's tabs ask here, from the Core's
 * `features.get`. While the Core has not answered, everything shows as before.
 * No messages here: the start-up code reads this file (the card is views/FeatureGate.tsx).
 */
import { featureById, type Feature, type FeatureRow } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import type { CoreClient } from "./client";

/** Still switched in this browser (Labs, artifact scripts) until FT09: the Core's row hides nothing. */
const KEPT_IN_BROWSER: ReadonlySet<string> = new Set(["artifactScripts", "a2a", "groupChat", "router", "vectorMap"]);

export interface HiddenSurfaces {
  /** Each hidden thing, with the row of the feature that hides it (why it is off). */
  views: ReadonlyMap<string, FeatureRow>;
  settings: ReadonlyMap<string, FeatureRow>;
  panels: ReadonlyMap<string, FeatureRow>;
  commands: ReadonlySet<string>;
}

export function hiddenSurfaces(rows: readonly FeatureRow[] | undefined): HiddenSurfaces {
  const views = new Map<string, FeatureRow>();
  const settings = new Map<string, FeatureRow>();
  const panels = new Map<string, FeatureRow>();
  const commands = new Set<string>();
  for (const r of rows ?? []) {
    if (r.on || KEPT_IN_BROWSER.has(r.id)) continue;
    const f: Feature | undefined = featureById(r.id);
    if (!f) continue;
    for (const v of f.views) views.set(v, r);
    for (const c of f.commands) commands.add(c);
    // A feature with its own setting keeps its section: it is set up, turned on and emptied there.
    if (f.store === "own") continue;
    for (const s of f.settings) settings.set(s, r);
    for (const p of f.panels) panels.set(p, r);
  }
  return { views, settings, panels, commands };
}

/**
 * The switches for a component above the Core context (the app shell and the phone). `again` changes
 * when it should ask once more (a new connection, another tab: a paired device gets no push).
 */
export function useFeatureRows(client: CoreClient | null, again?: unknown): readonly FeatureRow[] | undefined {
  const [rows, setRows] = useState<readonly FeatureRow[]>();
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.call("features.get", {}).then((s) => live && Array.isArray(s?.features) && setRows(s.features), () => {});
    const off = client.onFeatures?.((s) => setRows(s.features));
    return () => {
      live = false;
      off?.();
    };
  }, [client, again]);
  return rows;
}
