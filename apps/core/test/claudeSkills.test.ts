import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SkillStore, parseSkill } from "../src/skills/skills.js";
import { SkillsToolServer } from "../src/tools/skillsTool.js";

const CLAUDE_SKILL = `---
name: door-check
description: >
  Checks door fire ratings against the spec.
  Use when the user asks about fire doors.
allowed-tools:
  - Read
---

# Door check

Read references/rules.md, then list every door without a rating.
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), "t3-skills-"));
  const project = join(root, "Riverside");
  const user = join(root, "user-skills");
  const claudeUser = join(root, "home", ".claude", "skills");
  // A Claude Code skill in the project: a folder with SKILL.md and a reference file.
  mkdirSync(join(project, ".claude", "skills", "door-check", "references"), { recursive: true });
  writeFileSync(join(project, ".claude", "skills", "door-check", "SKILL.md"), CLAUDE_SKILL);
  writeFileSync(join(project, ".claude", "skills", "door-check", "references", "rules.md"), "EI30 on escape routes.");
  writeFileSync(join(root, "secret.txt"), "not for the model");
  // A T3Lab folder skill and a personal Claude skill.
  mkdirSync(join(project, ".t3lab", "skills", "sheet-list"), { recursive: true });
  writeFileSync(join(project, ".t3lab", "skills", "sheet-list", "SKILL.md"), "---\nname: Sheet list\ndescription: Lists sheets\n---\nList the sheets.");
  mkdirSync(join(claudeUser, "rfi-draft"), { recursive: true });
  writeFileSync(join(claudeUser, "rfi-draft", "SKILL.md"), "---\nname: rfi-draft\ndescription: Drafts an RFI\n---\nDraft an RFI.");
  const store = new SkillStore({ userDir: user, claudeUserDir: claudeUser, projectFolder: (id) => (id === "p1" ? project : null) });
  return { store, project, root };
}

describe("Claude-style skills", () => {
  it("reads Claude Code's front matter: folded descriptions and list keys", () => {
    const s = parseSkill(CLAUDE_SKILL, "door-check", "project");
    expect(s.description).toBe("Checks door fire ratings against the spec. Use when the user asks about fire doors.");
    expect(s.warning).toBeUndefined();
    expect(s.body).toMatch(/^# Door check/);
  });

  it("lists folder skills from .t3lab and .claude, the user's and ~/.claude, with their files", () => {
    const { store } = setup();
    const list = store.list("p1");
    const door = list.find((s) => s.slug === "door-check")!;
    expect(door).toMatchObject({ source: "project", claude: true, files: ["references/rules.md"] });
    expect(list.find((s) => s.slug === "sheet-list")).toMatchObject({ source: "project", name: "Sheet list" });
    expect(list.find((s) => s.slug === "rfi-draft")).toMatchObject({ source: "user", claude: true });
    expect(() => store.delete(door.id, "p1")).toThrow(/Claude Code skills folder/);
  });

  it("gives the model a one-line index", () => {
    const { store } = setup();
    const index = store.index("p1")!;
    expect(index).toMatch(/^Skills you can use\./);
    expect(index).toContain("- door-check: Checks door fire ratings against the spec. Use when");
    expect(index).toContain("- rfi-draft: Drafts an RFI");
  });

  it("loads a skill and its files through skills.use, and nothing outside the folder", async () => {
    const { store } = setup();
    const tool = new SkillsToolServer(store, () => "p1");
    const ctx = { conversationId: "c1", rootFolder: null };
    const r = await tool.call("use", { name: "/door-check" }, ctx);
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Skill door-check \(door-check\):\n\n# Door check/);
    expect(r.text).toContain("Files of this skill (read one with skills.use and \"file\"): references/rules.md");
    expect((await tool.call("use", { name: "door-check", file: "references/rules.md" }, ctx)).text).toBe("EI30 on escape routes.");
    expect((await tool.call("use", { name: "door-check", file: "../../../../secret.txt" }, ctx)).isError).toBe(true);
    expect((await tool.call("use", { name: "nope" }, ctx)).text).toMatch(/^No skill "nope"\. Skills: /);
    expect(tool.listTools()[0]!.risk).toBe("read");
  });
});
