import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { FolderField } from "./FolderField";
import { folderName, ProjectDialog } from "./ProjectDialog";

describe("folderName", () => {
  it("is the last part, with either slash; a root gives none", () => {
    expect(folderName("C:\\Projects\\Riverside")).toBe("Riverside");
    expect(folderName("/home/me/jobs/tower/")).toBe("tower");
    expect(folderName("D:/Jobs\\Harbour\\")).toBe("Harbour");
    expect(folderName("\\\\server\\bim")).toBe("bim");
    for (const root of ["C:\\", "d:", "/", "  "]) expect(folderName(root)).toBe("");
  });
});

describe("new project: the folder names it", () => {
  it("fills an empty name, follows another folder, and never overwrites a typed one", async () => {
    const app = { project: undefined, projects: [], setProjectId: () => {}, refreshProjects: async () => {} } as unknown as AppState;
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<CoreContext.Provider value={{} as CoreClient}><AppStateContext.Provider value={app}><ProjectDialog request={{ mode: "new" }} onClose={() => {}} /></AppStateContext.Provider></CoreContext.Provider>);
    });
    const name = () => r.root.findAll((n) => n.type === "input" && n.props.required)[0]!;
    const choose = (folder: string) => act(async () => r.root.findByType(FolderField).props.onChange(folder));
    const type = (value: string) => act(async () => name().props.onChange({ target: { value } }));
    await choose("C:\\Projects\\Riverside");
    expect(name().props.value).toBe("Riverside");
    await choose("C:\\Projects\\Harbour");
    expect(name().props.value).toBe("Harbour");
    await type("Tower");
    await choose("D:\\Jobs\\Bridge");
    expect(name().props.value).toBe("Tower");
    // Cleared by hand: the next folder names it again.
    await type("");
    await choose("D:\\Jobs\\Bridge");
    expect(name().props.value).toBe("Bridge");
  });
});
