import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { loadArtifactAutoOpen, loadPanelOpen, loadPicks, saveArtifactAutoOpen, savePanelOpen, savePicks } from "./chatPrefs";

/** localStorage for the test (vitest runs in Node). */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe("What the chat remembers", () => {
  it("each conversation keeps its own agent, provider, model, effort and Visual or CLI", () => {
    savePicks("conv_a", { agentId: "codex" });
    savePicks("conv_b", { agentId: "native", accountId: "anthropic", model: "m1", reasoning: "high", lean: true });
    savePicks("conv_a", { lean: true });
    expect(loadPicks("conv_a")).toEqual({ agentId: "codex", lean: true });
    expect(loadPicks("conv_b")).toEqual({ agentId: "native", accountId: "anthropic", model: "m1", reasoning: "high", lean: true });
    expect(loadPicks("conv_c")).toBeUndefined();
  });

  it("the chats panel is one setting, open until closed, and survives a restart", () => {
    expect(loadPanelOpen()).toBe(true);
    savePanelOpen(false);
    expect(loadPanelOpen()).toBe(false);
    savePanelOpen(true);
    expect(loadPanelOpen()).toBe(true);
  });

  it("the artifact panel opens by itself until the user closes it, and remembers that (A10)", () => {
    expect(loadArtifactAutoOpen()).toBe(true);
    saveArtifactAutoOpen(false);
    expect(loadArtifactAutoOpen()).toBe(false);
    saveArtifactAutoOpen(true);
    expect(loadArtifactAutoOpen()).toBe(true);
  });

  it("Chat stays mounted while another view shows, so its state is there on return", () => {
    const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
    // Rendered always (hidden with display: none); the other views likewise once visited (KeptViews).
    expect(app).toMatch(/<div className="view-keep" style=\{\{ display: view === "chat" \? "contents" : "none" \}\}>\s*<ChatView \/>/);
    expect(app).toContain("<KeptViews current={view} visited={visited} views={OTHER_VIEWS}");
  });
});
