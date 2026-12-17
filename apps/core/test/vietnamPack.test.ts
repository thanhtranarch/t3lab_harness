import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KnowledgePackManifestSchema } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { IssueStore } from "../src/issues/store.js";
import { PackRegistry } from "../src/packs/loader.js";
import { RulesToolServer } from "../src/tools/rules.js";

/**
 * Vietnam pack v1 (BK17): only facts a source confirmed, each with the day it was checked; the
 * thresholds table stays empty until a Vietnamese reviewer fills it (QBK3).
 */

const BUILTIN = fileURLToPath(new URL("../src/knowledge/packs", import.meta.url));
const registry = new PackRegistry({ builtin: BUILTIN });
const vn = () => registry.list().find((p) => p.id === "vietnam")!;
const manifest = () => KnowledgePackManifestSchema.parse(JSON.parse(readFileSync(join(vn().dir, "pack.json"), "utf8")));
const doc = (p: string) => readFileSync(join(vn().dir, p), "utf8");

describe("Vietnam pack v1 (BK17)", () => {
  it("loads as a draft in Vietnamese and English, with a summary, a title index, a thresholds table and a glossary", () => {
    expect(vn()).toMatchObject({ layer: "builtin", problems: [], review: { state: "draft" } });
    expect(vn().documents).toEqual(["documents/summary.md", "documents/title-index.md", "documents/thresholds.md"]);
    expect(vn().glossary).toHaveLength(1);
    expect(manifest().language).toEqual(["vi", "en"]);
  });

  it("every source has the day it was checked; legal documents are checked again every 6 months", () => {
    const m = manifest();
    expect(m.reviewEvery).toBe(6);
    for (const s of m.sources!) {
      expect(s.checkedOn, s.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (/^(qd|nd)-/.test(s.id)) expect(s.reviewEvery, s.id).toBe(6);
    }
    expect(vn().freshness?.dueOn).toBe("2027-06-14");
    expect(vn().freshness?.unconfirmed.map((s) => s.id)).toEqual(["qd-1986-2026", "nd-217-2026"]);
  });

  it("every document number and date in the summaries is a confirmed fact; unconfirmed ones appear only as not included", () => {
    const confirmed = ["258/QĐ-TTg", "348/QĐ-BXD", "1057/QĐ-BXD", "TCVN 14177-1:2024", "TCVN 14177-2:2024"];
    const summary = doc("documents/summary.md");
    for (const n of confirmed) expect(summary, n).toContain(n);
    const [facts, notIncluded] = summary.split("## Not included");
    expect(notIncluded).toBeDefined();
    for (const n of ["1986/QĐ-BXD", "217/2026", "Decree 217"]) {
      expect(facts, n).not.toContain(n);
      expect(notIncluded, n).toContain(n);
    }
    expect(facts).toContain("17/3/2023");
    expect(facts).toContain("17 March 2023");
    expect(facts).toContain("2 April 2021");
    const index = doc("documents/title-index.md");
    for (const line of index.split("\n").filter((l) => /1986|217\/2026/.test(l))) expect(line).toContain("**No**");
  });

  it("the thresholds table is empty until a reviewer fills it, and says what to answer meanwhile", () => {
    const t = doc("documents/thresholds.md");
    const rows = t.split("\n").filter((l) => l.startsWith("|")).slice(2);
    expect(rows.every((r) => r.replace(/[|\s]/g, "") === "")).toBe(true);
    expect(t).toContain("Not confirmed: read Decision 258/QĐ-TTg");
  });

  it("the glossary loads and rules.documents serves the pack with its review state and unconfirmed sources", async () => {
    const g = JSON.parse(doc("glossary/vn-terms.json"));
    expect(g.abbreviations.find((a: { abbr: string }) => a.abbr === "CĐT").expansions).toContain("client (investor)");
    const server = new RulesToolServer({ packs: registry, issues: new IssueStore(null), projectOf: () => null });
    const list = await server.call("documents", {}, { conversationId: "c", rootFolder: null });
    expect(list.text).toContain("- documents/summary.md: Vietnam BIM: what T3Lab could confirm");
    expect(list.text).toMatch(/vietnam[^\n]*not confirmed|not confirmed[^\n]*1986/i);
  });
});
