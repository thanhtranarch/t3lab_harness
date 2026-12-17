import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClampedText, clampLines } from "./ClampedText";
import { NoteRow } from "./NoteRow";

describe("compact thread (CX05)", () => {
  it("a 300-line tool result shows 12 lines and Show all (300 lines)", () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(clampLines(text)).toMatchObject({ total: 300, cut: true });
    const html = renderToStaticMarkup(<ClampedText text={text} />);
    expect(html).toContain("line 12</pre>");
    expect(html).not.toContain("line 13");
    expect(html).toContain(">Show all (300 lines)<");
  });

  it("a short result shows as it is, with no button; a trailing newline is not a line", () => {
    expect(clampLines("a\nb\n")).toEqual({ shown: "a\nb\n", total: 2, cut: false });
    expect(renderToStaticMarkup(<ClampedText text={"a\nb"} />)).not.toContain("<button");
  });

  it("every note is one muted row with an icon, never a card", () => {
    const html = renderToStaticMarkup(<NoteRow icon="arrow-swap">Switched to the cloud model</NoteRow>);
    expect(html).toBe('<div class="note-row" role="note"><i class="codicon codicon-arrow-swap" aria-hidden="true"></i><span class="note-row-text">Switched to the cloud model</span></div>');
  });
});
