/**
 * A zone filter another view hands to Today (the zone map's cell, BA11): Today takes it when it
 * opens, or at once when it is already open. Pure module state; no Core call.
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
