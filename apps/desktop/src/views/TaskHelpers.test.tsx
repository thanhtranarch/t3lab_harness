import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { ContextList, SpecsPanel, WhoToAskPanel } from "./TaskHelpers";

const noop = () => {};

describe("task helpers (BA39, BA42, BA43)", () => {
  it("context items show their kind and why, with Pin, Remove and Attach", () => {
    const html = renderToStaticMarkup(<ContextList items={[{ kind: "rfi", ref: "08_RFI/RFI-031.pdf", title: "RFI-031.pdf", score: 180, why: ["same zone", "mentions RFI-031"] }]} pinned={[]} onPin={noop} onRemove={noop} onAttach={noop} />);
    for (const s of ["RFI", "same zone; mentions RFI-031", ">Pin<", ">Remove<", ">Attach<"]) expect(html).toContain(s);
  });

  it("who to ask lists what is missing and people with why, and says nothing is sent", () => {
    const html = renderToStaticMarkup(<WhoToAskPanel data={{ missing: { kind: "reroute", openQuestions: 1, needs: [{ id: "beam_depth", label: "beam depth" }] }, people: [{ name: "Huy", external: false, score: 40, why: "changed STR rev C beams", draft: "Hi Huy" }] }} onAnswer={noop} />);
    for (const s of ["Still needs: beam depth.", "Huy", "changed STR rev C beams", "Copy question for Huy", "Write into the task", "Nothing is sent from here"]) expect(html).toContain(s);
  });

  it("specs show the clause first and approved vendors, with no price", () => {
    const html = renderToStaticMarkup(<SpecsPanel matches={[{ mention: { product: "fire damper", values: ["600x400", "2 h"] }, clauses: [{ section: "23 33 13", clause: "2.3", title: "Fire dampers", text: "2 h rating, UL 555", ref: "x" }], products: [{ vendor: "Ruskin", model: "IBD2", datasheet: "d.pdf", fits: ["rating 2 h"], check: [] }], draft: "Submittal request" }]} onAttach={noop} />);
    expect(html.indexOf("Spec 23 33 13, 2.3")).toBeLessThan(html.indexOf("Ruskin IBD2"));
    expect(html).toContain("Fits: rating 2 h");
    expect(html).toContain("No prices");
  });

  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels the helpers in Vietnamese", () => {
      expect(renderToStaticMarkup(<SpecsPanel matches={[]} onAttach={noop} />)).toContain("không nhắc đến sản phẩm");
    });
  });
});
