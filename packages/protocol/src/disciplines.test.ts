import { describe, expect, it } from "vitest";
import { AgentPresetSchema, presetAllowsTool } from "./agentPresets.js";
import { CheckDefSchema } from "./checks.js";
import { BUILTIN_DISCIPLINES, DisciplineProfileSchema, disciplinePreset, disciplinePresetId } from "./disciplines.js";

describe("discipline profiles", () => {
  it("the four built-in profiles parse unchanged", () => {
    expect(BUILTIN_DISCIPLINES.map((d) => d.code)).toEqual(["ARC", "CNS", "MEP", "PRE"]);
    for (const d of BUILTIN_DISCIPLINES) expect(DisciplineProfileSchema.parse(d)).toEqual(d);
  });

  it("every built-in check parses with CheckDefSchema", () => {
    for (const d of BUILTIN_DISCIPLINES) {
      expect(d.checks.map((c) => c.kind).sort()).toEqual(["revit_naming", "revit_parameters", "rule_pack"]);
      for (const c of d.checks) expect(CheckDefSchema.parse(c)).toEqual(c);
    }
  });

  it("ids and check ids are unique", () => {
    const ids = BUILTIN_DISCIPLINES.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const checkIds = BUILTIN_DISCIPLINES.flatMap((d) => d.checks.map((c) => c.id));
    expect(new Set(checkIds).size).toBe(checkIds.length);
  });

  it("every profile has a host; CnS and Prefab include tekla", () => {
    for (const d of BUILTIN_DISCIPLINES) expect(d.hosts.length).toBeGreaterThan(0);
    const byId = Object.fromEntries(BUILTIN_DISCIPLINES.map((d) => [d.id, d]));
    expect(byId.cns!.hosts).toContain("tekla");
    expect(byId.prefab!.hosts).toContain("tekla");
  });

  it("applies defaults and rejects bad ids and codes", () => {
    const p = DisciplineProfileSchema.parse({ id: "landscape", code: "LAN", name: "Landscape" });
    expect(p.readOnly).toBe(true);
    expect(p.hosts).toEqual(["revit"]);
    expect(DisciplineProfileSchema.safeParse({ id: "Bad", code: "LAN", name: "x" }).success).toBe(false);
    expect(DisciplineProfileSchema.safeParse({ id: "a".repeat(25), code: "LAN", name: "x" }).success).toBe(false);
    expect(DisciplineProfileSchema.safeParse({ id: "ok", code: "A", name: "x" }).success).toBe(false);
    expect(DisciplineProfileSchema.safeParse({ id: "ok", code: "arc", name: "x" }).success).toBe(false);
    expect(DisciplineProfileSchema.safeParse({ id: "ok", code: "ARC", name: "x", instructions: "x".repeat(8_001) }).success).toBe(false);
    expect(DisciplineProfileSchema.safeParse({ id: "ok", code: "ARC", name: "x", hosts: ["rhino"] }).success).toBe(false);
  });

  it("disciplinePreset gives a valid read-only preset with the discipline set", () => {
    for (const d of BUILTIN_DISCIPLINES) {
      const input = disciplinePreset(d, { accountId: "acc-1", model: "some-model" });
      const preset = AgentPresetSchema.parse(input);
      expect(preset.id).toBe(disciplinePresetId(d.id));
      expect(preset.discipline).toBe(d.id);
      expect(preset.name).toBe(d.name);
      expect(preset.accountId).toBe("acc-1");
      expect(preset.model).toBe("some-model");
      expect(preset.instructions.startsWith(d.instructions)).toBe(true);
      expect(preset.instructions).toContain(d.categories[0]);
      expect(preset.tools.readOnly).toBe(true);
      expect(presetAllowsTool(preset.tools, { id: "revit__set", server: "revit", risk: "write" })).toBe(false);
      expect(presetAllowsTool(preset.tools, { id: "revit__get", server: "revit", risk: "read" })).toBe(true);
    }
    expect(disciplinePresetId("mep")).toBe("preset-disc-mep");
  });

  it("a profile that may write gives a preset with all tools", () => {
    const p = DisciplineProfileSchema.parse({ id: "arc2", code: "ARC", name: "ARC writer", readOnly: false });
    expect(AgentPresetSchema.parse(disciplinePreset(p, { accountId: "a", model: "m" })).tools.readOnly).toBe(false);
  });
});
