import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ArtifactType, ArtifactVersionInfo } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { artifactFile, SAVED_HTML_CSP, withMetaCsp } from "../core/artifactSave";
import { frameTheme } from "../core/artifactTheme";
import { t as translate } from "../i18n";
import { ArtifactCard } from "./ArtifactCard";
import { ArtifactBody, ArtifactPanel, OlderVersionBar, SaveHtmlConfirm, VersionSwitcher, artifactView, hasPreviewSwitch, stepVersion } from "./ArtifactPanel";

// Components are called as plain functions below to press their buttons: give them a hook-free i18n.
vi.mock("../i18n", async (orig) => {
  const m = await orig<typeof import("../i18n")>();
  return { ...m, useT: () => m.t, useLang: () => "en" as const };
});

// The pill needs a layout effect, which has no meaning in a server render.
vi.mock("./Segmented", () => ({ Segmented: ({ children }: { children: ReactNode }) => <div className="t3-seg">{children}</div> }));

const theme = frameTheme("dark");
const ORIGIN = "http://127.0.0.1:41234";
const ID = "art_01ARZ3NDEKTSV4RRFFQ69G5FAV";

const ver = (n: number): ArtifactVersionInfo => ({
  version: n,
  bytes: 10,
  sha256: "a".repeat(64),
  createdAt: "2026-05-01T09:30:00.000Z",
  author: { kind: "agent", id: "agent-1", label: "Revit helper" },
});
const versions = [1, 2, 3, 4, 5].map(ver);

type Artifact = Parameters<typeof ArtifactPanel>[0]["artifact"];
const art = (type: ArtifactType, extra: Partial<Artifact> = {}): Artifact => ({ id: ID, title: "Door schedule", type, latestVersion: 5, ...extra });

function panel(type: ArtifactType, text: string | undefined, extra: Partial<Parameters<typeof ArtifactPanel>[0]> = {}) {
  return renderToStaticMarkup(
    <ArtifactPanel artifact={art(type)} versions={versions} version={5} text={text} origin={ORIGIN} theme={theme} onVersion={() => {}} onRestore={() => {}} onClose={() => {}} {...extra} />,
  );
}

/** Finds every element in a returned element tree whose props satisfy `pick`. */
function find(node: ReactNode, pick: (el: ReactElement) => boolean, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, pick, out));
  else if (node && typeof node === "object" && "props" in node) {
    const el = node as ReactElement<{ children?: ReactNode }>;
    if (pick(el)) out.push(el);
    find(el.props.children, pick, out);
  }
  return out;
}

describe("each type picks the right view", () => {
  it("maps type and mode to a view", () => {
    expect(artifactView("markdown", "preview")).toBe("frame");
    expect(artifactView("svg", "preview")).toBe("frame");
    expect(artifactView("html", "preview")).toBe("frame");
    expect(artifactView("csv", "preview")).toBe("table");
    expect(artifactView("code", "preview")).toBe("code");
    expect(artifactView("mermaid", "preview")).toBe("frame");
    for (const type of ["markdown", "svg", "html", "csv", "code", "mermaid"] as const) expect(artifactView(type, "source")).toBe("code");
  });

  it("markdown goes through markdownToHtml into the frame; the text is not in the app's document", () => {
    const html = panel("markdown", "# Title\n\n<script>alert(1)</script>");
    expect(html).toContain("<iframe");
    expect(html).not.toContain("alert(1)");
  });

  it("svg and html go to the frame", () => {
    for (const type of ["svg", "html"] as const) {
      const html = panel(type, "<b>MARKER</b>");
      expect(html).toContain("<iframe");
      expect(html).not.toContain("MARKER");
    }
  });

  it("csv is a table of text nodes, with a note when rows are cut", () => {
    const html = panel("csv", "name,count\n<b>x</b>,2\n");
    expect(html).toContain("<table");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<iframe");
    const cut = renderToStaticMarkup(<ArtifactBody type="csv" title="t" text={`a\n${"1\n".repeat(5005)}`} mode="preview" origin={ORIGIN} scripts={false} theme={theme} />);
    expect(cut).toContain("more rows");
  });

  it("code is CodeBlock, with its language", () => {
    const html = panel("code", "print(1)", { artifact: art("code", { language: "python" }) });
    expect(html).toContain("code-block");
    expect(html).toContain("python");
    expect(html).not.toContain("<iframe");
  });

  it("mermaid goes to the frame (A11): the source is not in the app's document", () => {
    const html = panel("mermaid", "graph TD; MARKER-->B");
    expect(html).toContain("<iframe");
    expect(html).not.toContain("MARKER");
    expect(html).not.toContain("code-block");
    expect(html).toContain(">Source<"); // Preview / Source switch
  });

  it("mermaid's Source view is the text in CodeBlock", () => {
    const src = renderToStaticMarkup(<ArtifactBody type="mermaid" title="t" text="graph TD; A-->B" mode="source" origin={ORIGIN} scripts={false} theme={theme} />);
    expect(src).toContain("code-block");
    expect(src).toContain("A--&gt;B");
    expect(src).not.toContain("<iframe");
  });

  it("shows the Preview / Source switch only where they differ", () => {
    expect(hasPreviewSwitch("markdown")).toBe(true);
    expect(hasPreviewSwitch("code")).toBe(false);
    expect(hasPreviewSwitch("mermaid")).toBe(true);
    expect(panel("html", "x")).toContain(">Source<");
    expect(panel("code", "x")).not.toContain(">Source<");
  });

  it("shows loading, error and deleted states without a frame", () => {
    expect(panel("html", undefined)).toContain("Loading");
    expect(panel("html", undefined, { loadError: true })).toContain("could not be loaded");
    const gone = panel("html", undefined, { artifact: art("html", { deletedAt: "2026-05-02T00:00:00.000Z" }) });
    expect(gone).toContain("was deleted");
    expect(gone).not.toContain("<iframe");
    expect(gone).not.toContain("Written by an AI model");
  });
});

describe("the warning bar", () => {
  it("shows only for html", () => {
    for (const type of ["markdown", "code", "csv", "svg", "mermaid"] as const) expect(panel(type, "x")).not.toContain("Written by an AI model");
    const html = panel("html", "<p>x</p>");
    expect(html).toContain("Written by an AI model. Not part of T3Lab. Do not type passwords or keys here.");
    expect(html).toMatch(/role="note"/);
    expect(/<p class="art-panel__warn"[^>]*>.*?<\/p>/.exec(html)?.[0]).not.toContain("<button");
  });
});

describe("versions", () => {
  it("steps over a sparse list", () => {
    const sparse = [ver(3), ver(7), ver(9)];
    expect(stepVersion(sparse, 7, -1)).toBe(3);
    expect(stepVersion(sparse, 7, 1)).toBe(9);
    expect(stepVersion(sparse, 3, -1)).toBeUndefined();
    expect(stepVersion(sparse, 9, 1)).toBeUndefined();
    expect(stepVersion(sparse, 4, 1)).toBeUndefined();
  });

  it("renders v{n} of {total} with author and time, and disables the ends", () => {
    const html = renderToStaticMarkup(<VersionSwitcher versions={versions} version={1} onVersion={() => {}} />);
    expect(html).toContain("v1 of 5");
    expect(html).toContain("by Revit helper");
    expect(html).toMatch(/aria-label="Previous version" disabled/);
    expect(html).not.toMatch(/aria-label="Next version" disabled/);
  });

  it("the switcher calls back with the neighbouring version", () => {
    // Call the component as a function (its only hooks are i18n's) and press the buttons in the tree.
    const calls: number[] = [];
    const tree = VersionSwitcher({ versions, version: 3, onVersion: (n) => calls.push(n) });
    const buttons = find(tree, (el) => el.type === "button");
    expect(buttons).toHaveLength(2);
    (buttons[0]!.props as { onClick: () => void }).onClick();
    (buttons[1]!.props as { onClick: () => void }).onClick();
    expect(calls).toEqual([2, 4]);
  });

  it("offers Restore only on an older version, and it calls back with that version", () => {
    expect(panel("markdown", "x", { version: 5 })).not.toContain("Restore this version");
    expect(panel("markdown", "x", { version: 3 })).toContain("Restore this version");
    const calls: string[] = [];
    const tree = OlderVersionBar({ onRestore: () => calls.push("restore") });
    const [button] = find(tree, (el) => el.type === "button");
    (button!.props as { onClick: () => void }).onClick();
    expect(calls).toEqual(["restore"]);
  });
});

describe("Save as file", () => {
  it("names the file by title and type", () => {
    expect(artifactFile({ title: "Door schedule", type: "csv" }, "a").name).toBe("Door-schedule.csv");
    expect(artifactFile({ title: "Tool", type: "code", language: "python" }, "a").name).toBe("Tool.py");
    expect(artifactFile({ title: "Plan", type: "mermaid" }, "a").name).toBe("Plan.mmd");
  });

  it("leaves other text alone", () => {
    expect(artifactFile({ title: "x", type: "svg" }, "<svg/>").content).toBe("<svg/>");
    expect(artifactFile({ title: "x", type: "markdown" }, "# a").content).toBe("# a");
  });

  it("guards the formula cells of a CSV file, and keeps its numbers", () => {
    expect(artifactFile({ title: "x", type: "csv" }, "Mark,Offset\n=1+1,-150\n").content).toBe("Mark,Offset\n'=1+1,-150\n");
  });

  it("starts the head of a saved .html with the meta CSP", () => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${SAVED_HTML_CSP}">`;
    expect(artifactFile({ title: "x", type: "html" }, "<html><head><title>t</title></head><body>b</body></html>").content).toBe(`<html><head>${meta}<title>t</title></head><body>b</body></html>`);
    expect(withMetaCsp(`<HEAD lang="en"><title>t</title></HEAD>`).startsWith(`<HEAD lang="en">${meta}`)).toBe(true);
    expect(withMetaCsp("<html><body>b</body></html>")).toBe(`<html><head>${meta}</head><body>b</body></html>`);
    const bare = withMetaCsp("<p>hi</p>");
    expect(bare).toBe(`<!doctype html><html><head>${meta}</head><body><p>hi</p></body></html>`);
  });

  it("the CSP has no way out: no connect, frame, form or base", () => {
    for (const d of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'", "object-src 'none'"]) expect(SAVED_HTML_CSP).toContain(d);
  });

  it("matches the content frame's own rules in the Core (scripts on)", () => {
    const src = readFileSync(fileURLToPath(new URL("../../../core/src/artifacts/framePage.ts", import.meta.url)), "utf8");
    const body = src.slice(src.indexOf("export function artifactContentCsp"), src.indexOf("].join", src.indexOf("export function artifactContentCsp")));
    const core = [...body.matchAll(/^\s+(?:scripts \? )?"([^"]+)"/gm)].map((m) => m[1]);
    const mine = SAVED_HTML_CSP.split("; ");
    // The Core's list has script-src as a ternary; every other directive must be the same, in order.
    expect(core.filter((d) => !d!.startsWith("script-src"))).toEqual(mine.filter((d) => !d.startsWith("script-src")));
    expect(body).toContain(`"script-src 'unsafe-inline'"`);
    expect(mine).toContain("script-src 'unsafe-inline'");
  });

  it("html asks first with the warning text; other types save at once", () => {
    const html = renderToStaticMarkup(<SaveHtmlConfirm onConfirm={() => {}} onCancel={() => {}} />);
    expect(html).toContain("An AI model wrote this page. It runs scripts when you open it in a browser.");
    expect(panel("html", "x")).not.toContain("It runs scripts when you open it");
  });

  it("saves through a Blob download", () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const click = vi.fn();
    const anchor: Record<string, unknown> = { click, remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => anchor, body: { append: vi.fn() } });
    return import("../core/artifactSave").then(({ saveArtifactFile }) => {
      saveArtifactFile({ name: "a.csv", mime: "text/csv;charset=utf-8", content: "a" });
      expect(anchor.download).toBe("a.csv");
      expect(click).toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });
});

describe("Save as PDF (A17)", () => {
  it("shows only for markdown and only with the callback", () => {
    const onSavePdf = () => {};
    expect(panel("markdown", "# x", { onSavePdf })).toContain("Save as PDF");
    expect(panel("markdown", "# x", { onSavePdf })).toContain("t3i-pdf");
    expect(panel("markdown", "# x")).not.toContain("Save as PDF");
    for (const type of ["csv", "html", "svg", "mermaid", "code"] as const) expect(panel(type, "x", { onSavePdf }), type).not.toContain("Save as PDF");
  });

  it("is disabled while loading or busy, and says it is busy", () => {
    const busy = panel("markdown", "# x", { onSavePdf: () => {}, pdfBusy: true });
    expect(busy).toContain("Making the PDF…");
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*><svg class="codicon t3i t3i-pdf"/);
    expect(panel("markdown", undefined, { onSavePdf: () => {} })).toMatch(/<button[^>]*disabled=""[^>]*><svg class="codicon t3i t3i-pdf"/);
  });

  it("turns the Core's base64 into the file's bytes", async () => {
    const { base64File } = await import("../core/artifactSave");
    const f = base64File({ name: "R.pdf", mime: "application/pdf", base64: btoa("%PDF-\u00ff") });
    expect(f.name).toBe("R.pdf");
    expect(Array.from(f.content as Uint8Array)).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff]);
  });

  it("has en and vi strings", async () => {
    const { vi: viStrings } = await import("../i18n/vi");
    expect(translate("artifact.savePdf")).toBe("Save as PDF");
    expect(viStrings.artifact.savePdf).toBe("Lưu thành PDF");
    expect(translate("artifact.savePdfFailed", { error: "x" })).toBe("The PDF could not be made: x");
  });
});

describe("the card", () => {
  const card = (extra: Partial<Parameters<typeof ArtifactCard>[0]> = {}) =>
    renderToStaticMarkup(<ArtifactCard title="Door schedule" type="csv" version={3} agent="Revit helper" onOpen={() => {}} {...extra} />);

  it("shows icon, title, type tag, version and agent in a button", () => {
    const html = card();
    expect(html).toMatch(/^<button/);
    expect(html).toContain("t3i-sheet");
    expect(html).toContain("Door schedule");
    expect(html).toContain(">CSV<");
    expect(html).toContain(">v3<");
    expect(html).toContain("Revit helper");
  });

  it("opens on click", () => {
    const calls: number[] = [];
    const tree = ArtifactCard({ title: "t", type: "html", version: 2, onOpen: () => calls.push(2) });
    (tree as ReactElement<{ onClick: () => void }>).props.onClick();
    expect(calls).toEqual([2]);
  });

  it("a deleted artifact is a muted card that opens nothing", () => {
    const html = card({ deleted: true });
    expect(html).not.toMatch(/^<button/);
    expect(html).toContain("art-card--deleted");
    expect(html).toContain("Deleted");
  });

  it("marks the open one", () => {
    expect(card({ active: true })).toContain('aria-pressed="true"');
  });
});

describe("strings", () => {
  it("has en keys the components use", () => {
    expect(translate("artifact.version", { n: 3, total: 5 })).toBe("v3 of 5");
    expect(translate("artifact.save")).toBe("Save as file");
  });
});
