import { FEATURES, resolveFeature, type FeatureContext, type FeatureRow } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { demoFeatures, demoFeatureSwitches } from "../demo/features";
import { setLanguagePref } from "../i18n";
import { FeaturesView } from "./FeaturesSettings";

afterEach(() => setLanguagePref("en", { remember: false }));

const rowsFor = (c: Partial<FeatureContext>): FeatureRow[] => FEATURES.map((f) => ({ id: f.id, ...resolveFeature(f.id, { policy: {}, ...c }) }));
const render = (rows: FeatureRow[]) => renderToStaticMarkup(<FeaturesView rows={rows} onTurn={() => {}} onOpen={() => {}} />);
/** The markup of one feature's row. */
const rowOf = (html: string, id: string) => new RegExp(`<li data-feature="${id.replaceAll(".", "\\.")}">.*?</li>`).exec(html)![0];

describe("Settings → Features", () => {
  it("free: every feature is listed once, parts and sources under the assistant, no lock", () => {
    const html = render(demoFeatures().features);
    for (const f of FEATURES) expect(html.split(`data-feature="${f.id}"`), f.id).toHaveLength(2);
    expect(rowOf(html, "schedules")).toMatch(/role="switch" aria-checked="true" aria-label="Scheduled checks"/);
    expect(rowOf(html, "schedules")).not.toContain("disabled");
    expect(rowOf(html, "assistant.source.outlook")).toContain("feature-row--sub");
    expect(html.indexOf('data-feature="assistant.source.folder"')).toBeLessThan(html.indexOf('data-feature="schedules"'));
    expect(html).not.toContain("t3-tag");
    expect(rowOf(html, "groupChat")).toContain('role="switch" aria-checked="false"');
    // Artifact scripts warn before they turn on: the row links to that switch, no second one.
    expect(rowOf(html, "artifactScripts")).not.toContain('role="switch"');
    expect(rowOf(html, "artifactScripts")).toContain("Settings of");
  });

  it("policy: the switch is locked and says who decides, with the contact", () => {
    const row = rowOf(render(rowsFor({ policy: { schedules: "off", contact: "it@company.com" } })), "schedules");
    expect(row).toContain("Managed by your organization");
    expect(row).toContain("it@company.com");
    expect(row).toMatch(/aria-checked="false"[^>]*disabled=""/);
  });

  it("role: a Viewer sees the lowest role, a team-wide off says so", () => {
    expect(rowOf(render(rowsFor({ role: "viewer" })), "desktopControl")).toContain("Member only");
    expect(rowOf(render(rowsFor({ team: ["batch"] })), "batch")).toContain("Off for the team");
  });

  it("parent: with the assistant off its parts and sources say what they need", () => {
    const html = render(rowsFor({ user: { assistant: false } }));
    for (const id of ["assistant.brief", "assistant.source.folder"]) {
      expect(rowOf(html, id)).toContain("Needs: Assistant");
      expect(rowOf(html, id)).toContain('disabled=""');
    }
    expect(rowOf(html, "assistant")).not.toContain("disabled");
  });

  it("says it in Vietnamese too", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(rowOf(render(rowsFor({ user: { assistant: false } })), "assistant.brief")).toContain("Cần: Trợ lý");
  });

  it("the demo answers features.get, and a switch changes in memory with its parts; a locked one is refused", () => {
    const demo = demoFeatureSwitches();
    expect(demo.answer("features.get", {})).toEqual({ result: demoFeatures() });
    expect(demo.refusal("assistant.cards")).toBeUndefined();
    const off = demo.answer("features.set", { id: "assistant", on: false });
    expect(off?.changed).toBe(true);
    expect(off?.result.features.find((f) => f.id === "assistant")).toEqual({ id: "assistant", on: false, user: false });
    expect(off?.result.features.find((f) => f.id === "assistant.team")).toEqual({ id: "assistant.team", on: false, lockedBy: "parent" });
    expect(demo.answer("features.get", {})?.result).toEqual(off?.result);
    expect(demo.answer("features.set", { id: "assistant.team", on: true })).toBeUndefined();
    expect(demo.answer("features.set", { id: "nope", on: true })).toBeUndefined();
    // As the Core: the function's calls are refused, its own settings answer, and a Labs function answers until decided.
    expect(demo.refusal("assistant.cards")).toEqual({ code: "forbidden", message: "Turned off in Settings → Features." });
    expect(demo.refusal("assistant.settings.get")).toBeUndefined();
    expect(demo.refusal("group.run")).toBeUndefined();
    // Another page of the demo starts from the defaults.
    expect(demoFeatureSwitches().answer("features.get", {})?.result).toEqual(demoFeatures());
  });
});
