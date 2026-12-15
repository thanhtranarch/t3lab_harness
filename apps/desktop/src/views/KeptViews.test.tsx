import { readFileSync } from "node:fs";
import { Suspense, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { lazyPreload, preloadIdle } from "../core/lazyPreload";
import { useViewActive } from "../core/viewActive";
import { KeptViews } from "./KeptViews";

function Probe({ name }: { name: string }) {
  return <p>{name}:{useViewActive() ? "shown" : "hidden"}</p>;
}
const views = { drawings: () => <Probe name="drawings" />, memory: () => <Probe name="memory" />, skills: () => <Probe name="skills" /> };

describe("Kept views: switching back is instant", () => {
  it("keeps every visited view mounted and hidden, shows the current one, and mounts no view before its visit", () => {
    const html = renderToStaticMarkup(<KeptViews current="memory" visited={new Set(["drawings", "memory"])} views={views} fallback={() => "wait"} />);
    // The view left earlier is still there, hidden, and knows it is hidden (no polling, no refresh).
    expect(html).toContain('<div class="view-keep" style="display:none"><p>drawings:hidden</p></div>');
    expect(html).toContain('<div class="view-keep" style="display:contents"><p>memory:shown</p></div>');
    // Never opened: not mounted (a view may start checks when it opens).
    expect(html).not.toContain("skills");
  });

  it("switching tabs moves no view: the same element, key and place, so React keeps its DOM and state", () => {
    const visited = new Set(["drawings", "memory", "skills"]);
    type Keep = ReactElement<{ style: { display: string }; children: ReactElement<{ value: boolean; children: ReactElement<{ children: ReactElement }> }> }>;
    const tree = (current: string) => {
      const el = KeptViews({ current, visited, views, fallback: () => "wait" }) as ReactElement<{ children: Keep[] }>;
      return el.props.children.map((c) => ({ key: c.key, type: c.type, display: c.props.style.display, active: c.props.children.props.value, view: c.props.children.props.children.props.children.type }));
    };
    const a = tree("memory");
    const b = tree("skills");
    // What React compares to decide between "update in place" and "unmount, mount again".
    expect(b.map((x) => [x.key, x.type, x.view])).toEqual(a.map((x) => [x.key, x.type, x.view]));
    expect(a.map((x) => x.key)).toEqual(["drawings", "memory", "skills"]);
    // Only what shows changes, and the signal the view's timers follow.
    expect(a.map((x) => [x.display, x.active])).toEqual([["none", false], ["contents", true], ["none", false]]);
    expect(b.map((x) => [x.display, x.active])).toEqual([["none", false], ["none", false], ["contents", true]]);
  });

  it("every rail view is one of the kept views, and none opts out", () => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    for (const v of ["inbox", "today", "drawings", "models", "knowledge", "memory", "batch", "schedules", "skills", "agents", "improve", "connections", "settings"]) expect(app).toMatch(new RegExp(`^\\s+${v}: lazyPreload\\(`, "m"));
    expect(app).toContain("<KeptViews current={view} visited={visited} views={OTHER_VIEWS}");
    // No rail view is rendered only while it is the current one.
    expect(app).not.toMatch(/view === "(inbox|today|drawings|models|knowledge|memory|batch|schedules|skills|agents|improve|connections|settings)" (&&|\?) </);
  });

  it("renders a preloaded view at once, without the Suspense fallback", async () => {
    const Slow = lazyPreload(() => Promise.resolve(() => <p>slow view</p>));
    const before = renderToStaticMarkup(<Suspense fallback={<p>placeholder</p>}><Slow /></Suspense>);
    expect(before).toContain("placeholder");
    // Loaded at idle after start: the next open renders the view itself in its first frame.
    await preloadIdle((cb) => cb());
    const after = renderToStaticMarkup(<Suspense fallback={<p>placeholder</p>}><Slow /></Suspense>);
    expect(after).toContain("slow view");
    expect(after).not.toContain("placeholder");
  });
});
