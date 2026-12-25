/**
 * The Labs features (roadmap/al-tasks-assistant-switches.md FT09): A2A agents, group chat, the
 * agent router and the vector map. Each has its own switch in Settings → Features, held by the Core
 * and off by default. This file reads a switch for the screens, and moves the two switches an older
 * version kept in this browser (Labs, artifact scripts) into the Core.
 */
import type { FeatureId, FeaturesState } from "@t3lab/protocol";
import { useCallback, useContext, useEffect, useSyncExternalStore } from "react";
import type { CoreClient } from "./client";
import { readCacheFor, readKey } from "./coreData";
import { CoreContext } from "./useCore";

export const LABS_KEY = "t3.labs";
export const SCRIPTS_KEY = "t3.artifactScripts";
export const LABS_FEATURES = ["a2a", "groupChat", "router", "vectorMap"] as const;
export const FEATURES_READ = readKey("features.get", {});

/**
 * Whether a function that is off by default is on; off until the Core has answered. Works without a
 * Core (a panel rendered on its own): off.
 */
export function useLabs(id: FeatureId): boolean {
  const core = useContext(CoreContext);
  const cache = core ? readCacheFor(core) : undefined;
  const subscribe = useCallback((cb: () => void) => (cache ? cache.subscribe(FEATURES_READ, cb) : () => {}), [cache]);
  const snapshot = () => cache?.peekKey(FEATURES_READ) as FeaturesState | undefined;
  const data = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (!core || !cache) return;
    void cache.fetch("features.get", {}).catch(() => {});
    return core.onFeatures?.((s) => cache.setKey(FEATURES_READ, s));
  }, [core, cache]);
  return data?.features?.find((r) => r.id === id)?.on ?? false;
}

/** What an install already has of the Labs features. */
export interface LabsUsage {
  /** Remote (A2A) agents added in Connections → Agents. */
  remoteAgents: number;
  /** Agents published over A2A, or the publish switch turned on. */
  published: number;
  /** Routes (or a fallback) in the agent router's table. */
  routes: number;
  /** Chats that ran a group chat. */
  groupChats: number;
}

export const usedLabs = (u: Partial<LabsUsage>): boolean => Object.values(u).some((n) => (n ?? 0) > 0);

/**
 * A group chat posts "Group chat of N agents, moderated by …: task" as the user message, and a new
 * chat takes the first words of it as its title. The title is the one sign of a group chat the
 * Core keeps in a list, so this is what the first check looks for.
 */
export const isGroupChatTitle = (title: string): boolean => /^Group chat of \d+ agents\b/.test(title);

type Caller = Pick<CoreClient, "call">;

/**
 * Looks at what this install already has. A question the Core could not answer is left out of the
 * result and named in `failed`, so a Core that is still starting does not count as "nothing used".
 */
export async function detectLabsUsage(core: Caller): Promise<{ usage: Partial<LabsUsage>; failed: (keyof LabsUsage)[] }> {
  const usage: Partial<LabsUsage> = {};
  const failed: (keyof LabsUsage)[] = [];
  const ask = async (key: keyof LabsUsage, f: () => Promise<number>) => {
    try {
      usage[key] = await f();
    } catch {
      failed.push(key);
    }
  };
  await Promise.all([
    ask("remoteAgents", async () => (await core.call("agents.list", {})).filter((a) => a.kind === "remote").length),
    ask("published", async () => {
      const s = (await core.call("a2aPublish.status", {})).settings;
      return s.agents.length + (s.enabled ? 1 : 0);
    }),
    ask("routes", async () => {
      const { table } = await core.call("routing.get", {});
      return Object.keys(table.routes).length + (table.fallback ? 1 : 0);
    }),
    ask("groupChats", async () => (await core.call("conversation.list", {})).filter((c) => isGroupChatTitle(c.title)).length),
  ]);
  return { usage, failed };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was read from it either.
  }
}

/**
 * Run at each start; does something only until the Core holds the switches. A choice saved in this
 * browser is written through features.set and its key removed. Without one, an install that already
 * used a Labs feature gets all four on, and one that used none keeps them off. A switch the Core
 * already has wins. A locked switch, or a Core that fails, leaves the key for the next start.
 */
export async function settleLabs(core: Caller): Promise<void> {
  const labs = read(LABS_KEY);
  const scripts = read(SCRIPTS_KEY);
  const { features } = await core.call("features.get", {});
  const row = (id: FeatureId) => features.find((r) => r.id === id);
  const undecided = (id: FeatureId) => row(id) !== undefined && row(id)!.user === undefined;

  /** True when no switch of the list is left to write. */
  const write = async (ids: readonly FeatureId[], on: boolean): Promise<boolean> => {
    let done = true;
    for (const id of ids.filter(undecided)) {
      if (row(id)!.lockedBy) done = false;
      else readCacheFor(core).setKey(FEATURES_READ, await core.call("features.set", { id, on }));
    }
    return done;
  };

  if (scripts !== null && (await write(scripts === "on" ? ["artifactScripts"] : [], true))) forget(SCRIPTS_KEY);

  if (labs !== null) {
    if (await write(LABS_FEATURES, labs === "on")) forget(LABS_KEY);
  } else if (LABS_FEATURES.some(undecided)) {
    const { usage, failed } = await detectLabsUsage(core);
    if (usedLabs(usage)) await write(LABS_FEATURES, true);
    else if (!failed.length) await write(LABS_FEATURES, false);
  }
}
