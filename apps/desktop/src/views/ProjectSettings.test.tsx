import { resolveProjectSettings, DEFAULT_CHECKS, type ProjectFile, type ProjectFileState } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { DEFAULT_CONTAINERS_TEXT, containersProblem, draftFromState, draftValid, fileFromDraft, refreshDraft, ProjectSettingsView, type ProjectSettingsViewProps } from "./ProjectSettings";

const stateOf = (file: ProjectFile | undefined, over: Partial<ProjectFileState> = {}, user = {}): ProjectFileState => ({
  status: file ? "ok" : "none",
  path: "C:\\Projects\\Riverside\\.t3lab\\project.json",
  ...(file ? { file } : {}),
  errors: [],
  warnings: [],
  resolved: resolveProjectSettings(file, user, DEFAULT_CHECKS, true),
  ...over,
});
const FILE: ProjectFile = { version: 1, discipline: "arc", naming: { sheets: { pattern: "^A-\\d{3}$", example: "A-101" } }, checks: { enable: [], disable: ["json"] } };
const disciplines = [{ id: "arc", code: "ARC", name: "Architecture" }, { id: "mep", code: "MEP", name: "MEP" }];

const view = (state: ProjectFileState | undefined, p: Partial<ProjectSettingsViewProps> = {}) =>
  renderToStaticMarkup(<ProjectSettingsView {...(state ? { state, draft: draftFromState(state) } : {})} disciplines={disciplines} presets={[{ id: "preset-a", name: "Door checker" }]} {...p} />);

describe("project settings view", () => {
  it("shows where each value comes from", () => {
    const html = view(stateOf(FILE, {}, { agentPreset: "preset-a" }));
    expect(html).toContain("Project file");
    expect(html).toContain('data-source="project"');
    expect(html).toContain('data-source="user"'); // the agent preset (yours) and the other checks are not from the file
    expect(html).toContain('data-source="default"');
    expect(html).toContain("Yours: Door checker");
    expect(html).toContain("^A-\\d{3}$");
    expect(html).toContain("Save to project file");
  });

  it("with no file, offers to create it and says nothing is written yet", () => {
    const html = view(stateOf(undefined));
    expect(html).toContain("Create project file");
    expect(html).toContain("Nothing is written until you click");
  });

  it("an invalid file shows its errors, keeps Save off until the person agrees to replace it", () => {
    const s = stateOf(undefined, { status: "error", errors: ["Not valid JSON: Unexpected token"] });
    const off = view(s);
    expect(off).toContain("Not valid JSON");
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Save to project file/);
    const on = view(s, { replace: true });
    expect(on).not.toMatch(/<button[^>]*disabled=""[^>]*>Save to project file/);
  });

  it("lists warnings about ignored keys", () => {
    expect(view(stateOf(FILE, { warnings: ['"autoApprove" is ignored: a project file never sets permissions, tools or scripts.'] }))).toContain("autoApprove");
  });

  it("without a folder, nothing can be saved", () => {
    const html = view(stateOf(undefined, { status: "no_folder", path: null }));
    expect(html).toContain("This project has no folder");
    expect(html).not.toContain("Create project file");
  });

  it("shows Loading while the state is on its way", () => {
    expect(view(undefined)).toContain("Loading…");
  });

  it("has Vietnamese text for every key", () => {
    expect(Object.keys(vi.projectFile).sort()).toEqual(Object.keys(en.projectFile).sort());
  });
});

describe("draft and file", () => {
  it("round-trips the file", () => {
    const s = stateOf(FILE);
    expect(fileFromDraft(draftFromState(s), s)).toEqual({ version: 1, discipline: "arc", naming: { sheets: { pattern: "^A-\\d{3}$", example: "A-101" } }, checks: { enable: [], disable: ["json"] } });
  });

  it("writes a check only where it differs from what it is without the file", () => {
    const s = stateOf(undefined);
    const d = draftFromState(s);
    expect(fileFromDraft(d, s)).toEqual({ version: 1 });
    expect(fileFromDraft({ ...d, checks: { ...d.checks, yaml: false } }, s)).toMatchObject({ checks: { enable: [], disable: ["yaml"] } });
    // The file disables json: switching it back on drops the entry.
    const s2 = stateOf(FILE);
    const d2 = draftFromState(s2);
    expect(fileFromDraft({ ...d2, checks: { ...d2.checks, json: true } }, s2).checks).toBeUndefined();
  });

  it("checks that a pattern is a valid regular expression", () => {
    const d = draftFromState(stateOf(undefined));
    expect(draftValid({ ...d, sheetPattern: "^A" })).toBe(true);
    expect(draftValid({ ...d, sheetPattern: "(" })).toBe(false);
    expect(draftValid({ ...d, viewPattern: "[" })).toBe(false);
  });
});

describe("container naming template and CDE settings (BK10, BK11)", () => {
  const withTemplate: ProjectFile = {
    ...FILE,
    naming: { ...FILE.naming, containers: { separator: "-", fields: [{ name: "Project", type: "pattern", pattern: "^[A-Z]{3}$" }, { name: "Number", type: "number", digits: 4 }] } },
    cde: { folders: [{ folder: "Published", state: "published" }] },
  };
  it("round-trips the template and keeps the CDE settings the form does not edit", () => {
    const s = stateOf(withTemplate);
    const out = fileFromDraft(draftFromState(s), s);
    expect(out.naming?.containers).toEqual(withTemplate.naming?.containers);
    expect(out.cde).toEqual(withTemplate.cde);
  });
  it("validates the template text; empty means the default", () => {
    expect(containersProblem("")).toBeUndefined();
    expect(containersProblem(DEFAULT_CONTAINERS_TEXT)).toBeUndefined();
    expect(containersProblem("{")).toBeTruthy();
    expect(containersProblem('{"separator":"-","fields":[]}')).toMatch(/fields/);
    const d = draftFromState(stateOf(undefined));
    expect(draftValid({ ...d, containers: "{" })).toBe(false);
    expect(fileFromDraft({ ...d, containers: DEFAULT_CONTAINERS_TEXT }, stateOf(undefined)).naming?.containers?.fields).toHaveLength(7);
  });
  it("shows the template field, the default button and the kept CDE folders", () => {
    expect(view(stateOf(undefined))).toContain("Start from the default");
    const html = view(stateOf(withTemplate));
    expect(html).toContain("File naming template (ISO 19650 containers)");
    expect(html).toContain("CDE folders (1) are kept");
  });
});

describe("refreshDraft", () => {
  it("takes the new file when nothing was edited, keeps the edits otherwise", () => {
    const before = stateOf(FILE);
    const after = stateOf({ ...FILE, discipline: "mep" });
    const clean = draftFromState(before);
    expect(refreshDraft(clean, before, after).discipline).toBe("mep");
    expect(refreshDraft(undefined, undefined, after).discipline).toBe("mep");
    const edited = { ...clean, sheetPattern: "^X" };
    expect(refreshDraft(edited, before, after)).toBe(edited);
  });
});

describe("off for this project (FT11)", () => {
  it("shows the two main switches, and a part the file names; Save keeps unknown ids", () => {
    const s = stateOf({ ...FILE, features: { disable: ["assistant.ask", "teleport"] } });
    const html = view(s);
    expect(html).toContain("Off for this project");
    expect(html).toContain('data-feature="assistant"');
    expect(html).toContain('data-feature="schedules"');
    expect(html).toMatch(/<input[^>]*data-feature="assistant\.ask"[^>]*checked=""/);
    expect(html).not.toContain('data-feature="teleport"');
    expect(fileFromDraft(draftFromState(s), s).features).toEqual({ disable: ["assistant.ask", "teleport"] });
    expect(fileFromDraft({ ...draftFromState(s), off: [] }, s).features).toBeUndefined();
    expect(vi.projectFile.offHere).not.toBe(en.projectFile.offHere);
  });
});
