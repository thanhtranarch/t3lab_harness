import { describe, expect, it } from "vitest";
import { chatShortcut } from "./chatShortcuts";

describe("chat keyboard shortcuts (W.2.4)", () => {
  it("Ctrl+N starts a new chat, Cmd+N too", () => {
    expect(chatShortcut({ key: "n", ctrlKey: true })).toBe("newChat");
    expect(chatShortcut({ key: "N", metaKey: true })).toBe("newChat");
  });

  it("Ctrl+. stops the run", () => {
    expect(chatShortcut({ key: ".", ctrlKey: true })).toBe("stop");
  });

  it("Ctrl+/ opens the help", () => {
    expect(chatShortcut({ key: "/", ctrlKey: true })).toBe("help");
  });

  it("Ctrl+Shift+A goes to the agent picker", () => {
    expect(chatShortcut({ key: "A", ctrlKey: true, shiftKey: true })).toBe("agents");
    expect(chatShortcut({ key: "a", ctrlKey: true })).toBeUndefined();
  });

  it("Alt+Up edits the last queued message", () => {
    expect(chatShortcut({ key: "ArrowUp", altKey: true })).toBe("editLast");
    expect(chatShortcut({ key: "ArrowUp" })).toBeUndefined();
    expect(chatShortcut({ key: "ArrowUp", altKey: true, ctrlKey: true })).toBeUndefined();
    expect(chatShortcut({ key: "ArrowDown", altKey: true })).toBeUndefined();
  });

  it("Ctrl+B still toggles the chats panel, but not with Shift", () => {
    expect(chatShortcut({ key: "b", ctrlKey: true })).toBe("panel");
    expect(chatShortcut({ key: "B", metaKey: true })).toBe("panel");
    expect(chatShortcut({ key: "b", ctrlKey: true, shiftKey: true })).toBeUndefined();
  });

  it("plain keys and other modifiers do nothing", () => {
    expect(chatShortcut({ key: "n" })).toBeUndefined();
    expect(chatShortcut({ key: "n", ctrlKey: true, altKey: true })).toBeUndefined();
    expect(chatShortcut({ key: "Enter" })).toBeUndefined();
  });
});
