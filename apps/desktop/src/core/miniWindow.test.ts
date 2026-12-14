import { describe, expect, it } from "vitest";
import { MINI_LABEL_PREFIX, miniChatOfLabel, prepareDrag, startDrag } from "./miniWindow";

describe("mini window labels (MW1)", () => {
  it("reads the chat id from a mini window's label", () => {
    expect(miniChatOfLabel(`${MINI_LABEL_PREFIX}conv_01HZX3Y9K2`)).toBe("conv_01HZX3Y9K2");
  });

  it("is undefined for the main window and for labels that are not a plain chat id", () => {
    for (const label of [undefined, "main", "mini-", "mini-a/b", "mini-a b", "mini-../x", `mini-${"a".repeat(129)}`, "minix-conv_1"]) {
      expect(miniChatOfLabel(label)).toBeUndefined();
    }
  });
});

describe("dragging the mini window (no title bar)", () => {
  it("does nothing outside the Shell", () => {
    expect(() => {
      prepareDrag();
      startDrag();
    }).not.toThrow();
  });
});
