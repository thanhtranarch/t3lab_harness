/**
 * What another view hands to Today: a zone filter (the zone map's cell, BA11) or a card to open.
 * Today takes it when it opens, or at once when it is already open. Pure module state; no Core call.
 */
let pending: string | undefined;
const listeners = new Set<(zone: string) => void>();

/** Asks Today to show this zone (a zone id, or "unsorted"). */
export function focusTodayZone(zone: string): void {
  if (listeners.size) for (const l of listeners) l(zone);
  else pending = zone;
}

/** The zone asked for before Today opened, once. */
export function takeTodayZone(): string | undefined {
  const z = pending;
  pending = undefined;
  return z;
}

export function onTodayZone(cb: (zone: string) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The same hand-over for one card (the Inbox's "Open in Today"). */
let pendingCard: string | undefined;
const cardListeners = new Set<(cardId: string) => void>();

export function focusTodayCard(cardId: string): void {
  if (cardListeners.size) for (const l of cardListeners) l(cardId);
  else pendingCard = cardId;
}

/** The card asked for before Today opened, once. */
export function takeTodayCard(): string | undefined {
  const c = pendingCard;
  pendingCard = undefined;
  return c;
}

export function onTodayCard(cb: (cardId: string) => void): () => void {
  cardListeners.add(cb);
  return () => cardListeners.delete(cb);
}
