import type { BusEvent, KnowledgeCitation } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { answerSentences, citationOpen, citationPlace, citationsOfRun, parseCitations, splitSentences } from "./citations";

const cite = (n: number, patch: Partial<KnowledgeCitation> = {}): KnowledgeCitation => ({
  n, chunkId: n, kbId: "kb", documentId: `d${n}`, path: `Specs/spec${n}.md`, title: `spec${n}`, kind: "text", text: `passage ${n}`, ...patch,
});
const map = new Map([1, 2, 3].map((n) => [n, cite(n)]));

describe("citation markers", () => {
  it("turns markers of retrieved passages into chips", () => {
    const parts = parseCitations("Corridors are 2.6 m high [1]. Doors are EI 60 [2, 3].", map);
    expect(parts.map((p) => (p.kind === "text" ? p.text : `${p.kind}:${p.n}`))).toEqual(["Corridors are 2.6 m high ", "cite:1", ". Doors are EI 60 ", "cite:2", "cite:3", "."]);
  });

  it("expands ranges and joined markers", () => {
    const n = (t: string) => parseCitations(t, map).flatMap((p) => (p.kind === "cite" ? [p.n] : []));
    expect(n("x [1-3]")).toEqual([1, 2, 3]);
    expect(n("x [1–2]")).toEqual([1, 2]);
    expect(n("x [1][3]")).toEqual([1, 3]);
    expect(n("x [1; 2]")).toEqual([1, 2]);
  });

  it("keeps markers without a passage as plain text, flagged unverified, never as a chip", () => {
    const parts = parseCitations("Stairs are 150 mm [7]. See [2].", map);
    expect(parts.find((p) => p.kind === "unverified")).toEqual({ kind: "unverified", n: 7, raw: "[7]" });
    expect(parts.filter((p) => p.kind === "cite").map((p) => (p as { n: number }).n)).toEqual([2]);
  });

  it("leaves Markdown links and other brackets alone", () => {
    expect(parseCitations("[1](https://x.test) and [note] and [A-101]", map).every((p) => p.kind === "text")).toBe(true);
  });

  it("reads the citation map from the run's stored events", () => {
    const ev = (payload: unknown, type: BusEvent["type"] = "tool.result"): BusEvent => ({ id: "e", seq: 1, ts: "", conversationId: "c", runId: "r", type, from: { kind: "tool", id: "t" }, payload });
    const m = citationsOfRun([ev({ callId: "a", toolId: "knowledge__search", text: "", isError: false, durationMs: 1, knowledge: { queries: ["q"], dropped: 0, citations: [cite(1), cite(2)] } }), ev({ callId: "b", toolId: "x", text: "", isError: false, durationMs: 1 }), ev({}, "message.created")]);
    expect([...m.keys()]).toEqual([1, 2]);
    expect(citationsOfRun(undefined).size).toBe(0);
  });
});

describe("sentences and the no-source check", () => {
  it("does not cut at decimals or abbreviations, and keeps markers after the full stop with their sentence", () => {
    expect(splitSentences("The corridor is 2.6 m high, see p. 14 of the spec. [1] Doors open outwards [2].\nNext line")).toEqual([
      "The corridor is 2.6 m high, see p. 14 of the spec. [1] ",
      "Doors open outwards [2].\n",
      "Next line",
    ]);
    expect(splitSentences("a").join("")).toBe("a");
    const t = "One. Two! Three? Four";
    expect(splitSentences(t).join("")).toBe(t);
  });

  it("marks sentences without a valid marker as no source, in grounded mode only", () => {
    const text = "Fire walls need EI 60 between compartments [1]. Doors must also have smoke seals everywhere. The stair riser is 150 mm [9].";
    const s = answerSentences(text, map, true);
    expect(s.map((x) => x.noSource)).toEqual([false, true, true]);
    expect(answerSentences(text, map, false).every((x) => !x.noSource)).toBe(true);
  });

  it("does not flag short bits, lead-ins, or the not-found answer", () => {
    const s = answerSentences("From the sources:\nNot found in the sources. Searched for: \"x\".\nOK.", map, true);
    expect(s.filter((x) => x.noSource)).toEqual([]);
    expect(answerSentences('Not found in the sources. Searched for: "zebra stripes paint". Try other words, or add the document that answers it.', map, true).some((x) => x.noSource)).toBe(false);
  });
});

describe("where a citation opens", () => {
  it("sheet for PDFs, the page for web, the file's passages otherwise", () => {
    expect(citationOpen(cite(1, { kind: "pdf", page: 3, ref: { path: "a.pdf", page: 3 } }))).toBe("sheet");
    expect(citationOpen(cite(1, { kind: "web", url: "https://x.test/a" }))).toBe("web");
    expect(citationOpen(cite(1, { kind: "docx" }))).toBe("file");
    expect(citationPlace(cite(1, { kind: "xlsx", path: "S/doors.xlsx", range: "Doors!A2:D9" }))).toBe("doors.xlsx, Doors!A2:D9");
    expect(citationPlace(cite(1, { kind: "pdf", path: "a.pdf", page: 3 }))).toBe("a.pdf, p. 3");
    expect(citationPlace(cite(1, { kind: "web", path: "https://x.test/a", url: "https://x.test/a" }))).toBe("x.test/a");
  });
});
