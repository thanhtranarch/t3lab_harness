import { DEFAULT_PAGE_READ_SETTINGS, type DrawingSheet, type VisionPlan, type VisionReadResult } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import { sheetTag, sheetTextLabel } from "./DrawingsView";
import { PageReaderSettings, VisionPlanCard, visionResultNote } from "./PageReaderPanel";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("Read with AI (page reader)", () => {
  it("the cost guard says pages, estimated tokens and cost, the cache, the image size and where the images go", () => {
    const plan: VisionPlan = { mode: "page", pages: [2, 3], cached: [1], skipped: 4, estTokens: 6321, estCost: { value: 0.0123, currency: "USD" }, maxSide: 1568, reader: { accountId: "cloud", model: "vision-model" }, where: "cloud", host: "api.example.com" };
    const html = renderToStaticMarkup(<VisionPlanCard plan={plan} onStart={noop} onCancel={noop} />);
    expect(text(html)).toContain("2 pages; estimated tokens 6,321 (about $0.0123). 4 more wait for the next run (limit).");
    expect(text(html)).toContain("1 page already read by this model: taken from the cache, nothing is sent.");
    expect(html).toContain("cloud: page images go to api.example.com");
    expect(html).toContain("Images up to 1568 px on the long side.");
    expect(html).toContain("Start reading");
    const blocked = renderToStaticMarkup(<VisionPlanCard plan={{ ...plan, blocked: "The page reader is off for this project." }} onStart={noop} onCancel={noop} />);
    expect(blocked).toContain("t3-status--warn");
    expect(blocked).not.toContain("Start reading");
    const none = renderToStaticMarkup(<VisionPlanCard plan={{ ...plan, pages: [], cached: [], skipped: 0, estTokens: 0 }} onStart={noop} onCancel={noop} />);
    expect(none).toContain("Nothing to read");
  });

  it("settings: the reader model, on/off and the page limit; a missing cloud consent is shown", () => {
    const html = renderToStaticMarkup(
      <PageReaderSettings
        view={{ settings: { ...DEFAULT_PAGE_READ_SETTINGS, reader: { accountId: "cloud", model: "vision-model" }, enabled: true }, where: "cloud", host: "api.example.com", needsConsent: true }}
        readers={[{ accountId: "cloud", label: "Cloud", where: "cloud", host: "api.example.com", models: [{ id: "vision-model", displayName: "Vision model", caps: { streaming: true, tools: false, parallelTools: false, vision: true, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: false }, source: "api" }] }]}
        onSave={async () => {}}
        onLoadReaders={noop}
      />,
    );
    expect(html).toContain("Page reader model");
    expect(html).toContain("Vision model");
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Pages per run");
    expect(html).toContain("Page images would go to api.example.com");
  });

  it("the result line and the sheet's text source say what the model read", () => {
    const r = { mode: "page", read: 2, cached: 1, invalid: 1, failed: 0, tokens: { input: 1, output: 1 }, notes: [], stopped: "Stopped before page 9: the run token budget (10) is used up (Settings → Run guards).", set: { path: "a.pdf", pages: 1, sheets: [] } } satisfies VisionReadResult;
    expect(visionResultNote(r, t)).toBe("Read 2 pages with AI. 1 page from the cache. 1 answer was not valid JSON: nothing was stored for it. Stopped before page 9: the run token budget (10) is used up (Settings → Run guards).");
    const sheet: DrawingSheet = { page: 1, source: "vision", text: "vision", visionModel: "vision-model", width: 100, height: 100 };
    expect(sheetTextLabel(sheet)).toBe("Read by AI (vision-model)");
    expect(sheetTag(sheet)).toBe("AI");
    expect(sheetTag({ ...sheet, text: "layer" })).toBeUndefined();
    expect(sheetTag({ ...sheet, text: "ocr" })).toBe("OCR");
  });
});
