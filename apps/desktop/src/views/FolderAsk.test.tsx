import type { Project } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { FolderAskCard, agentNeedsFolder, isNoFolderError } from "./FolderAsk";

const harbour: Project = { id: "p2", name: "Harbour", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" };
const app = { projectId: harbour.id, project: harbour, projects: [harbour], refreshProjects: async () => {} } as unknown as AppState;

describe("an agent that works in a folder", () => {
  it("is an ACP or process agent; the built-in and remote agents need none", () => {
    expect(agentNeedsFolder({ kind: "acp" })).toBe(true);
    expect(agentNeedsFolder({ kind: "process" })).toBe(true);
    expect(agentNeedsFolder({ kind: "native" })).toBe(false);
    expect(agentNeedsFolder({ kind: "remote" })).toBe(false);
    expect(agentNeedsFolder(undefined)).toBe(false);
  });

  it("recognises the Core's refusal, so the error gets a Choose folder… button", () => {
    expect(isNoFolderError("Your Claude Code works in the project folder: set one in the project settings first.")).toBe(true);
    expect(isNoFolderError("The provider is not reachable.")).toBe(false);
    expect(isNoFolderError(undefined)).toBe(false);
  });

  it("asks for the folder in the chat, names the agent and the project, and says the message waits", () => {
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={{} as CoreClient}>
        <AppStateContext.Provider value={app}><FolderAskCard agentName="Your Claude Code" onCancel={() => {}} /></AppStateContext.Provider>
      </CoreContext.Provider>,
    );
    expect(html).toContain("Your Claude Code works in a folder. Choose one for Harbour.");
    expect(html).toContain("Use this folder");
    expect(html).toContain("Your message is sent as soon as the folder is set.");
    // Nothing typed yet: the button waits for a folder.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use this folder<\/button>/);
  });
});
