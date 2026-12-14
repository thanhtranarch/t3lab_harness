import type { Project } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChatView } from "./ChatView";

const project: Project = { id: "p1", name: "Riverside", instructions: "", rootFolder: null, createdAt: "2026-12-01T00:00:00Z" };
const noop = () => {};
const app = {
  view: "chat", setView: noop, projectId: project.id, setProjectId: noop, projects: [project], project, refreshProjects: async () => {}, openProjectDialog: noop, showWelcome: noop,
  conversationId: undefined, setConversationId: noop, openChatAt: noop, chatFocus: undefined, clearChatFocus: noop,
  draft: { text: "", images: [], attachments: [] }, setDraft: noop, skillDraft: undefined, setSkillDraft: noop, drawing: undefined, openDrawing: noop, attachToChat: noop,
  linkBanner: undefined, dismissLinkBanner: noop,
} as unknown as AppState;
const core = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : () => new Promise(() => {})) }) as unknown as CoreClient;

/** The foot row of the composer, as rendered at first (no option on, no run). */
function foot(): string {
  const html = renderToStaticMarkup(<CoreContext.Provider value={core}><AppStateContext.Provider value={app}><ChatView /></AppStateContext.Provider></CoreContext.Provider>);
  const at = html.indexOf('<div class="foot">');
  expect(at).toBeGreaterThan(-1);
  // The foot's own <div>: up to its matching </div>.
  let depth = 0;
  for (const m of html.slice(at).matchAll(/<div\b|<\/div>/g)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return html.slice(at, at + m.index! + 6);
  }
  return html.slice(at);
}

describe("the composer foot (CX03)", () => {
  it("has three function controls and Send when no option is on: +, Agent · model, the permission mode", () => {
    const f = foot();
    const controls = [...f.matchAll(/<(button|select)\b/g)];
    expect(f).toContain('class="t3-icon-btn plus-btn"');
    expect(f).toContain('class="am-chip"');
    expect(f).toContain('aria-label="Permission mode for this chat"');
    expect(f).toContain('aria-label="Send"');
    expect(controls).toHaveLength(4);
    // Nothing on: no option chip; the old selects and buttons are gone from the row.
    expect(f).not.toContain("opt-chip");
    expect(f).not.toContain('aria-label="Provider"');
    expect(f).not.toContain('aria-label="Model"');
    expect(f).not.toContain("Hand off to");
    expect(f).not.toContain("view-mode");
  });
});
