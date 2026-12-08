import type { CheckDef, Project } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { FolderField } from "./FolderField";
import { NoFolderNote, ProjectCrumb, shortPath } from "./ProjectBar";
import { formOf, projectPatch, sameChecks } from "./ProjectDialog";

const riverside: Project = { id: "p1", name: "Riverside", instructions: "Metric units.", rootFolder: "C:\\Projects\\Riverside", createdAt: "2026-12-01T00:00:00Z" };
const noFolder: Project = { ...riverside, id: "p2", name: "Harbour", rootFolder: null };

const appState = (project: Project, projects = [riverside, noFolder]): AppState => ({
  view: "chat", setView: () => {}, projectId: project.id, setProjectId: () => {}, projects, project,
  refreshProjects: async () => {}, openProjectDialog: () => {}, showWelcome: () => {},
  conversationId: undefined, setConversationId: () => {}, openChatAt: () => {}, chatFocus: undefined, clearChatFocus: () => {}, draft: { text: "", images: [], attachments: [] }, setDraft: () => {},
  skillDraft: undefined, setSkillDraft: () => {}, drawing: undefined, openDrawing: () => {}, attachToChat: () => {}, openGrid: () => {}, gridRequest: undefined, clearGridRequest: () => {}, linkBanner: undefined, dismissLinkBanner: () => {},
});

describe("project dialog: one save for every field", () => {
  it("sends only the fields that changed, and nothing when nothing did", () => {
    expect(projectPatch(riverside, formOf(riverside))).toBeUndefined();
    expect(projectPatch(riverside, { ...formOf(riverside), folder: "  D:\\Jobs\\Riverside " })).toEqual({ rootFolder: "D:\\Jobs\\Riverside" });
    expect(projectPatch(riverside, { ...formOf(riverside), folder: " " })).toEqual({ rootFolder: null });
    expect(projectPatch(noFolder, { ...formOf(noFolder), name: "Harbour 2", instructions: "" })).toEqual({ name: "Harbour 2", instructions: "" });
    // An empty name keeps the old one.
    expect(projectPatch(riverside, { ...formOf(riverside), name: "  " })).toBeUndefined();
  });

  it("saves the checks only when the draft differs from what was read", () => {
    const c: CheckDef = { id: "w", name: "Warnings", enabled: true, kind: "revit_warnings", maxNew: 0 };
    expect(sameChecks([c], [{ ...c }])).toBe(true);
    expect(sameChecks([c], [{ ...c, enabled: false }])).toBe(false);
    expect(sameChecks([c], [])).toBe(false);
  });
});

describe("project breadcrumb and the no-folder notes", () => {
  it("shows the project and a short folder chip in the title bar; the menu stays closed until asked", () => {
    const html = renderToStaticMarkup(<AppStateContext.Provider value={appState(riverside)}><ProjectCrumb /></AppStateContext.Provider>);
    expect(html).toContain('aria-label="Current project"');
    expect(html).toContain(">Riverside</span>");
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("…\\Projects\\Riverside");
    expect(html).toContain("Project folder: C:\\Projects\\Riverside");
    expect(html).not.toContain("Choose folder…");
    expect(html).not.toContain('role="menu"');
  });

  it("keeps the last two parts of a path", () => {
    expect(shortPath("C:\\Projects\\Riverside\\Docs")).toBe("…\\Riverside\\Docs");
    expect(shortPath("C:\\Jobs")).toBe("C:\\Jobs");
    expect(shortPath("/home/me/jobs/tower")).toBe("…/jobs/tower");
    expect(shortPath("\\\\server\\bim\\Riverside")).toBe("…\\bim\\Riverside");
  });

  it("offers Choose folder… where the project has no folder, never a text-only dead end", () => {
    const bar = renderToStaticMarkup(<AppStateContext.Provider value={appState(noFolder)}><ProjectCrumb /></AppStateContext.Provider>);
    expect(bar).toContain("Choose folder…");
    const note = renderToStaticMarkup(<AppStateContext.Provider value={appState(noFolder)}><NoFolderNote text="This project has no folder." /></AppStateContext.Provider>);
    expect(note).toContain("This project has no folder.");
    expect(note).toContain("Choose folder…");
  });
});

describe("FolderField", () => {
  it("is a plain input outside the desktop app, and adds Browse… in it", () => {
    const plain = renderToStaticMarkup(<FolderField value={"C:\\Jobs"} onChange={() => {}} aria-label="Folder" />);
    expect(plain).toContain('value="C:\\Jobs"');
    expect(plain).not.toContain("Browse…");
    expect(renderToStaticMarkup(<FolderField value="" onChange={() => {}} forceBrowse />)).toContain("Browse…");
  });
});
