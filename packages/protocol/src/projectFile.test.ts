import { describe, expect, it } from "vitest";
import { DEFAULT_CHECKS } from "./checks.js";
import { applyProjectChecks, parseProjectFile, PROJECT_SHEET_CHECK_ID, resolveProjectSettings, serializeProjectFile } from "./projectFile.js";

const parse = (o: unknown) => parseProjectFile(JSON.stringify(o));

describe("parseProjectFile", () => {
  it("reads a full file", () => {
    const r = parse({ version: 1, discipline: "arc", naming: { sheets: { pattern: "^A-\\d+$", example: "A-101" }, views: { pattern: "^ARC_" } }, checks: { disable: ["json"] }, agentPreset: "preset-x" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.file.discipline).toBe("arc");
      expect(r.file.checks).toEqual({ enable: [], disable: ["json"] });
      expect(r.warnings).toEqual([]);
    }
  });

  it("reports errors and never throws", () => {
    expect(parseProjectFile("{nope")).toMatchObject({ ok: false });
    expect(parseProjectFile("[]")).toMatchObject({ ok: false });
    const bad = parse({ naming: { sheets: { pattern: "(" } }, discipline: "ARC!" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.length).toBe(2);
  });

  it("drops permission and tool keys with a warning (the file never widens permissions)", () => {
    const r = parse({ discipline: "mep", permissions: { mode: "bypass" }, autoApprove: true, tools: ["revit.delete"], mcpServers: {}, scripts: [{ command: "rm -rf" }], naming: { sheets: { pattern: "^M" }, allow: ["x"] } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r.file).sort()).toEqual(["discipline", "naming", "version"]);
      expect(r.file.naming).toEqual({ sheets: { pattern: "^M" } });
      expect(r.warnings.join("\n")).toMatch(/"permissions" is ignored/);
      expect(r.warnings.join("\n")).toMatch(/"autoApprove" is ignored/);
      expect(r.warnings.join("\n")).toMatch(/"tools" is ignored/);
      expect(r.warnings.join("\n")).toMatch(/"naming.allow" is ignored/);
    }
  });

  it("keeps the assistant's zones block as it is and writes it back (its own checker reads it, BA10)", () => {
    const zones = { tree: [{ id: "t", name: "Tower", children: [{ id: "t-l12", name: "L12", level: "L12", aliases: ["tầng 12"] }] }], disciplines: ["arc"] };
    const r = parse({ discipline: "arc", zones });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.warnings).toEqual([]);
      expect(r.file.zones).toEqual(zones);
      expect(JSON.parse(serializeProjectFile(r.file)).zones).toEqual(zones);
    }
    expect(JSON.parse(serializeProjectFile({ discipline: "arc" })).zones).toBeUndefined();
  });

  it("warns about unknown keys", () => {
    const r = parse({ colour: "red" });
    expect(r.ok && r.warnings[0]).toMatch(/colour/);
  });

  it("round-trips through serialize", () => {
    const text = serializeProjectFile({ discipline: "cns", checks: { enable: [], disable: ["md-links"] } });
    expect(text.endsWith("\n")).toBe(true);
    const r = parseProjectFile(text);
    expect(r.ok && r.file).toMatchObject({ discipline: "cns", checks: { disable: ["md-links"] } });
  });
});

describe("resolveProjectSettings", () => {
  const file = (o: unknown) => {
    const r = parse(o);
    if (!r.ok) throw new Error(r.errors.join());
    return r.file;
  };

  it("resolves project file, then user setting, then default", () => {
    const r = resolveProjectSettings(file({ discipline: "arc" }), { discipline: "mep", agentPreset: "mine" }, DEFAULT_CHECKS, true);
    expect(r.discipline).toEqual({ value: "arc", source: "project" });
    expect(r.agentPreset).toEqual({ value: "mine", source: "user" });
    expect(r.sheetNaming).toEqual({ value: null, source: "default" });
    expect(resolveProjectSettings(undefined, {}, DEFAULT_CHECKS, true).discipline).toEqual({ value: null, source: "default" });
  });

  it("marks a check by who set it", () => {
    const r = resolveProjectSettings(file({ checks: { disable: ["json"] }, naming: { sheets: { pattern: "^A" } } }), {}, DEFAULT_CHECKS, false);
    expect(r.checks.find((c) => c.id === "json")).toMatchObject({ enabled: false, source: "project" });
    expect(r.checks.find((c) => c.id === "yaml")).toMatchObject({ enabled: true, source: "user" });
    expect(r.checks.find((c) => c.id === PROJECT_SHEET_CHECK_ID)).toMatchObject({ enabled: true, source: "project" });
    expect(resolveProjectSettings(undefined, {}, DEFAULT_CHECKS, true).checks[0]!.source).toBe("default");
  });
});

describe("applyProjectChecks", () => {
  it("switches checks and adds naming checks, without changing the input", () => {
    const f = parseProjectFile(JSON.stringify({ checks: { disable: ["json"], enable: ["md-links"] }, naming: { views: { pattern: "^V_" } } }));
    if (!f.ok) throw new Error("bad");
    const base = DEFAULT_CHECKS.map((c) => (c.id === "md-links" ? { ...c, enabled: false } : c));
    const out = applyProjectChecks(base, f.file);
    expect(out.find((c) => c.id === "json")!.enabled).toBe(false);
    expect(out.find((c) => c.id === "md-links")!.enabled).toBe(true);
    expect(out.at(-1)).toMatchObject({ kind: "revit_naming", target: "views", pattern: "^V_" });
    expect(base.find((c) => c.id === "json")!.enabled).toBe(true);
    expect(applyProjectChecks(base, undefined)).toBe(base);
  });
});

describe("people (RL07)", () => {
  it("reads and writes the block; a file without one has none", () => {
    const r = parse({ people: { leads: [" Lead@Company.com "], applyNeeds: "lead" } });
    expect(r).toMatchObject({ ok: true, warnings: [], file: { people: { leads: ["lead@company.com"], viewers: [], applyNeeds: "lead" } } });
    if (!r.ok) return;
    expect(JSON.parse(serializeProjectFile(r.file)).people).toEqual(r.file.people);
    expect(serializeProjectFile({ people: {} })).not.toContain("people");
    expect(parse({ discipline: "arc" })).not.toHaveProperty("file.people");
    expect(parse({ people: { applyNeeds: "nobody" } })).toMatchObject({ ok: false });
  });
});
