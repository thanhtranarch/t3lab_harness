import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ViewBody, ViewHeader, ViewShell } from "./ViewShell";
import { ViewSkeleton } from "./ViewSkeleton";

const here = dirname(fileURLToPath(import.meta.url));
const appSource = readFileSync(join(here, "../App.tsx"), "utf8");
const css = readFileSync(join(here, "../app.css"), "utf8");

/** The rail views as App.tsx lists them: id, file and export. Chat is the workspace, not a page. */
const RAIL_VIEWS = [...appSource.matchAll(/^\s+(\w+): lazyPreload\(\(\) => import\("\.\/views\/(\w+)"\)\.then\(\(m\) => m\.(\w+)\)\),$/gm)].map((m) => ({ id: m[1]!, file: m[2]!, name: m[3]! }));
const SIDE_VIEWS = new Set([...(appSource.match(/const SIDE_VIEWS[^\n]*new Set<View>\(\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]!));

/** A Core that has not answered yet: every call waits, so a view renders its first frame. */
const waiting = new Proxy({}, { get: (_t, key) => (key === "call" ? () => new Promise(() => {}) : () => () => {}) }) as unknown as CoreClient;
const project = { id: "p1", name: "Riverside", rootFolder: "D:/Projects/Riverside" };
const app = new Proxy({ view: "inbox", projectId: "p1", projects: [project], project, draft: { text: "", images: [], attachments: [] } } as Record<string, unknown>, {
  get: (t, key: string) => (key in t ? t[key] : () => {}),
}) as unknown as AppState;

const render = (View: ComponentType) =>
  renderToStaticMarkup(
    <CoreContext.Provider value={waiting}>
      <AppStateContext.Provider value={app}>
        <View />
      </AppStateContext.Provider>
    </CoreContext.Provider>,
  );

const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("The view shell: one layout for every rail view", () => {
  const g = globalThis as unknown as { location?: unknown };
  const had = g.location;
  beforeAll(() => { g.location = { hash: "", pathname: "/", search: "" }; });
  afterAll(() => { g.location = had; });

  it("App.tsx lists the thirteen views beside Chat", () => {
    expect(RAIL_VIEWS.map((v) => v.id)).toEqual(["inbox", "grid", "drawings", "models", "knowledge", "memory", "batch", "schedules", "skills", "agents", "improve", "connections", "settings"]);
  });

  it.each(RAIL_VIEWS)("$id renders inside the shell: one frame, one main tile, one header, then the body", async ({ id, file, name }) => {
    const mod = (await import(`../views/${file}.tsx`)) as Record<string, ComponentType>;
    const html = render(mod[name]!);
    // The frame is the root of the view, in its variant.
    expect(html.startsWith('<div class="vs main-span"')).toBe(true);
    expect(html).toContain(`data-variant="${SIDE_VIEWS.has(id) ? "side" : "single"}"`);
    expect(count(html, /<aside [^>]*class="t3-tile vs-side"/g)).toBe(SIDE_VIEWS.has(id) ? 1 : 0);
    // One main tile shows (Connections and Settings keep their visited sections hidden), and it is the scroll container.
    expect(count(html, /<main class="t3-tile scroll-view vs-main[^"]*"(?![^>]*hidden)/g)).toBe(1);
    // Its content column starts with the header (one h1: the title), then the body.
    expect(html).toMatch(/<main class="t3-tile scroll-view vs-main[^"]*"[^>]*><div class="vs-col"><header class="vs-head"><h1 class="vs-title t3-display"/);
    expect(count(html, /<header class="vs-head">/g)).toBe(1);
    expect(count(html, /<h1/g)).toBe(1);
    expect(html).toMatch(/<\/header>(<div class="vs-more[^"]*">.*?<\/div>)?<div class="vs-body/);
    // No view brings its own tile, page padding or title beside the shell's.
    expect(html).not.toMatch(/<(?!main class="t3-tile scroll-view vs-main|div class="vs main-span"|aside [^>]*class="t3-tile vs-side")[a-z]+ [^>]*class="[^"]*\b(main-span|scroll-view|t3-tile)\b/);
  });

  it("the placeholder of a view that is still loading is the same shell, in the view's variant", () => {
    const single = renderToStaticMarkup(<ViewSkeleton label="Loading" view="memory" />);
    expect(single).toContain('class="vs main-span view-skel" data-view="memory" data-variant="single"');
    expect(single).toContain('<div class="vs-col"><div class="vs-head"');
    expect(single).toContain('<div class="vs-body">');
    const side = renderToStaticMarkup(<ViewSkeleton label="Loading" view="batch" side />);
    expect(side).toContain('data-variant="side"');
    expect(side).toContain('class="t3-tile vs-side"');
  });

  it("the header keeps its shape whatever it holds: title, sub-line, actions", () => {
    const bare = renderToStaticMarkup(<ViewShell view="x" label="X"><ViewHeader title="Title" /><ViewBody>body</ViewBody></ViewShell>);
    expect(bare).toContain('<header class="vs-head"><h1 class="vs-title t3-display" title="Title">Title</h1><div class="vs-actions"></div></header><div class="vs-body">body</div>');
    const full = renderToStaticMarkup(
      <ViewShell view="x" label="X" side={<div className="side-head" />}>
        <ViewHeader title="Title" lead="Opens closed Revit files one at a time. Nothing starts until you press Start." actions={<button>Go</button>} />
        <ViewBody>body</ViewBody>
      </ViewShell>,
    );
    // The first sentence is the sub-line; the rest waits behind "Learn more", under the header.
    expect(full).toContain('<span class="vs-sub-text">Opens closed Revit files one at a time.</span><button type="button" class="learn-more" aria-expanded="false">Learn more</button>');
    expect(full).not.toContain("Nothing starts until you press Start.");
    // With a side list, the header carries the button that opens it on a narrow window.
    expect(full).toMatch(/<div class="vs-actions"><button type="button" class="t3-icon-btn vs-side-toggle" aria-expanded="false" aria-controls="[^"]+" title="Show the list">/);
    expect(bare).not.toContain("vs-side-toggle");
  });

  it("the layout numbers are the shell's alone: fixed header height, one column, a stable scrollbar gutter", () => {
    expect(css).toMatch(/\.vs-head \{[^}]*grid-template-rows: 32px 20px;[^}]*height: 56px;/);
    expect(css).toMatch(/\.vs-main \{[^}]*scrollbar-gutter: stable;/);
    expect(css).toMatch(/\.vs-col \{ max-width: var\(--vs-col\); \}/);
    expect(css).toMatch(/\.vs\[data-variant="side"\] \{ grid-template-columns: var\(--side-w, 248px\) minmax\(0, 1fr\); \}/);
    // The one-off page widths and paddings of single views are gone.
    for (const old of ["--page-col", ".sect-body > *", ".inbox-view > *", ".memory-view > *", ".batch-new, .batch-detail", ".sched-detail, .sched-needs", ".mdl-grid", ".dwg-main"]) expect(css).not.toContain(old);
  });

  it("the rail: the badge lies over the button, and the selected state changes colour only", () => {
    expect(css).toMatch(/\.rail-btn \{ width: 40px; height: 40px;/);
    expect(css).toMatch(/\.rail-badge \{ position: absolute;/);
    const selected = css.match(/\.rail-btn\[aria-current="true"\] \{([^}]*)\}/)?.[1] ?? "";
    expect(selected.split(";").map((d) => d.split(":")[0]!.trim()).filter(Boolean).sort()).toEqual(["background", "color"]);
  });
});
