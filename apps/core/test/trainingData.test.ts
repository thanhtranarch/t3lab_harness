import { DEFAULT_LEARNING_SETTINGS, LearningSettingsSchema, type ApprovedRun } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { buildTrainingExamples, findLeaks, scrubText, toJsonl } from "../src/improve/trainingData.js";

const opts = { names: ["Tran Tien Thanh", "Nguyen Van A"], projectNames: ["Villa Aurora", "TRS-Hanoi Tower"] };

const runs: ApprovedRun[] = [
  {
    runId: "01J-secret-run-id",
    messages: [
      { role: "user", text: "Open D:\\01. T3Lab\\Villa Aurora\\Villa Aurora_v3.rvt and rename the levels. Mail results to thanh.tran@t3lab.vn" },
      { role: "tool", text: '{"projectName":"Villa Aurora","author":"Nguyen Van A","file":"C:\\Users\\trant\\Documents\\x.rvt","elementId": 4812993,"uniqueId":"7f3a2c1e-9b44-4d0a-8c1f-0a1b2c3d4e5f-0004c3d1"}' },
      { role: "assistant", text: "Checked //fileserver/projects/TRS-Hanoi Tower/arch.dwg and \\\\NAS01\\BIM\\Tower\\arch.rvt. Elements ids: 123456, 123457, 123458 (see /home/tran/work/model.ifc). Tran Tien Thanh can review. Use wall/floor and/or roof." },
    ],
  },
  { runId: "r2", messages: [{ role: "user", text: "hi" }] },
];

describe("scrubText", () => {
  it("removes Windows, UNC and POSIX paths, including spaces up to the extension", () => {
    const t = (s: string) => scrubText(s).text;
    expect(t("open D:\\01. T3Lab\\My Project\\a b.rvt now")).toBe("open <path> now");
    expect(t("at C:/Users/trant/x")).toBe("at <path>");
    expect(t("share \\\\NAS01\\BIM\\Tower\\arch.rvt ok")).toBe("share <path> ok");
    expect(t("in /Users/anna/Documents/x.rvt and /etc/hosts")).toBe("in <path> and <path>");
    expect(t("file:///C:/Users/trant/a.rvt")).toBe("<path>");
    expect(t("use wall/floor and/or roof")).toBe("use wall/floor and/or roof");
  });
  it("removes emails, GUIDs and ids", () => {
    const r = scrubText('mail a.b+c@x.co.uk; guid 7f3a2c1e-9b44-4d0a-8c1f-0a1b2c3d4e5f-0004c3d1; "elementId": 4812993; ids: 11111, 22222; GlobalId: 0123456789abcdefghijkl');
    expect(r.text).not.toMatch(/@|7f3a|4812993|11111|0123456789abcdefghijkl/);
    expect(r.counts).toMatchObject({ email: 1, guid: 2, id: 2 });
  });
  it("keeps ordinary text", () => {
    expect(scrubText("Create 3 levels at 3000 mm with ID badge").text).toBe("Create 3 levels at 3000 mm with ID badge");
  });
});

describe("buildTrainingExamples", () => {
  it("builds nothing while the setting is off (the default)", () => {
    expect(DEFAULT_LEARNING_SETTINGS.improveLocalModel).toBe(false);
    expect(LearningSettingsSchema.parse({}).improveLocalModel).toBe(false);
    const p = buildTrainingExamples(runs, DEFAULT_LEARNING_SETTINGS, opts);
    expect(p).toMatchObject({ enabled: false, examples: [] });
  });
  it("leaves no path, email, id, name or project name in the fixture runs", () => {
    const p = buildTrainingExamples(runs, { improveLocalModel: true }, opts);
    expect(p.enabled).toBe(true);
    expect(p.examples).toHaveLength(1);
    expect(p.skipped).toBe(1);
    const out = toJsonl(p.examples);
    for (const bad of ["D:\\", "C:\\", "Users", "fileserver", "NAS01", "/home", "@t3lab", "thanh.tran", "Villa Aurora", "TRS-Hanoi", "Tran Tien Thanh", "Nguyen Van A", "4812993", "123456", "7f3a2c1e", "01J-secret", ".rvt", ".dwg", ".ifc"]) {
      expect(out, bad).not.toContain(bad);
    }
    expect(findLeaks(out, opts)).toEqual([]);
    expect(p.examples[0]!.runId).toBe("run-1");
    expect(p.removed.path).toBeGreaterThanOrEqual(5);
    expect(p.removed.email).toBe(1);
    expect(out).toContain("wall/floor and/or roof");
  });
});
