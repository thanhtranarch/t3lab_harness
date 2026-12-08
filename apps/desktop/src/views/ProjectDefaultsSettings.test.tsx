import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { ProjectDefaultsView } from "./ProjectDefaultsSettings";

const disciplines = [{ id: "arc", code: "ARC", name: "Architecture" }];
const presets = [{ id: "preset-door", name: "Door checker" }];

describe("project defaults settings", () => {
  it("shows the user's own defaults", () => {
    const html = renderToStaticMarkup(<ProjectDefaultsView ui={{ defaultDiscipline: "arc", defaultAgentPreset: "preset-door" }} disciplines={disciplines} presets={presets} />);
    expect(html).toContain("Default discipline");
    expect(html).toContain("Default agent preset");
    expect(html).toMatch(/<option value="arc"[^>]*selected/);
    expect(html).toMatch(/<option value="preset-door"[^>]*selected/);
  });

  it("keeps a value whose preset no longer exists visible, and is disabled while loading", () => {
    expect(renderToStaticMarkup(<ProjectDefaultsView ui={{ defaultAgentPreset: "preset-gone" }} presets={presets} />)).toContain("preset-gone");
    expect(renderToStaticMarkup(<ProjectDefaultsView />)).toContain("disabled");
  });

  it("has Vietnamese text for every key", () => {
    expect(Object.keys(vi.projectDefaults).sort()).toEqual(Object.keys(en.projectDefaults).sort());
  });
});
