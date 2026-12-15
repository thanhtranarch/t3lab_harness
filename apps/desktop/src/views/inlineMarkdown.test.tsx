import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderMarkdownText } from "./inlineMarkdown";

const html = (text: string) => renderToStaticMarkup(<>{renderMarkdownText(text)}</>);

describe("renderMarkdownText", () => {
  it("bolds **text** and leaves the rest as text", () => {
    expect(html("Tầng L2 có **3 cửa**: D-201.")).toBe("Tầng L2 có <strong>3 cửa</strong>: D-201.");
  });
  it("renders italic, code, headings and bullets", () => {
    const out = html("# Doors\n- *two* on `L2`\n- __one__ on L3");
    expect(out).toContain('<strong class="md-heading">Doors</strong>');
    expect(out).toContain("• <em>two</em> on <code class=\"md-code\">L2</code>");
    expect(out).toContain("• <strong>one</strong> on L3");
  });
  it("keeps snake_case names and lone stars as they are", () => {
    expect(html("Set door_width to 900 * 2 mm")).toBe("Set door_width to 900 * 2 mm");
  });
  it("never turns the text into HTML", () => {
    expect(html("**<b>x</b>**")).toBe("<strong>&lt;b&gt;x&lt;/b&gt;</strong>");
  });
});
