/**
 * The status of the user's team chats (agent teams, N02d). One subscription for the whole app:
 * `teamChat.status` is asked once per connection, after which the Core pushes `{ type: "team", status }`
 * on every change. Every view reads this store (the team bar, the member chats' header, the `@` menu).
 */
import type { BusEvent, TeamChatStatus, TeamMemberStatus } from "@t3lab/protocol";
import { useSyncExternalStore } from "react";
import type { CoreClient } from "./client";
import { useCore } from "./useCore";

/** The Core sends at most this many team chats (NP.1.1). */
export const MAX_TEAM_STATUS = 100;

/** The part of the client the store needs (tests pass a fake). */
export type TeamStatusSource = Pick<CoreClient, "call"> & Partial<Pick<CoreClient, "onTeam" | "onState" | "onEvent">>;

/** Newest first; the same chat only once. */
const sorted = (list: TeamChatStatus[]): TeamChatStatus[] =>
  [...list].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)).slice(0, MAX_TEAM_STATUS);

/** The list after one push: the chat's row replaced (or added), newest first. */
export function applyTeamStatus(list: readonly TeamChatStatus[], status: TeamChatStatus): TeamChatStatus[] {
  return sorted([...list.filter((s) => s.conversationId !== status.conversationId), status]);
}

/** The list without a chat (it left its team). */
export const removeTeamStatus = (list: readonly TeamChatStatus[], conversationId: string): TeamChatStatus[] => list.filter((s) => s.conversationId !== conversationId);

export class TeamStatusStore {
  private list: TeamChatStatus[] = [];
  private readonly listeners = new Set<() => void>();
  private started = false;

  constructor(private readonly core: TeamStatusSource) {}

  /** The list now; a new array each time it changes. */
  snapshot = (): TeamChatStatus[] => this.list;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    this.start();
    return () => this.listeners.delete(cb);
  };

  private set(next: TeamChatStatus[]): void {
    this.list = next;
    for (const cb of [...this.listeners]) cb();
  }

  /** Subscribes once: the push handler, a new request after each reconnect, and the team events of open chats. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.core.onTeam?.((s) => this.set(applyTeamStatus(this.list, s)));
    // A new socket has no subscription: ask again, and the Core pushes again.
    this.core.onState?.((s) => s === "open" && void this.load());
    // A chat that left its team has no status any more; one that joined is read once.
    this.core.onEvent?.((e: BusEvent) => {
      if (e.type === "team.detached") this.set(removeTeamStatus(this.list, e.conversationId));
      else if (e.type === "team.attached") void this.loadOne(e.conversationId);
    });
    void this.load();
  }

  /** Reads the whole list. A Core without team chats answers an error: the list stays empty. */
  async load(): Promise<void> {
    try {
      const all = await this.core.call("teamChat.status", {});
      // A push that arrived while the answer was on its way is newer for its chat.
      const pushed = new Map(this.list.map((s) => [s.conversationId, s]));
      this.set(sorted(all.map((s) => { const p = pushed.get(s.conversationId); return p && p.updatedAt > s.updatedAt ? p : s; })));
    } catch {
      /* no team chats on this Core */
    }
  }

  private async loadOne(conversationId: string): Promise<void> {
    try {
      const [s] = await this.core.call("teamChat.status", { conversationId });
      if (s) this.set(applyTeamStatus(this.list, s));
    } catch {
      /* the next push brings it */
    }
  }
}

const stores = new WeakMap<object, TeamStatusStore>();
/** The one store of a connection. */
export function teamStatusStoreFor(core: TeamStatusSource): TeamStatusStore {
  let s = stores.get(core);
  if (!s) stores.set(core, (s = new TeamStatusStore(core)));
  return s;
}

/** Every team chat's status, newest first; updates live. */
export function useTeamStatus(): TeamChatStatus[] {
  const store = teamStatusStoreFor(useCore());
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

/** One chat's status: the chat's own team bar, or the lead chat of a member's chat. */
export function useTeamChatStatus(conversationId: string | undefined): TeamChatStatus | undefined {
  const all = useTeamStatus();
  return conversationId ? all.find((s) => s.conversationId === conversationId) : undefined;
}

/** The member a chat belongs to, found in the status of its team chat (for the header of a member's chat). */
export function memberOf(status: TeamChatStatus | undefined, agentId: string): TeamMemberStatus | undefined {
  return status?.members.find((m) => m.agentId === agentId);
}

/** The state that blocks a lead change: the lead is working or waits for the user. */
export const leadIsBusy = (s: Pick<TeamChatStatus, "state">): boolean => s.state === "running" || s.state === "waiting_user";
