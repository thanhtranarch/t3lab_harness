import { describe, expect, it } from "vitest";
import { DEVICE_NEVER_METHODS, deviceMayCall } from "./devices.js";
import { SKILL_REFINE_FORMAT, copySlug, parseSkillRefineAnswer, refineRunKey, skillRefinePrompt, SkillVersionRequestSchemas } from "./skillVersions.js";

describe("refining a skill (LM24)", () => {
  it("the prompt holds the whole skill file, the correction on one line and the format line", () => {
    const p = skillRefinePrompt({ slug: "door-tags", skillText: "---\nname: Door tags\n---\n1. Tag doors.", correction: "No,\n  use level 3", transcript: "user: tag doors" });
    expect(p).toContain("<skill>\n---\nname: Door tags\n---\n1. Tag doors.\n</skill>");
    expect(p).toContain("The user's correction: No, use level 3");
    expect(p.endsWith(SKILL_REFINE_FORMAT)).toBe(true);
  });

  it("reads a patch answer, with or without a code fence; no change or a bad answer is undefined", () => {
    expect(parseSkillRefineAnswer('```json\n{"old": "1. Tag doors.", "new": "1. Tag doors on {{level}}.", "reason": "level was wrong"}\n```')).toEqual({ old: "1. Tag doors.", new: "1. Tag doors on {{level}}.", reason: "level was wrong" });
    expect(parseSkillRefineAnswer('Here: {"old": "a", "new": "b"}')).toEqual({ old: "a", new: "b" });
    expect(parseSkillRefineAnswer('{"old": null}')).toBeUndefined();
    expect(parseSkillRefineAnswer('{"old": "a", "new": "a"}')).toBeUndefined();
    expect(parseSkillRefineAnswer("no json")).toBeUndefined();
    expect(parseSkillRefineAnswer('{"old": "a", "new": 3}')).toBeUndefined();
  });

  it("a copy of a shared skill takes the next free <slug>-mine name", () => {
    expect(copySlug("door-tags", ["door-tags"])).toBe("door-tags-mine");
    expect(copySlug("door-tags", ["door-tags-mine", "door-tags-mine-2"])).toBe("door-tags-mine-3");
    expect(copySlug("x".repeat(63), []).length).toBeLessThanOrEqual(63);
    expect(refineRunKey("msg_1")).toBe("refine:msg_1");
  });

  it("versions, roll back and refining are for the person at the PC: never a device", () => {
    for (const m of Object.keys(SkillVersionRequestSchemas)) {
      expect(DEVICE_NEVER_METHODS).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m as never)).toBe(false);
    }
    expect(SkillVersionRequestSchemas["skills.rollback"].safeParse({ id: "user:x", version: 0 }).success).toBe(false);
  });
});
