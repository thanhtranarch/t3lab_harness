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

describe("command files (commands/<name>.md, as in Claude Code)", () => {
  it("are read from the project, the data folder and ~/.claude, started with /name, and fill $ARGUMENTS and $1…", () => {
    const { store, project, root } = setup();
    mkdirSync(join(project, ".claude", "commands"), { recursive: true });
    writeFileSync(join(project, ".claude", "commands", "check-door.md"), "---\ndescription: Checks one door\n---\nCheck door $1 on level $2. Note: $ARGUMENTS");
    mkdirSync(join(project, ".t3lab", "commands"), { recursive: true });
    writeFileSync(join(project, ".t3lab", "commands", "sheet-list.md"), "A command named like a skill: the skill wins.");
    mkdirSync(join(root, "commands"), { recursive: true });
    writeFileSync(join(root, "commands", "weekly-report.md"), "Write the weekly report for $ARGUMENTS.");
    mkdirSync(join(root, "home", ".claude", "commands"), { recursive: true });
    writeFileSync(join(root, "home", ".claude", "commands", "standup.md"), "Summarise yesterday.");
    // A folder is not a command.
    mkdirSync(join(project, ".t3lab", "commands", "folder"), { recursive: true });

    const list = store.list("p1");
    const check = list.find((s) => s.slug === "check-door")!;
    expect(check).toMatchObject({ command: true, claude: true, source: "project", description: "Checks one door" });
    expect(list.find((s) => s.slug === "sheet-list")).toMatchObject({ name: "Sheet list" });
    expect(list.find((s) => s.slug === "sheet-list")?.command).toBeUndefined();
    expect(list.find((s) => s.slug === "weekly-report")).toMatchObject({ command: true, source: "user" });
    expect(list.find((s) => s.slug === "standup")).toMatchObject({ command: true, claude: true });
    expect(list.some((s) => s.slug === "folder")).toBe(false);

    expect(store.render(check.id, { ARGUMENTS: "D-104 L02 EI30 on escape" }, "p1").text).toBe("Check door D-104 on level L02. Note: D-104 L02 EI30 on escape");
    expect(store.render(check.id, {}, "p1").text).toBe("Check door  on level . Note: ");
    // A plain skill keeps a literal $1 (a price, say).
    writeFileSync(join(project, ".t3lab", "skills", "price.md"), "---\nname: Price\n---\nCosts $1 per sheet.");
    expect(store.render(store.list("p1").find((s) => s.slug === "price")!.id, { ARGUMENTS: "x" }, "p1").text).toBe("Costs $1 per sheet.");
    // Commands in a Claude folder are edited there.
    expect(() => store.delete(check.id, "p1")).toThrow(/Claude Code/);
  });
});
