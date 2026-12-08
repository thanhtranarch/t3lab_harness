/**
 * A zip reader for files from outside (an imported BCF). Nothing is extracted to disk. It checks the
 * sizes the central directory declares, then inflates with an output cap, so a zip bomb stops at
 * the limit. Entry names that could leave their folder are never readable. Encrypted entries,
 * zip64 and unknown methods are refused. Nothing is inflated until `read`.
 */
import { crc32, inflateRawSync } from "node:zlib";

export interface ZipLimits {
  maxEntries: number;
  /** Uncompressed bytes of one entry. */
  maxEntryBytes: number;
  /** Uncompressed bytes of all the entries that are read. */
  maxTotalBytes: number;
}

export class ZipLimitError extends Error {}

/** A normalised entry name, or undefined when it could leave the folder it is read in (`..`, absolute, drive letter, NUL). */
export function safeZipName(raw: string): string | undefined {
  if (!raw || raw.includes("\0")) return undefined;
  const n = raw.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[A-Za-z]:/.test(n)) return undefined;
  const parts = n.split("/").filter((p) => p !== "" && p !== ".");
  if (!parts.length || parts.some((p) => p === "..")) return undefined;
  return parts.join("/");
}

export interface OpenedZip {
  /** Files with safe names. */
  names: string[];
  /** Entries left out because their names were not safe. */
  unsafe: number;
  /** Inflates one entry, checking its size, the total size and its CRC. */
  read(name: string): Buffer;
}

export function openZipSafe(buf: Buffer, limits: ZipLimits): OpenedZip {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > buf.length) throw new ZipLimitError("Not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  if (count === 0xffff) throw new ZipLimitError("Zip64 files are not supported");
  if (count > limits.maxEntries) throw new ZipLimitError(`The zip has more than ${limits.maxEntries} entries`);
  let p = buf.readUInt32LE(eocd + 16);
  const index = new Map<string, { method: number; crc: number; csize: number; size: number; local: number }>();
  let unsafe = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipLimitError("Broken zip directory");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extra + comment;
    if (rawName.endsWith("/")) continue; // a folder
    const name = safeZipName(rawName);
    if (!name) {
      unsafe++;
      continue;
    }
    if (flags & 1) throw new ZipLimitError("Encrypted zip files are not supported");
    if (size === 0xffffffff || csize === 0xffffffff) throw new ZipLimitError("Zip64 files are not supported");
    if (!index.has(name)) index.set(name, { method, crc, csize, size, local });
  }
  let total = 0;
  return {
    names: [...index.keys()],
    unsafe,
    read(name) {
      const e = index.get(name);
      if (!e) throw new ZipLimitError(`No ${name} in the zip`);
      if (e.size > limits.maxEntryBytes) throw new ZipLimitError(`${name} is larger than ${Math.round(limits.maxEntryBytes / 1024 / 1024)} MB`);
      total += e.size;
      if (total > limits.maxTotalBytes) throw new ZipLimitError("The zip is too large when unpacked");
      if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw new ZipLimitError("Broken zip entry");
      const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
      if (start + e.csize > buf.length) throw new ZipLimitError("Broken zip entry");
      const comp = buf.subarray(start, start + e.csize);
      let data: Buffer;
      if (e.method === 0) data = Buffer.from(comp);
      else if (e.method === 8) {
        try {
          data = inflateRawSync(comp, { maxOutputLength: Math.max(1, e.size) });
        } catch {
          throw new ZipLimitError(`${name} could not be unpacked, or is larger than it says`);
        }
      } else throw new ZipLimitError(`Unknown zip method ${e.method}`);
      if (data.length !== e.size || (crc32(data) >>> 0) !== e.crc) throw new ZipLimitError(`${name} is damaged (size or CRC)`);
      return data;
    },
  };
}
