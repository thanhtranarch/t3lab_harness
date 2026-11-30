import { describe, expect, it } from "vitest";
import { splitAnswer } from "./uiBlocks.js";

const fence = (json: string) => "```t3ui\n" + json + "\n```";

describe("splitAnswer (P5)", () => {
  it("keeps plain answers as one text part", () => {
    expect(splitAnswer("No blocks here.")).toEqual([{ kind: "text", text: "No blocks here." }]);
  });

  it("splits text and valid blocks in order", () => {
    const text = `Doors without a rating:\n${fence('{"kind":"elements","rows":[{"id":101,"name":"D-01","level":"L1"}]}')}\nAnd the sheets:\n${fence('{"kind":"sheets","rows":[{"number":"A-101","file":"A.pdf","page":2}]}')}`;
    const parts = splitAnswer(text);
    expect(parts.map((p) => p.kind)).toEqual(["text", "block", "text", "block"]);
    expect(parts[1]).toMatchObject({ block: { kind: "elements", rows: [{ id: 101 }] } });
    expect(parts[3]).toMatchObject({ block: { kind: "sheets", rows: [{ number: "A-101", page: 2 }] } });
  });

  it("leaves invalid blocks in the text as written", () => {
    const bad = fence('{"kind":"elements","rows":[{"id":"x"}]}');
    const notJson = fence("not json");
    const parts = splitAnswer(`a ${bad} b ${notJson}`);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ kind: "text" });
    expect((parts[0] as { text: string }).text).toContain('"id":"x"');
    expect((parts[0] as { text: string }).text).toContain("not json");
  });

  it("reads tables and steps", () => {
    const parts = splitAnswer(fence('{"kind":"table","columns":["Room","Area"],"rows":[["101",12.5]]}') + fence('{"kind":"steps","items":["Open the view","Run the check"]}'));
    expect(parts.map((p) => p.kind === "block" && p.block.kind)).toEqual(["table", "steps"]);
  });
});
