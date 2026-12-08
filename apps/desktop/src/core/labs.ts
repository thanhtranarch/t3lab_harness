/**
 * Settings → Labs (roadmap B.4.3, T31): one per-PC switch, "Show advanced agent features". When it
 * is off, the screens that do not serve BIM work are hidden: A2A remote agents and "Publish agents"
 * (Connections → Agents), the `/group` command (group chat), the Router tab (Improve) and the
 * vector map with its query probe (Knowledge). Nothing is deleted and every RPC still works: a
 * group chat that runs, a published agent and a saved routing table go on working while hidden.
 *
 * Off for a new install. An install that already used one of these features gets it on: the first
 * start of this version looks for remote agents, published agents, a routing table and group chats
 * and keeps the answer, so the check runs once. Like the theme, the choice lives in localStorage.
 */
import { useSyncExternalStore } from "react";
import type { CoreClient } from "./client";

export const LABS_KEY = "t3.labs";
const EVENT = "t3:labs";

/** The saved choice; `undefined` until the first check (or the user) decided. */
export function loadLabs(): boolean | undefined {
  try {
    const v = localStorage.getItem(LABS_KEY);
    return v === "on" ? true : v === "off" ? false : undefined;
  } catch {
    return undefined;
  }
}

export function setLabs(on: boolean): void {
  try {
    localStorage.setItem(LABS_KEY, on ? "on" : "off");
    blocked = undefined;
  } catch {
    // Storage blocked: the choice lasts until the window closes.
    blocked = on;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT));
}

/** The choice when storage is blocked. */
let blocked: boolean | undefined;
const current = () => loadLabs() ?? blocked ?? false;

function subscribe(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === LABS_KEY) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether the Labs screens show; re-renders when the switch changes (in any window of this PC). */
export function useLabs(): boolean {
  // The app renders in the browser only; static renders (tests) read the same saved choice.
  return useSyncExternalStore(subscribe, current, current);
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

/**
 * The first start of this version: decides the default once. On when anything was used; off when
 * every question was answered and nothing was; undecided (asked again at the next start) otherwise.
 * A choice already saved is never changed.
 */
export async function settleLabs(core: Caller): Promise<boolean | undefined> {
  const saved = loadLabs();
  if (saved !== undefined) return saved;
  const { usage, failed } = await detectLabsUsage(core);
  if (loadLabs() !== undefined) return loadLabs();
  if (usedLabs(usage)) return (setLabs(true), true);
  if (!failed.length) return (setLabs(false), false);
  return undefined;
}
