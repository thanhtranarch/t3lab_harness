/**
 * Who stands behind an event a person causes (T25). The Windows user and the PC name are read once,
 * when the Core starts; a paired device is added when the call came with a device token. The result
 * goes into `EventMeta.via`, which is stored on this PC only (see `forDeviceEvent`).
 */
import os from "node:os";
import type { BusEvent, EventVia } from "@t3lab/protocol";

function readHost(): Pick<EventVia, "osUser" | "machine"> {
  const out: Pick<EventVia, "osUser" | "machine"> = {};
  // userInfo() throws when the account has no entry (some service or container accounts).
  try {
    const u = os.userInfo().username;
    if (u) out.osUser = u;
  } catch {
    /* no Windows user to name */
  }
  try {
    const h = os.hostname();
    if (h) out.machine = h;
  } catch {
    /* no PC name */
  }
  return out;
}

const HOST = readHost();

/** The `via` for a person's event: this PC's user and name, plus the paired device when there is one. */
export function viaOf(device?: { id: string; name: string }): EventVia {
  return { ...HOST, ...(device ? { device: { id: device.id, name: device.name } } : {}) };
}

/**
 * An event as a paired device may see it: `osUser` and `machine` are removed (a phone gets what it
 * got before T25; the device's own id and name stay).
 */
export function forDeviceEvent<E extends BusEvent>(e: E): E {
  const via = e.meta?.via;
  if (!via) return e;
  const { osUser: _u, machine: _m, ...rest } = via;
  const { via: _v, ...meta } = e.meta!;
  return { ...e, meta: Object.keys(rest).length ? { ...meta, via: rest } : meta };
}
