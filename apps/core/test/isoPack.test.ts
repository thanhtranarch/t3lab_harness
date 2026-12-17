import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addMonths, KnowledgePackManifestSchema, packFreshness } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { IssueStore } from "../src/issues/store.js";
import { PackRegistry } from "../src/packs/loader.js";
import { packStateLine, RulesToolServer } from "../src/tools/rules.js";

/** The ISO 19650 pack (BK12): our own checklists and templates, and the pack review and freshness fields (T.10). */

const BUILTIN = fileURLToPath(new URL("../src/knowledge/packs", import.meta.url));
const registry = new PackRegistry({ builtin: BUILTIN });
const iso = () => registry.list().find((p) => p.id === "iso19650")!;

describe("ISO 19650 pack v1 (BK12)", () => {
  it("loads with its documents, as a draft that names no reviewer", () => {
    const k = iso();
    expect(k).toMatchObject({ layer: "builtin", problems: [], review: { state: "draft" } });
    expect(k.documents).toHaveLength(11);
    expect(k.freshness).toMatchObject({ checkedOn: "2026-12-17", dueOn: "2027-12-17" });
    expect(k.freshness?.unconfirmed.map((s) => s.id)).toEqual(["uk-annex"]);
  });

  it("every checklist item has a unique id, and the text says it is ours, not the standard's", () => {
    const ids: string[] = [];
    for (const d of iso().documents!.filter((x) => x.startsWith("checklists/"))) {
      const text = readFileSync(join(iso().dir, d), "utf8");
      expect(text, d).toMatch(/T3Lab's own checklist, in our words\. It is not the text of ISO 19650/);
      ids.push(...[...text.matchAll(/^\| (ISO-[A-Z]+-\d{2}) \|/gm)].map((m) => m[1]!));
    }
    expect(ids.length).toBeGreaterThanOrEqual(50);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("ships no clause numbers or quoted standard text", () => {
    for (const d of iso().documents!) {
      const text = readFileSync(join(iso().dir, d), "utf8");
      expect(text, d).not.toMatch(/\b(clause|cl\.)\s*\d/i);
      expect(text, d).not.toMatch(/ISO 19650-\d:\d{4},?\s*\d+\.\d+/);
    }
  });

  it("rules.documents lists the documents and reads one, with the pack's review state", () => {
    const server = new RulesToolServer({ packs: registry, issues: new IssueStore(null), projectOf: () => null });
    const list = server.call("documents", {}, { conversationId: "c", rootFolder: null });
    return Promise.all([list, server.call("documents", { pack: "iso19650", path: "checklists/bep.md" }, { conversationId: "c", rootFolder: null }), server.call("documents", { pack: "iso19650", path: "../core-bim/pack.json" }, { conversationId: "c", rootFolder: null })]).then(([l, one, bad]) => {
      expect(l.text).toContain("- checklists/bep.md: Checklist: BIM execution plan (BEP)");
      expect(l.text).toContain("- templates/midp-tidp.csv: table (Container name,Title");
      expect(one.text).toMatch(/^ISO 19650 \(T3Lab checklists and templates\) \(iso19650 0\.1\.0, builtin\), review: draft \(no review recorded\)|^ISO 19650 \(T3Lab checklists and templates\) \(iso19650 0\.1\.0, builtin\), review: draft/);
      expect(one.text).toContain("ISO-BEP-11");
      expect(bad.isError).toBe(true);
    });
  });
});

describe("pack review and freshness (T.10, BK19 fields)", () => {
  it("a reviewed or published pack names the person and the day", () => {
    const base = { schema: "t3lab.knowledgepack/1", id: "x", version: "1.0.0", title: "X", licence: "own" };
    expect(KnowledgePackManifestSchema.safeParse({ ...base, review: { state: "reviewed" } }).success).toBe(false);
    expect(KnowledgePackManifestSchema.safeParse({ ...base, review: { state: "reviewed", by: "BIM manager", on: "2026-12-17" } }).success).toBe(true);
    expect(KnowledgePackManifestSchema.safeParse({ ...base, review: { state: "draft" } }).success).toBe(true);
  });

  it("works out when sources are due and says it in answers", () => {
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-12-17", 12)).toBe("2027-12-17");
    const f = packFreshness({ checkedOn: "2026-01-10", reviewEvery: 6, sources: [{ id: "law", title: "Decision 258/QĐ-TTg", checkedOn: "2026-12-14", reviewEvery: 6, confirmed: true }, { id: "x", title: "Unread", checkedOn: "2026-12-14", confirmed: false }] }, "2026-12-17");
    expect(f).toEqual({ checkedOn: "2026-01-10", dueOn: "2026-07-10", stale: true, staleSources: [], unconfirmed: [{ id: "x", title: "Unread" }] });
    const line = packStateLine({ ...iso(), freshness: f });
    expect(line).toMatch(/STALE: sources were due a new check on 2026-07-10; say so in the answer\. Not confirmed yet: Unread\./);
  });
});
