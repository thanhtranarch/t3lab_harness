import { describe, expect, it } from "vitest";
import { holdsFocus } from "./composerFocus";

/** An element that matches the selector when its own selector is one of the list's. */
const el = (own: string) => ({ closest: (list: string) => (list.split(", ").includes(own) ? {} : null) }) as unknown as Element;

describe("holdsFocus: what the message box does not take the focus from", () => {
  it("fields, dialogs (an approval card is one), menus and lists", () => {
    for (const own of ["input", "textarea", "select", "dialog", "[role=dialog]", "[role=alertdialog]", "[role=menu]"]) expect(holdsFocus(el(own))).toBe(true);
  });
  it("not buttons, the page or nothing", () => {
    expect(holdsFocus(el("button"))).toBe(false);
    expect(holdsFocus(el("body"))).toBe(false);
    expect(holdsFocus(null)).toBe(false);
  });
});
