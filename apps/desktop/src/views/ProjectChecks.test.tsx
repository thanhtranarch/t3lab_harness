import { BUILTIN_DISCIPLINES, DEFAULT_CHECKS, type CheckDef, type DisciplineProfile } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { addDisciplineChecks, disciplineChecks, ProjectChecksView } from "./ProjectChecks";

const mep = BUILTIN_DISCIPLINES.find((p) => p.id === "mep")!;
const arc = BUILTIN_DISCIPLINES.find((p) => p.id === "arc")!;

describe("checks of a discipline in the project's checks", () => {
  it("adds MEP's checks once, also when added twice", () => {
    const once = addDisciplineChecks(DEFAULT_CHECKS, mep);
    expect(once.added).toBe(mep.checks.length);
    expect(once.checks).toHaveLength(DEFAULT_CHECKS.length + mep.checks.length);
    expect(once.checks.slice(0, DEFAULT_CHECKS.length)).toEqual(DEFAULT_CHECKS);
    const twice = addDisciplineChecks(once.checks, mep);
    expect(twice.added).toBe(0);
    expect(twice.checks).toBe(once.checks);
    expect(twice.checks.filter((c) => c.id.startsWith("mep-"))).toHaveLength(mep.checks.length);
  });

  it("keeps the checks of two disciplines apart", () => {
    const both = addDisciplineChecks(addDisciplineChecks([], mep).checks, arc).checks;
    expect(both.map((c) => c.id)).toEqual([...mep.checks, ...arc.checks].map((c) => c.id));
    expect(new Set(both.map((c) => c.id)).size).toBe(both.length);
  });

  it("prefixes ids with the discipline id when a profile's ids lack it, and only once", () => {
    const own: DisciplineProfile = { ...mep, id: "fire", code: "FIRE", checks: [{ id: "doors", name: "Doors rated", enabled: true, kind: "revit_parameters", categories: ["Doors"], parameters: ["Fire Rating"], scope: "changed" }, { ...mep.checks[0]!, id: "fire-sheets" }] };
    expect(disciplineChecks(own).map((c) => c.id)).toEqual(["fire-doors", "fire-sheets"]);
    // A check the user already had with that id is not added again.
    const had: CheckDef = { id: "fire-doors", name: "Mine", enabled: false, kind: "revit_warnings", maxNew: 0 };
    const r = addDisciplineChecks([had], own);
    expect(r.added).toBe(1);
    expect(r.checks[0]).toBe(had);
  });

  it("stops at 100 checks and says how many did not fit", () => {
    const many: CheckDef[] = Array.from({ length: 99 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, enabled: true, kind: "revit_warnings", maxNew: 0 }));
    const r = addDisciplineChecks(many, mep);
    expect(r.checks).toHaveLength(100);
    expect(r.added).toBe(1);
    expect(r.skipped).toBe(mep.checks.length - 1);
  });

  it("shows the discipline list with Add checks when the profiles are known, and nothing without them", () => {
    const html = renderToStaticMarkup(<ProjectChecksView checks={DEFAULT_CHECKS} defaults disciplines={BUILTIN_DISCIPLINES} onChange={() => {}} />);
    expect(html).toContain("Add checks of a discipline");
    expect(html).toContain('aria-label="Discipline"');
    expect(html).toContain("MEP · MEP (2 checks)");
    expect(html).toContain("ARC · Architecture (2 checks)");
    expect(html).toContain(">Add checks<");
    const none = renderToStaticMarkup(<ProjectChecksView checks={DEFAULT_CHECKS} defaults onChange={() => {}} />);
    expect(none).not.toContain("Add checks of a discipline");
    // A profile without checks is not offered.
    const empty = renderToStaticMarkup(<ProjectChecksView checks={[]} defaults={false} disciplines={[{ ...mep, checks: [] }]} onChange={() => {}} />);
    expect(empty).not.toContain("Add checks of a discipline");
  });
});
