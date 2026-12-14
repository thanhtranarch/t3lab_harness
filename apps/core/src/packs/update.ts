/**
 * Pack updates without an app release (card BK20). A feed (`t3lab.packfeed/1`: an https:// address or
 * a full path, e.g. a file in the Team sync folder) lists packs with the SHA-256 of each file. The
 * feed is read like the MCP catalogue: when the app trusts an Ed25519 key, the feed's `.sig` file
 * must verify (an unsigned or badly signed feed is refused); with no trusted key every downloaded
 * file is still checked against the hash the feed gives, and the page says "hash-checked only".
 *
 * Check reads the feed and compares versions. Apply (a click, or the IT policy's "auto") downloads the
 * files into <updates>/.staging, checks every hash, the manifest (same id and version as the feed) and
 * that the rule files parse, then swaps: the installed update moves to <updates>/.previous/<id>,
 * the new one takes its place. Rollback swaps them back. A failed download or check leaves what was
 * installed as it was. Nothing here runs a file.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep, win32 } from "node:path";
import type { KeyObject } from "node:crypto";
import { KNOWLEDGE_PACK_FILE, PackFeedSchema, comparePackVersions, parseKnowledgePackManifest, parseRulePack, type PackFeed, type PackUpdateOffer } from "@t3lab/protocol";
import { CATALOG_PUBLIC_KEYS, publicKeyFrom, sha256, verifyCatalog } from "../tools/catalogSign.js";
import { PackError } from "./publish.js";

const MAX_FEED_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export interface UpdaterOptions {
  /** <data>/pack-updates: one folder per updated pack. */
  dir: string;
  /** The version a pack has without any update (built-in, Team sync). */
  baseVersion?: (id: string) => string | undefined;
  /** Keys the feed's signature must verify with, when there are any. */
  trustedKeys?: readonly KeyObject[];
  fetch?: typeof fetch;
}

export interface FeedRead {
  feed: PackFeed;
  signed: boolean;
  /** Where the feed was read from, to resolve relative file addresses. */
  from: string;
}

const isUrl = (s: string) => /^https?:\/\//i.test(s);
const isPath = (s: string) => isAbsolute(s) || win32.isAbsolute(s);

export class PackUpdater {
  constructor(private readonly o: UpdaterOptions) {}

  private get keys(): readonly KeyObject[] {
    return this.o.trustedKeys ?? CATALOG_PUBLIC_KEYS.map(publicKeyFrom);
  }

  private async fetchBytes(where: string, limit: number): Promise<Buffer> {
    if (isUrl(where)) {
      const f = this.o.fetch ?? fetch;
      const res = await f(where, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
      if (!res.ok) throw new PackError("bad_request", `${where}: HTTP ${res.status}.`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > limit) throw new PackError("bad_request", `${where}: too big.`);
      return buf;
    }
    if (!isPath(where)) throw new PackError("bad_request", "The feed is an https:// address or a full path.");
    if (!existsSync(where)) throw new PackError("not_found", `${where}: not found.`);
    const buf = readFileSync(where);
    if (buf.length > limit) throw new PackError("bad_request", `${where}: too big.`);
    return buf;
  }

  /** Reads and checks the feed (signature when keys are trusted, then its shape). */
  async readFeed(where: string): Promise<FeedRead> {
    if (!where.trim()) throw new PackError("bad_request", "No update feed is set.");
    if (isUrl(where) && !/^https:\/\//i.test(where) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(where)) {
      throw new PackError("bad_request", "An update feed on the Internet must use https://.");
    }
    let data: Buffer;
    try {
      data = await this.fetchBytes(where, MAX_FEED_BYTES);
    } catch (err) {
      if (err instanceof PackError) throw err;
      throw new PackError("bad_request", `${where}: ${err instanceof Error ? err.message : String(err)}`);
    }
    let signed = false;
    if (this.keys.length) {
      let sig: string;
      try {
        sig = (await this.fetchBytes(`${where}.sig`, 4096)).toString("utf8");
      } catch {
        throw new PackError("bad_request", "The feed is not signed (no .sig file), and this app only trusts signed feeds.");
      }
      if (!verifyCatalog(data, sig, this.keys)) throw new PackError("bad_request", "The feed's signature does not verify with a key this app trusts.");
      signed = true;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(data.toString("utf8").replace(/^﻿/, ""));
    } catch {
      throw new PackError("bad_request", "The feed is not valid JSON.");
    }
    const f = PackFeedSchema.safeParse(raw);
    if (!f.success) throw new PackError("bad_request", `The feed is not a ${"t3lab.packfeed/1"} file: ${f.error.issues[0]?.message ?? "invalid"}.`);
    return { feed: f.data, signed, from: where };
  }

  /** The version installed now: an applied update, else what the app and the team folder have. */
  installed(id: string): string | undefined {
    return this.versionAt(join(this.o.dir, id)) ?? this.o.baseVersion?.(id);
  }

  private versionAt(dir: string): string | undefined {
    try {
      const m = parseKnowledgePackManifest(JSON.parse(readFileSync(join(dir, KNOWLEDGE_PACK_FILE), "utf8").replace(/^﻿/, "")));
      return m.ok ? m.manifest.version : undefined;
    } catch {
      return undefined;
    }
  }

  /** Packs in the feed that are newer than what is installed (or not installed). */
  offers(read: FeedRead): PackUpdateOffer[] {
    const out: PackUpdateOffer[] = [];
    for (const p of read.feed.packs) {
      const cur = this.installed(p.id);
      if (cur && comparePackVersions(p.version, cur) <= 0) continue;
      out.push({ id: p.id, title: p.title ?? p.id, ...(cur ? { current: cur } : {}), available: p.version, ...(p.licence ? { licence: p.licence } : {}), files: p.files.length });
    }
    return out;
  }

  /** Downloads, verifies and swaps in one pack. Returns the installed version. */
  async apply(read: FeedRead, id: string): Promise<string> {
    const p = read.feed.packs.find((x) => x.id === id);
    if (!p) throw new PackError("not_found", `The feed has no pack "${id}".`);
    const cur = this.installed(id);
    if (cur && comparePackVersions(p.version, cur) <= 0) throw new PackError("bad_request", `${id} ${cur} is installed already.`);
    if (!p.files.some((f) => f.path === KNOWLEDGE_PACK_FILE)) throw new PackError("bad_request", `The feed lists no ${KNOWLEDGE_PACK_FILE} for ${id}.`);
    const staging = join(this.o.dir, ".staging", `${id}-${p.version}`);
    rmSync(staging, { recursive: true, force: true });
    try {
      const base = resolve(staging);
      for (const f of p.files) {
        const to = resolve(base, f.path);
        if (!to.startsWith(base + sep)) throw new PackError("bad_request", `${f.path}: outside the pack folder.`);
        const where = f.url ? (isUrl(f.url) || isPath(f.url) ? f.url : relative(read.from, f.url)) : relative(read.from, `${id}/${p.version}/${f.path}`);
        let buf: Buffer;
        try {
          buf = await this.fetchBytes(where, MAX_FILE_BYTES);
        } catch (err) {
          if (err instanceof PackError) throw err;
          throw new PackError("bad_request", `${f.path}: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (sha256(buf) !== f.sha256.toLowerCase()) throw new PackError("bad_request", `${f.path}: the file does not match the feed's SHA-256. Nothing was installed.`);
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, buf);
      }
      const m = parseKnowledgePackManifest(JSON.parse(readFileSync(join(staging, KNOWLEDGE_PACK_FILE), "utf8").replace(/^﻿/, "")));
      if (!m.ok) throw new PackError("bad_request", `${KNOWLEDGE_PACK_FILE}: ${m.errors[0]}`);
      if (m.manifest.id !== id || m.manifest.version !== p.version) throw new PackError("bad_request", `${KNOWLEDGE_PACK_FILE} says ${m.manifest.id} ${m.manifest.version}, the feed says ${id} ${p.version}.`);
      for (const rel of m.manifest.rules) {
        const abs = resolve(base, rel);
        if (!abs.startsWith(base + sep) || !existsSync(abs)) throw new PackError("bad_request", `${rel}: not in the pack's files.`);
        const r = parseRulePack(JSON.parse(readFileSync(abs, "utf8").replace(/^﻿/, "")));
        if (!r.ok) throw new PackError("bad_request", `${rel}: ${r.errors[0]}`);
      }
      // Swap: the installed update becomes the one to roll back to.
      const live = join(this.o.dir, id);
      const prev = join(this.o.dir, ".previous", id);
      if (existsSync(live)) {
        rmSync(prev, { recursive: true, force: true });
        mkdirSync(dirname(prev), { recursive: true });
        renameSync(live, prev);
      }
      mkdirSync(this.o.dir, { recursive: true });
      renameSync(staging, live);
      return p.version;
    } catch (err) {
      rmSync(staging, { recursive: true, force: true });
      throw err;
    }
  }

  /** The versions that can be rolled back to. */
  rollbackVersions(): { id: string; version: string }[] {
    const root = join(this.o.dir, ".previous");
    const out: { id: string; version: string }[] = [];
    for (const name of safeList(root)) {
      const v = this.versionAt(join(root, name));
      if (v) out.push({ id: name, version: v });
    }
    // A first update over the shipped or team version: going back removes the update.
    for (const name of safeList(this.o.dir)) {
      const base = this.o.baseVersion?.(name);
      if (base && !out.some((x) => x.id === name) && this.versionAt(join(this.o.dir, name))) out.push({ id: name, version: base });
    }
    return out;
  }

  /** Back to the previous version: the one now installed moves aside so a second rollback goes forward again. */
  rollback(id: string): string {
    const prev = join(this.o.dir, ".previous", id);
    const live = join(this.o.dir, id);
    const v = this.versionAt(prev);
    if (!v && existsSync(live) && this.o.baseVersion?.(id)) {
      // Nothing earlier was updated: put the shipped version back by moving the update aside.
      mkdirSync(dirname(prev), { recursive: true });
      renameSync(live, prev);
      return this.o.baseVersion(id)!;
    }
    if (!v) throw new PackError("not_found", `There is no earlier version of ${id} to go back to.`);
    const swap = join(this.o.dir, ".previous", `.swap-${id}`);
    rmSync(swap, { recursive: true, force: true });
    if (existsSync(live)) renameSync(live, swap);
    renameSync(prev, live);
    if (existsSync(swap)) renameSync(swap, prev);
    return v;
  }
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith("."));
  } catch {
    return [];
  }
}

/** A file's address from the feed's: next to it for a path, a URL resolved against it for an address. */
function relative(feedFrom: string, rel: string): string {
  if (isUrl(feedFrom)) return new URL(rel, feedFrom).toString();
  return join(dirname(feedFrom), ...rel.split("/"));
}
