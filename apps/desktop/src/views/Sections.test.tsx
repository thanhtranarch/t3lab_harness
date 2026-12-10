import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Details, Lead, TabPanel, splitLead, tabOf } from "./Sections";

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

describe("Tabs inside a section's page", () => {
  const tabs = [{ id: "providers", label: "Providers", anchors: ["chatgpt"] }, { id: "agents", label: "Agents" }, { id: "apps", label: "Other apps", anchors: ["cli"] }];

  it("a link to a tab, or to a part inside it, finds the tab; anything else finds none", () => {
    expect(tabOf(tabs, "agents")).toBe("agents");
    expect(tabOf(tabs, "chatgpt")).toBe("providers");
    expect(tabOf(tabs, "cli")).toBe("apps");
    expect(tabOf(tabs, "autodesk")).toBeUndefined();
    expect(tabOf(tabs, undefined)).toBeUndefined();
    expect(tabOf(undefined, "agents")).toBeUndefined();
  });

  it("a tab that was never opened keeps its id for links but mounts nothing; the open one shows its body", () => {
    const closed = renderToStaticMarkup(<TabPanel id="connections-agents" label="Agents" on={false}><p>body</p></TabPanel>);
    expect(closed).toBe('<div role="tabpanel" id="connections-agents" aria-label="Agents" hidden=""></div>');
    const open = renderToStaticMarkup(<TabPanel id="connections-agents" label="Agents" on><p>body</p></TabPanel>);
    expect(open).toContain("<p>body</p>");
    expect(open).not.toContain("hidden");
  });

  it("a folded part can start open (a link asked for it)", () => {
    expect(renderToStaticMarkup(<Details summary="Agent CLI">x</Details>)).not.toContain("open");
    expect(renderToStaticMarkup(<Details summary="Agent CLI" open>x</Details>)).toContain('<details class="disclosure" open="">');
  });
});
