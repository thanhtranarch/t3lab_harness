/**
 * Today's order for the Core (roadmap/ab-bim-assistant.md AB.7, card BA07): the named rank parts of
 * @t3lab/assistant-core with the project's zones (milestones) and the user's local date. Every card
 * gets `rank` and `rankWhy` ("Due Thursday · Blocks the critical issue … · STR goes first"). No
 * hidden score: the parts and points are assistant-core's RANK_POINTS.
 */
import { rankCards, type Card, type RankContext, type Subscription, type ZoneIndex } from "@t3lab/assistant-core";

/** The local calendar date `YYYY-MM-DD` of a moment (the PC's time zone). */
export function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface TodayOptions {
  now: Date;
  zones?: ZoneIndex;
  subscription?: Subscription;
  /** Discipline order per zone; default STR → ARC → MEP → fit-out. */
  dependencyOrder?: readonly string[];
  /** The local date; default the PC's date of `now`. */
  today?: string;
}

/** Cards of one project in Today's order: open first, pinned, manual order, then the rank. */
export function rankToday<C extends Card>(cards: readonly C[], o: TodayOptions): C[] {
  const ctx: RankContext = { now: o.now.toISOString(), today: o.today ?? localDate(o.now) };
  if (o.zones) ctx.zones = o.zones;
  if (o.subscription) ctx.subscription = o.subscription;
  if (o.dependencyOrder) ctx.dependencyOrder = o.dependencyOrder;
  return rankCards(cards, ctx);
}
