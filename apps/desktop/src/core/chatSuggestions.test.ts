import { describe, expect, it } from "vitest";
import { MAX_SUGGESTIONS, chatSuggestions, type SuggestionInput } from "./chatSuggestions";
import { en } from "../i18n/en";

const t = (key: string) => {
  const [ns, k] = key.split(".") as [string, string];
  const v = (en as unknown as Record<string, Record<string, unknown>>)[ns]?.[k];
  if (typeof v !== "string") throw new Error(`missing ${key}`);
  return v;
};
const base: SuggestionInput = { hosts: [], hasAccount: true, hasKnowledge: false, hasClashes: false };
const labels = (i: Partial<SuggestionInput>) => chatSuggestions({ ...base, ...i }, t).map((s) => s.label);

describe("chat suggestions (CX08)", () => {
  it("nothing connected shows the two setup chips first", () => {
    const list = chatSuggestions({ ...base, hasAccount: false }, t);
    expect(list.slice(0, 2).map((s) => s.label)).toEqual(["Add an AI account", "Connect Revit"]);
    expect(list.slice(0, 2).every((s) => s.kind === "connections")).toBe(true);
  });

  it("change when Revit connects", () => {
    const before = labels({});
    const after = labels({ hosts: ["Revit 2025"] });
    expect(before).toContain("Connect Revit");
    expect(after).not.toContain("Connect Revit");
    expect(after.slice(0, 3)).toEqual(["Check view and sheet names", "List doors without a fire rating", "Make the drawing set for level 2"]);
  });

  it("adds AutoCAD, clash and knowledge chips and never more than six", () => {
    const list = labels({ hosts: ["Revit 2024", "AutoCAD 2025"], hasClashes: true, hasKnowledge: true });
    expect(list).toHaveLength(MAX_SUGGESTIONS);
    expect(list).toContain("Check layer names");
    expect(labels({ hasClashes: true, hosts: ["AutoCAD 2025"] })).toContain("Group the clashes by level");
    expect(labels({ hasKnowledge: true, hosts: ["AutoCAD 2025"] })).toContain("Ask the BEP");
  });

  it("puts the discipline's skills first and leaves out the built-in ones", () => {
    const skills = [
      { id: "user:a", slug: "a", name: "Arch rooms", description: "rooms", source: "user" },
      { id: "project:m", slug: "m", name: "Duct sizes", description: "For MEP models", source: "project" },
      { id: "builtin:b", slug: "b", name: "Built in", description: "", source: "builtin" },
    ];
    const list = chatSuggestions({ ...base, hosts: ["Revit"], discipline: "mep", skills }, t).filter((s) => s.kind === "skill");
    expect(list.map((s) => s.label)).toEqual(["Duct sizes", "Arch rooms"]);
  });

  it("every chip has a distinct id", () => {
    const list = chatSuggestions({ ...base, hasAccount: false }, t);
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
  });
});
