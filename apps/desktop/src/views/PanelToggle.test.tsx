import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatTabs, PanelToggle } from "./LiveView";

describe("chats panel toggle and chat tabs", () => {
  it("is one button whose icon's left half is lit while the panel is open", () => {
    const open = renderToStaticMarkup(<PanelToggle open onToggle={() => {}} />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('aria-controls="chat-sidebar"');
    expect(open).toContain("panel-toggle--open");
    expect(open).toContain("Ctrl+B");
    const closed = renderToStaticMarkup(<PanelToggle open={false} onToggle={() => {}} />);
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("panel-toggle--open");
    // The same element either way: only its state changes, so it keeps its place.
    expect(closed.replace(/ panel-toggle--open|aria-expanded="\w+"|aria-label="[^"]*"|title="[^"]*"/g, ""))
      .toBe(open.replace(/ panel-toggle--open|aria-expanded="\w+"|aria-label="[^"]*"|title="[^"]*"/g, ""));
  });

  it("offers Chat, Live graph and Sequence", () => {
    const html = renderToStaticMarkup(<ChatTabs tab="chat" onTab={() => {}} replaying={false} />);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain("Live graph");
    expect(html).toContain("Sequence");
  });

  it("as icons in the panel's head row, each named in its tooltip and for screen readers", () => {
    const html = renderToStaticMarkup(<ChatTabs tab="graph" onTab={() => {}} replaying={false} icons />);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Live graph" title="Live graph"');
    expect(html).toContain('aria-label="Sequence" title="Sequence"');
    expect(html).toMatch(/aria-pressed="true" aria-label="Live graph"/);
    expect(html).toContain("codicon-type-hierarchy");
    expect(html).not.toContain(">Live graph<");
  });
});
