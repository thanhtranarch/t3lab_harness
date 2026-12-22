import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Details, Info, TabPanel, splitLead, tabOf } from "./Sections";

describe("Info: an explanation behind a button", () => {
  it("splits at the first sentence and keeps a very short first sentence with the next", () => {
    expect(splitLead("Opens closed Revit files one at a time. Nothing starts until you press Start.")).toEqual(["Opens closed Revit files one at a time.", "Nothing starts until you press Start."]);
    expect(splitLead("Optional. Agents that run in a shell can use these tools. Calls go through the same approvals.")).toEqual(["Optional. Agents that run in a shell can use these tools.", "Calls go through the same approvals."]);
    expect(splitLead("One sentence only, nothing more to show.")).toEqual(["One sentence only, nothing more to show.", ""]);
    // A dot inside a name or a version does not end the sentence.
    expect(splitLead("Runs RapidOCR (PP-OCRv6 models) and keeps v1.2 notes. The first install downloads 150 MB.")[0]).toBe("Runs RapidOCR (PP-OCRv6 models) and keeps v1.2 notes.");
  });

  it("shows only the button at first; the text is its tooltip", () => {
    const html = renderToStaticMarkup(<Info text="Only memories you add are sent." />);
    expect(html).toContain('aria-expanded="false" aria-label="About this" title="Only memories you add are sent."');
    expect(html).not.toContain("<p>");
  });

  it("is not a <button>, so a disabled fieldset does not lock it", () => {
    const html = renderToStaticMarkup(<fieldset disabled><Info text="How it works." /></fieldset>);
    expect(html).toContain('role="button" tabindex="0"');
    expect(html).not.toContain("<button");
  });

  it("short keeps the first sentence in view, and needs no button when that is all", () => {
    const html = renderToStaticMarkup(<Info short text="Let a chat website use this PC's tools. Off by default." />);
    expect(html).toContain("use this PC&#x27;s tools. </span>");
    expect(html).toContain('title="Off by default."');
    expect(renderToStaticMarkup(<Info short text="Just one line here, that is all." />)).not.toContain("info-btn");
    expect(renderToStaticMarkup(<Info short text="Short line." more={<b>Full text</b>} />)).toContain("info-btn");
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
