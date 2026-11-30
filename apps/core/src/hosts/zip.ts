/**
 * Checks and extracts an add-in release zip (hosts/install.ts). Nothing is written before every
 * entry passed: no absolute path, drive letter, ".." segment or backslash in a name, no symbolic
 * link, no ZIP64, only stored / deflate, a cap on entries and on the unpacked size, and the files
 * the release must have. Extraction only writes inside the target folder.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

export interface ZipLimits {
  maxEntries: number;
  maxUnpackedBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 5000, maxUnpackedBytes: 256 * 1024 * 1024 };

interface Entry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
  dir: boolean;
}

export class ZipCheckError extends Error {}

/** Why a name is not safe to extract, or undefined. */
export function unsafeName(name: string): string | undefined {
  if (!name) return "an empty name";
  if (name.includes("\\")) return "a backslash";
  if (name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return "an absolute path";
  if (name.includes("\0")) return "a NUL character";
  if (name.split("/").some((p) => p === "..")) return "a '..' segment";
  return undefined;
}

/** Reads the central directory and checks every entry; throws ZipCheckError. */
export function checkZip(buf: Buffer, required: readonly string[], limits: ZipLimits = DEFAULT_ZIP_LIMITS): Entry[] {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipCheckError("The download is not a zip file.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new ZipCheckError("ZIP64 archives are not accepted.");
  if (count > limits.maxEntries) throw new ZipCheckError(`The zip has ${count} entries, more than ${limits.maxEntries}.`);
  const out: Entry[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipCheckError("The zip directory is damaged.");
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const madeBy = buf.readUInt16LE(p + 4) >> 8;
    const external = buf.readUInt32LE(p + 38);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const e: Entry = {
      name,
      method: buf.readUInt16LE(p + 10),
      crc: buf.readUInt32LE(p + 16),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
      dir: name.endsWith("/"),
    };
    p += 46 + nameLen + extraLen + commentLen;
    const bad = unsafeName(name);
    if (bad) throw new ZipCheckError(`Refused: the entry "${name}" has ${bad}.`);
    // Unix host (3): file type in the high bits of the external attributes.
    if (madeBy === 3 && ((external >>> 16) & 0o170000) === 0o120000) throw new ZipCheckError(`Refused: "${name}" is a symbolic link.`);
    if (!e.dir && e.method !== 0 && e.method !== 8) throw new ZipCheckError(`Unsupported compression ${e.method} in "${name}".`);
    total += e.size;
    if (total > limits.maxUnpackedBytes) throw new ZipCheckError(`The zip unpacks to more than ${Math.round(limits.maxUnpackedBytes / 1048576)} MB.`);
    out.push(e);
  }
  const names = new Set(out.map((e) => e.name));
  const missing = required.filter((r) => !names.has(r));
  if (missing.length) throw new ZipCheckError(`The release is missing ${missing.join(", ")}: it is not the expected add-in package.`);
  return out;
}

/** One entry's bytes, checked against its CRC-32. */
export function readEntry(buf: Buffer, e: Entry): Buffer {
  if (buf.readUInt32LE(e.offset) !== 0x04034b50) throw new ZipCheckError(`Damaged zip entry: ${e.name}`);
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const raw = buf.subarray(start, start + e.compressedSize);
  const data = e.method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) });
  if (data.length !== e.size || (crc32(data) >>> 0) !== e.crc >>> 0) throw new ZipCheckError(`The entry ${e.name} does not match its checksum.`);
  return data;
}

/** Reads one file of a checked zip by name. */
export function readZipFile(buf: Buffer, entries: readonly Entry[], name: string): Buffer | undefined {
  const e = entries.find((x) => x.name === name);
  return e ? readEntry(buf, e) : undefined;
}

/** Extracts a checked zip into `dir` (created). Every path is resolved and must stay inside `dir`. */
export function extractZip(buf: Buffer, entries: readonly Entry[], dir: string): number {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  let files = 0;
  for (const e of entries) {
    const target = resolve(join(root, ...e.name.split("/").filter(Boolean)));
    if (target !== root && !target.startsWith(root + sep)) throw new ZipCheckError(`Refused: "${e.name}" would land outside the folder.`);
    if (e.dir) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(target, readEntry(buf, e));
    files++;
  }
  return files;
}
