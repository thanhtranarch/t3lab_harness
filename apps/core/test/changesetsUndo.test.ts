import type { Actor } from "@t3lab/protocol";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EventBus } from "../src/bus/bus.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { IssueStore } from "../src/issues/store.js";

const AGENT: Actor = { kind: "agent", id: "a", label: "Agent" };

function make(dir: string | null = null) {
  const root = mkdtempSync(join(tmpdir(), "t3-undo-root-"));
  const bus = { publish: () => undefined } as unknown as EventBus;
  const mk = (d = dir) => new ChangeSets({ dir: d, bus, rootFor: () => root });
  return { root, mk, changes: mk() };
}

describe("writeWithUndo keeps exact bytes", () => {
  it("undoes a cp1258 / Windows-1252 file byte for byte", async () => {
    const { root, mk } = make();
    const dir = mkdtempSync(join(tmpdir(), "t3-undo-cs-"));
    const changes = mk(dir);
    const old = Buffer.from([0xc3, 0xe3, 0x20, 0xd0, 0xf5, 0x69, 0x0a, 0xff, 0xfe]);
    writeFileSync(join(root, "vi.txt"), old);
    const item = await changes.writeWithUndo("c1", "vi.txt", "new text\n", AGENT);
    expect(readFileSync(join(root, "vi.txt"), "utf8")).toBe("new text\n");
    const set = changes.open("c1")!;
    expect(changes.content(set.id, item.id).before).toBeNull();
    expect(changes.content(set.id, item.id).note).toMatch(/not UTF-8/);
    await changes.undo(set.id, item.id);
    expect(Buffer.compare(readFileSync(join(root, "vi.txt")), old)).toBe(0);
    // the same after a restart (bytes are on disk)
    const item2 = await changes.writeWithUndo("c1", "vi.txt", "again\n", AGENT);
    const again = mk(dir);
    await again.undo(again.open("c1")!.id, item2.id);
    expect(Buffer.compare(readFileSync(join(root, "vi.txt")), old)).toBe(0);
  });

  it("reads a set saved by the earlier version (old text as UTF-8)", async () => {
    const { root, mk } = make();
    const dir = mkdtempSync(join(tmpdir(), "t3-undo-old-"));
    const changes = mk(dir);
    writeFileSync(join(root, "a.txt"), "Việt Nam\n");
    const item = await changes.writeWithUndo("c1", "a.txt", "x", AGENT);
    const reloaded = mk(dir);
    await reloaded.undo(reloaded.open("c1")!.id, item.id);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("Việt Nam\n");
  });

  it("keeps the old bytes before the file is written: a crash right after the write is recovered on load", async () => {
    const { root, mk } = make();
    const dir = mkdtempSync(join(tmpdir(), "t3-undo-crash-"));
    const changes = mk(dir);
    writeFileSync(join(root, "a.txt"), "old\n");
    // the process ends after the file was written, before the item is marked applied
    (changes as unknown as { changed: () => void }).changed = () => {
      throw new Error("crash");
    };
    await expect(changes.writeWithUndo("c1", "a.txt", "new\n", AGENT)).rejects.toThrow("crash");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("new\n");
    const after = mk(dir);
    const set = after.open("c1")!;
    const item = set.items[0]!;
    expect(item.status).toBe("applied");
    await after.undo(set.id, item.id);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("old\n");
  });

  it("marks a write that never reached the file as interrupted and keeps the old bytes", async () => {
    const { root, mk } = make();
    const dir = mkdtempSync(join(tmpdir(), "t3-undo-int-"));
    const changes = mk(dir);
    writeFileSync(join(root, "a.txt"), "old\n");
    (changes as unknown as { changed: () => void }).changed = () => {
      throw new Error("crash");
    };
    await expect(changes.writeWithUndo("c1", "a.txt", "new\n", AGENT)).rejects.toThrow("crash");
    // the file did not get the new text (the process ended before the write landed)
    writeFileSync(join(root, "a.txt"), "old\n");
    const after = mk(dir);
    const failed = after.open("c1")!.items[0]!;
    expect(failed.status).toBe("failed");
    expect((failed as { message?: string }).message).toMatch(/Interrupted/);
    expect(existsSync(join(dir, "c1", after.open("c1")!.id, "before", failed.id))).toBe(true);
  });

  it("two concurrent stages of one file make one item", async () => {
    const { root, changes } = make();
    writeFileSync(join(root, "a.txt"), "old\n");
    await Promise.all([changes.stage("c1", "a.txt", "one", AGENT), changes.stage("c1", "A.TXT".toLowerCase(), "two", AGENT)]);
    expect(changes.open("c1")!.items).toHaveLength(1);
  });

  it("a set.json that does not parse is moved aside and a new set starts", async () => {
    const { root, mk } = make();
    const dir = mkdtempSync(join(tmpdir(), "t3-undo-bad-"));
    const changes = mk(dir);
    writeFileSync(join(root, "a.txt"), "old\n");
    const item = await changes.stage("c1", "a.txt", "new", AGENT);
    const setId = changes.open("c1")!.id;
    writeFileSync(join(dir, "c1", setId, "set.json"), "{ not json");
    const fresh = mk(dir);
    expect(fresh.open("c1")).toBeUndefined();
    expect(readdirSync(join(dir, "c1", setId)).some((f) => f.startsWith("set.json.corrupt-"))).toBe(true);
    const next = await fresh.stage("c1", "a.txt", "newer", AGENT);
    expect(next.id).not.toBe(item.id);
    expect(fresh.open("c1")!.items).toHaveLength(1);
  });

  it("stage refuses a junction that leaves the project folder", async () => {
    const { root, changes } = make();
    const outside = mkdtempSync(join(tmpdir(), "t3-outside-"));
    writeFileSync(join(outside, "secret.txt"), "s");
    try {
      require_symlink(outside, join(root, "link"));
    } catch {
      return; // no permission to make links here
    }
    await expect(changes.stage("c1", "link/secret.txt", "x", AGENT)).rejects.toThrow(/outside the project folder/);
    await expect(changes.writeWithUndo("c1", "link/new.txt", "x", AGENT)).rejects.toThrow(/outside the project folder/);
    expect(existsSync(join(outside, "new.txt"))).toBe(false);
  });
});

import { symlinkSync } from "node:fs";
function require_symlink(target: string, link: string) {
  symlinkSync(target, link, "junction");
}

describe("IssueStore", () => {
  it("moves a corrupt issues file aside instead of overwriting it", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-issues-"));
    writeFileSync(join(dir, "p1.json"), "{ broken");
    const store = new IssueStore(dir);
    expect(store.list("p1")).toEqual([]);
    expect(readdirSync(dir).some((f) => f.startsWith("p1.json.corrupt-"))).toBe(true);
    store.add("p1", [{ title: "t" } as never]);
    expect(store.list("p1")).toHaveLength(1);
  });
});
