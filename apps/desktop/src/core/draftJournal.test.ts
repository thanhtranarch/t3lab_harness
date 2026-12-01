import { describe, expect, it } from "vitest";
import { DRAFT_IMAGE_BUDGET, draftKeyFor, fromStored, toStored } from "./draftJournal";

describe("draft journal (P4)", () => {
  it("stores text and chips, drops failed chips, clears an empty draft", () => {
    const ref = { kind: "file", path: "a.md" } as never;
    const stored = toStored({ text: "check L2 doors", images: [], attachments: [{ key: "a", ref }, { key: "b", ref, error: "gone" }] });
    expect(stored).toEqual({ text: "check L2 doors", images: [], attachments: [{ key: "a", ref }] });
    expect(fromStored(stored)).toEqual({ text: "check L2 doors", images: [], attachments: [{ key: "a", ref }] });
    expect(toStored({ text: "  ", images: [], attachments: [] })).toBeNull();
  });

  it("leaves large images out and refuses things that are not drafts", () => {
    const big = { mediaType: "image/png" as const, data: "x".repeat(DRAFT_IMAGE_BUDGET + 1) };
    expect(toStored({ text: "t", images: [big], attachments: [] })).toMatchObject({ images: [] });
    expect(fromStored(null)).toBeUndefined();
    expect(fromStored({ text: 3 })).toBeUndefined();
    expect(fromStored({ text: "", images: [{ nope: 1 }], attachments: [] })).toBeUndefined();
  });
});

describe("drafts per chat", () => {
  it("each chat has its own key; a new chat uses the desktop key", () => {
    expect(draftKeyFor(undefined)).toBe("desktop");
    expect(draftKeyFor("conv_1")).toBe("desktop:conv_1");
    expect(draftKeyFor("x".repeat(200))).toHaveLength(100);
  });
});
