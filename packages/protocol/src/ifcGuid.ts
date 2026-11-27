/**
 * IFC GUIDs (22 characters) for BCF components. Revit's IFC exporter makes an element's IFC GUID
 * from its UniqueId: the UniqueId is "<episode GUID>-<element id as 8 hex digits>"; the export GUID
 * is the episode GUID with its last 8 hex digits XORed with the element id (ExportUtils.GetExportId),
 * written in the IFC base-64 alphabet. When the model has an "IfcGUID" parameter value, the add-in
 * sends that instead and this is not used.
 */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** 32 hex digits (a GUID in text order, dashes allowed) → 22 IFC characters. */
export function compressGuid(hex: string): string {
  const h = hex.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(h)) throw new Error(`Not a GUID: ${hex}`);
  const bytes = Array.from({ length: 16 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  const enc = (v: number, n: number) => Array.from({ length: n }, (_, k) => ALPHABET[(v >> (6 * (n - 1 - k))) & 63]).join("");
  let out = enc(bytes[0]!, 2);
  for (let i = 1; i < 16; i += 3) out += enc((bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!, 4);
  return out;
}

/** 22 IFC characters → 32 hex digits. */
export function expandGuid(ifc: string): string {
  if (!/^[0-3][0-9A-Za-z_$]{21}$/.test(ifc)) throw new Error(`Not an IFC GUID: ${ifc}`);
  const val = (s: string) => [...s].reduce((n, c) => n * 64 + ALPHABET.indexOf(c), 0);
  const bytes = [val(ifc.slice(0, 2))];
  for (let i = 2; i < 22; i += 4) {
    const v = val(ifc.slice(i, i + 4));
    bytes.push((v >> 16) & 255, (v >> 8) & 255, v & 255);
  }
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The IFC GUID Revit's exporter gives an element with this UniqueId, or undefined for another shape. */
export function ifcGuidFromUniqueId(uniqueId: string): string | undefined {
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([0-9a-f]{8})$/i.exec(uniqueId);
  if (!m) return undefined;
  const guid = m[1]!.replace(/-/g, "");
  const last = (parseInt(guid.slice(24), 16) ^ parseInt(m[2]!, 16)) >>> 0;
  return compressGuid(guid.slice(0, 24) + last.toString(16).padStart(8, "0"));
}

/** True for a well-formed IFC GUID (BCF's IfcGuid attribute pattern). */
export const isIfcGuid = (s: string) => /^[0-3][0-9A-Za-z_$]{21}$/.test(s);
