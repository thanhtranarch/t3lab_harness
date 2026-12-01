import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Lead, splitLead } from "./Sections";

describe("Lead: one short line, the rest behind Learn more", () => {
  it("splits at the first sentence and keeps a very short first sentence with the next", () => {
    expect(splitLead("Opens closed Revit files one at a time. Nothing starts until you press Start.")).toEqual(["Opens closed Revit files one at a time.", "Nothing starts until you press Start."]);
    expect(splitLead("Optional. Agents that run in a shell can use these tools. Calls go through the same approvals.")).toEqual(["Optional. Agents that run in a shell can use these tools.", "Calls go through the same approvals."]);
    expect(splitLead("One sentence only, nothing more to show.")).toEqual(["One sentence only, nothing more to show.", ""]);
    // A dot inside a name or a version does not end the sentence.
    expect(splitLead("Runs RapidOCR (PP-OCRv6 models) and keeps v1.2 notes. The first install downloads 150 MB.")[0]).toBe("Runs RapidOCR (PP-OCRv6 models) and keeps v1.2 notes.");
  });

  it("shows the toggle only when there is more to read, and keeps the rest closed at first", () => {
    const html = renderToStaticMarkup(<Lead text="Short facts the assistant gets at the start of every chat. Only memories you add are sent." />);
    expect(html).toContain("Short facts the assistant gets at the start of every chat.");
    expect(html).toContain("Learn more");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Only memories you add are sent.");
    expect(renderToStaticMarkup(<Lead text="Just one line here, that is all." />)).not.toContain("Learn more");
    expect(renderToStaticMarkup(<Lead text="Short line." more={<b>Full text</b>} />)).toContain("Learn more");
  });
});
