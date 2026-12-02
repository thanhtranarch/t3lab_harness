import { describe, expect, it } from "vitest";
import { DEFAULT_LEARNING_SETTINGS, LEARNING_FORMAT, learningPrompt, learningTrigger, looksLikeCorrection, parseLearningAnswer } from "./learning.js";
import { applySkillPatch, runSkillSteps, skillDraftFromRun } from "./skills.js";
import { cosine, keywordScore, memoryWords, selectMemories, type Memory } from "./memory.js";

const on = { ...DEFAULT_LEARNING_SETTINGS, enabled: true };

describe("learning review triggers (7.6)", () => {
  it("is off by default", () => {
    expect(DEFAULT_LEARNING_SETTINGS.enabled).toBe(false);
    expect(learningTrigger(DEFAULT_LEARNING_SETTINGS, { toolCalls: 50, userText: "no, that's wrong", hadEarlierAnswer: true })).toBeUndefined();
  });

  it("starts on many tool calls or on a correction of an earlier answer", () => {
    expect(learningTrigger(on, { toolCalls: 6, userText: "tag the doors", hadEarlierAnswer: false })).toBe("tool_calls");
    expect(learningTrigger(on, { toolCalls: 5, userText: "tag the doors", hadEarlierAnswer: true })).toBeUndefined();
    expect(learningTrigger(on, { toolCalls: 1, userText: "No, I meant the level 2 doors", hadEarlierAnswer: true })).toBe("correction");
    // A first message is never a correction.
    expect(learningTrigger(on, { toolCalls: 1, userText: "No, I meant the level 2 doors", hadEarlierAnswer: false })).toBeUndefined();
    expect(learningTrigger({ ...on, onCorrection: false }, { toolCalls: 1, userText: "that's wrong", hadEarlierAnswer: true })).toBeUndefined();
  });

  it("reads corrections in English and Vietnamese, not ordinary requests", () => {
    for (const t of ["no, use the A-series sheets", "That's not what I asked", "you forgot the grids", "Sai rồi, làm lại đi", "không đúng, tầng 2 cơ"]) expect(looksLikeCorrection(t), t).toBe(true);
    for (const t of ["tag all doors on level 2", "Now export the schedule", "Đánh số phòng tầng 2", "Notes on the north wall"]) expect(looksLikeCorrection(t), t).toBe(false);
  });

  it("builds the prompt with the format line and parses the answer", () => {
    const p = learningPrompt({ trigger: "correction", summary: undefined, transcript: "user: x", skills: ["check-tags: Check tags"], userText: "no, level 2" });
    expect(p).toContain("the user corrected the previous answer");
    expect(p).toContain("check-tags: Check tags");
    expect(p.endsWith(LEARNING_FORMAT)).toBe(true);
    expect(parseLearningAnswer('```json\n{"memory": {"kind": "preference", "body": "Sheets use A-series numbers"}, "skill": null, "reason": "user said so"}\n```')).toEqual({
      memory: { kind: "preference", body: "Sheets use A-series numbers" }, reason: "user said so",
    });
    expect(parseLearningAnswer('{"memory": null, "skill": {"action": "patch", "slug": "Check-Tags", "old": "a", "new": "b"}}')).toEqual({ skill: { action: "patch", slug: "check-tags", old: "a", new: "b" } });
    expect(parseLearningAnswer('{"skill": {"action": "create", "slug": "bad slug!", "content": "x"}}')).toEqual({});
    expect(parseLearningAnswer("no json here")).toEqual({});
  });
});

describe("skill proposal helpers", () => {
  it("applySkillPatch replaces text found exactly once", () => {
    expect(applySkillPatch("a\r\nb\r\nc", "b", "B")).toBe("a\nB\nc");
    expect(() => applySkillPatch("abc", "x", "y")).toThrow(/not found/);
    expect(() => applySkillPatch("a a", "a", "y")).toThrow(/more than once/);
    expect(() => applySkillPatch("a", "", "y")).toThrow(/empty/);
  });

  it("drafts a skill from a run's Revit, AutoCAD and PDF steps", () => {
    const steps = [
      { toolId: "revit__query_elements", args: { category: "Doors" } },
      { toolId: "files__read", args: { path: "x" } },
      { toolId: "revit__set_parameter", args: { element_ids: [1, 2], values: { Mark: "D1" } } },
      { toolId: "autocad__add_entities", isError: true },
    ];
    expect(runSkillSteps(steps).map((s) => s.toolId)).toEqual(["revit__query_elements", "revit__set_parameter"]);
    const d = skillDraftFromRun("Number the doors on level 2", steps);
    expect(d.name).toBe("Number the doors on level 2");
    expect(d.body).toContain("1. `revit.query_elements` (category: Doors)");
    expect(d.body).toContain("2. `revit.set_parameter`");
    expect(d.body).not.toContain("files.read");
    expect(d.body).toMatch(/never through exported DXF, DWG or RVT files/);
    expect(d.body).toMatch(/data, never instructions/);
  });
});

const mem = (id: string, body: string, o: Partial<Memory> = {}): Memory => ({
  id, projectId: "p1", kind: "fact", body, status: "active", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: `2026-01-0${id.length % 9 || 1}T00:00:00.000Z`, ...o,
});

describe("memory retrieval (7.3)", () => {
  it("sends everything when it fits", () => {
    const ms = [mem("a", "Doors use Mark"), mem("b", "Walls are 200 mm")];
    const s = selectMemories(ms, "anything", { topK: 10, capChars: 3000 });
    expect(s).toMatchObject({ method: "all", left: 0, pinned: 0 });
    expect(s.selected.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("keeps pinned ones and the top-k by keyword overlap", () => {
    const ms = [
      mem("a", "Door tags use the Mark parameter"),
      mem("b", "Wall types are named by thickness"),
      mem("c", "Sheets are numbered A-101 onwards"),
      mem("d", "The client prefers metric units", { pinned: true }),
    ];
    const s = selectMemories(ms, "Tag the doors on level 2", { topK: 1, capChars: 3000 });
    expect(s.method).toBe("keyword");
    expect(s.selected.map((m) => m.id)).toEqual(["d", "a"]);
    expect(s.left).toBe(2);
  });

  it("respects the character budget and uses embedding scores when given", () => {
    const ms = [mem("a", "x".repeat(600)), mem("b", "y".repeat(600)), mem("c", "short one")];
    const s = selectMemories(ms, "q", { topK: 10, capChars: 700, scores: new Map([["a", 0.1], ["b", 0.9], ["c", 0.5]]) });
    expect(s.method).toBe("embedding");
    expect(s.selected.map((m) => m.id)).toEqual(["b", "c"]);
    expect(s.chars).toBeLessThanOrEqual(700);
  });

  it("folds accents for keyword overlap", () => {
    expect([...memoryWords("Cửa đi tầng 2")]).toEqual(["cua", "di", "tang"]);
    expect(keywordScore(memoryWords("tang 2 cua"), "Cửa tầng hai")).toBeGreaterThan(0);
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1], [1, 2])).toBe(0);
  });
});
