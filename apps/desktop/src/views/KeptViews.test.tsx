import { Suspense } from "react";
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
