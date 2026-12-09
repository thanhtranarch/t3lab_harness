import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LicensesList, LicensesPanel, type ThirdPartyNotices } from "./LicensesPanel";

const notices: ThirdPartyNotices = {
  format: "t3lab-third-party",
  shipped: [
    { name: "web-ifc", version: "0.0.79", license: "MPL-2.0", parts: ["UI"], texts: [{ file: "LICENSE", text: 0 }] },
    { name: "three", version: "0.187.0", license: "MIT", parts: ["UI"], texts: [{ file: "LICENSE", text: 1 }] },
  ],
  downloaded: [{ group: "Knowledge worker", name: "ifcopenshell", version: "0.9.0.post1", license: "LGPL-3.0-or-later", note: "Runs as a separate process." }],
  texts: ["Mozilla Public License Version 2.0", "The MIT License"],
};

describe("Settings → About → Licences", () => {
  it("lists shipped parts with their full texts and the downloaded parts separately", () => {
    const html = renderToStaticMarkup(<LicensesList notices={notices} />);
    expect(html).toContain("Shipped with the app (2)");
    expect(html).toContain("Downloaded on your click (1)");
    expect(html).toContain("Mozilla Public License Version 2.0");
    expect(html).toContain("LGPL-3.0-or-later");
    expect(html).toContain("Runs as a separate process.");
  });

  it("filters by name or licence", () => {
    const html = renderToStaticMarkup(<LicensesList notices={notices} initialQuery="mit" />);
    expect(html).toContain("three");
    expect(html).not.toContain("web-ifc");
    expect(html).not.toContain("ifcopenshell");
    expect(renderToStaticMarkup(<LicensesList notices={notices} initialQuery="zzz" />)).toContain("Nothing matches");
  });

  it("loads nothing until opened", () => {
    expect(renderToStaticMarkup(<LicensesPanel />)).toContain("Show licences");
  });

  it("states the app's own licence, the missing warranty and where the source is", () => {
    const html = renderToStaticMarkup(<LicensesPanel />);
    expect(html).toContain("GPL-3.0-or-later");
    expect(html).toContain("NO WARRANTY");
    expect(html).toContain("https://github.com/thanhtranarch/t3lab_harness");
  });
});
