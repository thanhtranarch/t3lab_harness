import { describe, expect, it } from "vitest";
import { KNOWLEDGE_PACK_SCHEMA, PACK_LAYERS, parseKnowledgePackManifest } from "./packs.js";
import { EVENT_TYPES } from "./events.js";

const ok = { schema: KNOWLEDGE_PACK_SCHEMA, id: "vn-core", version: "1.0.0", title: "Core", licence: "CC-BY-4.0", rules: ["rules/model.json"] };

describe("knowledge pack manifest (BK04)", () => {
  it("parses a manifest and fills the lists", () => {
    const r = parseKnowledgePackManifest(ok);
    expect(r.ok && r.manifest).toMatchObject({ id: "vn-core", glossary: [], skills: [], rules: ["rules/model.json"] });
  });

  it("needs a licence, a semver version and a lower-case id", () => {
    for (const bad of [{ licence: "" }, { licence: undefined }, { version: "1.0" }, { id: "VN Core" }, { schema: "t3lab.knowledgepack/2" }, { extra: 1 }]) {
      expect(parseKnowledgePackManifest({ ...ok, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("refuses paths that leave the pack folder", () => {
    for (const p of ["../x.json", "a/../../x.json", "/etc/x.json", "C:/x.json", "a\\b.json"]) {
      expect(parseKnowledgePackManifest({ ...ok, rules: [p] }).ok, p).toBe(false);
    }
    expect(parseKnowledgePackManifest({ ...ok, rules: ["a/b..c.json"] }).ok).toBe(true);
  });

  it("orders the layers builtin, team, project and adds the audit events", () => {
    expect(PACK_LAYERS).toEqual(["builtin", "team", "project"]);
    expect(EVENT_TYPES).toEqual(expect.arrayContaining(["rules.run", "cde.state"]));
  });
});
