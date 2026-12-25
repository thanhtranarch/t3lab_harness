import { FEATURES, resolveFeature, type FeatureContext, type FeatureRow } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { COMMANDS, commandsFor } from "../core/composer";
import { setLanguagePref } from "../i18n";
import { hiddenSurfaces } from "../core/featureSurfaces";
import { FeatureGate, FeatureOff } from "./FeatureGate";

afterEach(() => setLanguagePref("en", { remember: false }));

const rowsFor = (c: Partial<FeatureContext>): FeatureRow[] => FEATURES.map((f) => ({ id: f.id, ...resolveFeature(f.id, { policy: {}, ...c }) }));
/** Switched in this browser until FT09. */
const BROWSER = ["artifactScripts", "a2a", "groupChat", "router", "vectorMap"];

describe("what OFF hides (FT05)", () => {
  it("a new install hides nothing: the features that are off by default keep their sections", () => {
    const h = hiddenSurfaces(rowsFor({}));
    expect([...h.views.keys(), ...h.settings.keys(), ...h.panels.keys(), ...h.commands]).toEqual([]);
    expect(commandsFor(false, h.commands)).toEqual(commandsFor(false));
    expect(hiddenSurfaces(undefined).views.size).toBe(0);
  });

  it.each(FEATURES.filter((f) => !BROWSER.includes(f.id)).map((f) => [f.id, f] as const))("%s off: its view, commands and sections go", (id, f) => {
    const h = hiddenSurfaces(rowsFor({ user: { [id]: false } }));
    for (const v of f.views) expect(h.views.has(v), v).toBe(true);
    for (const c of f.commands) {
      expect(h.commands.has(c), c).toBe(true);
      expect(commandsFor(true, h.commands).map((x) => x.name)).not.toContain(c);
    }
    for (const s of f.settings) expect(h.settings.has(s), s).toBe(f.store === "features");
    for (const p of f.panels) expect(h.panels.has(p), p).toBe(f.store === "features");
  });

  it("an alias goes with its command: /team with /lead", () => {
    const names = commandsFor(true, new Set(["lead"])).map((c) => c.name);
    expect(names).not.toContain("team");
    expect(names).toHaveLength(COMMANDS.length - 2);
  });

  it("the card says why, and links to the page only where there is one", () => {
    const row = (c: Partial<FeatureContext>, id: string) => rowsFor(c).find((r) => r.id === id)!;
    const user = renderToStaticMarkup(<FeatureOff row={row({ user: { schedules: false } }, "schedules")} onOpen={() => {}} />);
    expect(user).toContain("Turned off in Settings → Features");
    expect(user).toContain("Open Features");
    const locked = renderToStaticMarkup(<FeatureOff row={row({ policy: { schedules: "off", contact: "it@company.com" } }, "schedules")} />);
    expect(locked).toContain("Managed by your organization");
    expect(locked).toContain("it@company.com");
    expect(locked).not.toContain("<button");
    expect(renderToStaticMarkup(<FeatureOff row={row({ user: { assistant: false } }, "assistant.phoneToday")} />)).toContain("Needs: Assistant");
    expect(renderToStaticMarkup(<FeatureOff row={row({ role: "viewer" }, "agentTeams")} />)).toContain("Member only");
  });

  it("says it in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(renderToStaticMarkup(<FeatureOff row={{ id: "batch", on: false }} />)).toContain("Đã tắt trong Cài đặt → Tính năng");
  });

  it("FeatureGate shows its content while on or unknown", () => {
    for (const row of [undefined, { id: "batch" as const, on: true }]) expect(renderToStaticMarkup(<FeatureGate row={row}>content</FeatureGate>)).toBe("content");
    expect(renderToStaticMarkup(<FeatureGate row={{ id: "batch", on: false }}>content</FeatureGate>)).not.toContain("content");
  });
});
