import { describe, expect, it } from "vitest";
import type { MentionSuggestion, Skill } from "@t3lab/protocol";
import { COMMANDS, addressedMember, mentionAction, mentionKinds, mentionRows, resolveTeam, applyPick, chipMeta, closedMenu, detectTrigger, filterCommands, filterSkills, menuKey, menuReducer, mentionRef, missingArgs, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, slashSkill, UPLOAD_ACCEPT, uploadKind, uploadRefusal } from "./composer";

describe("trigger detection", () => {
  it("opens commands only for / at the start, before a space", () => {
    expect(detectTrigger("/", 1)).toEqual({ kind: "slash", query: "", start: 0, end: 1 });
    expect(detectTrigger("/Sea", 4)).toEqual({ kind: "slash", query: "sea", start: 0, end: 4 });
    expect(detectTrigger("/search fire", 12)).toBeUndefined();
    expect(detectTrigger("see /new", 8)).toBeUndefined();
    expect(detectTrigger("a/b", 3)).toBeUndefined();
  });

  it("opens mentions for @ at the start of a word, anywhere", () => {
    expect(detectTrigger("@", 1)).toEqual({ kind: "mention", query: "", start: 0, end: 1 });
    expect(detectTrigger("compare @A-10 with", 13)).toEqual({ kind: "mention", query: "A-10", start: 8, end: 13 });
    expect(detectTrigger("mail me@site.com", 16)).toBeUndefined();
    expect(detectTrigger("@done next", 10)).toBeUndefined();
    // Only the text before the caret counts.
    expect(detectTrigger("@fire spec", 5)).toMatchObject({ kind: "mention", query: "fire" });
  });

  it("replaces the trigger with the pick", () => {
    const t = detectTrigger("check @fi please", 9)!;
    expect(applyPick("check @fi please", t, "@fire.pdf ")).toEqual({ text: "check @fire.pdf  please", caret: 16 });
    expect(applyPick("/se", detectTrigger("/se", 3)!, "/search ")).toEqual({ text: "/search ", caret: 8 });
  });
});

describe("commands", () => {
  it("filters by prefix first, then by contained text", () => {
    // Aliases (/parallel, /team) stay out of the list until their own name is typed (CX07).
    expect(filterCommands("").map((c) => c.name)).toEqual(COMMANDS.filter((c) => !c.aliasOf).map((c) => c.name));
    expect(filterCommands("s").map((c) => c.name)).toEqual(["search", "stop", "task"]);
    expect(filterCommands("e").map((c) => c.name)).toEqual(["each", "new", "search", "remember", "context", "help", "compare", "lead", "pipeline", "recipe"]);
    expect(filterCommands("par").map((c) => c.name)).toEqual(["parallel", "compare"]);
    expect(filterCommands("te").map((c) => c.name)).toEqual(["team", "context"]);
    expect(filterCommands("zzz")).toEqual([]);
  });

  it("parses known commands with their argument", () => {
    expect(parseCommand("/search  fire walls ")).toMatchObject({ command: { name: "search" }, arg: "fire walls" });
    expect(parseCommand("/REMEMBER Levels are L01\nand L02")).toMatchObject({ command: { name: "remember" }, arg: "Levels are L01\nand L02" });
    expect(parseCommand("/new")).toMatchObject({ command: { name: "new" }, arg: "" });
    expect(parseCommand("/unknown x")).toBeUndefined();
    expect(parseCommand("hello /new")).toBeUndefined();
  });
});

describe("menu keys", () => {
  it("moves with wrap-around, keeps the highlight while it fits, and closes", () => {
    let s = menuReducer(closedMenu, { type: "show", count: 3 });
    expect(s).toEqual({ open: true, index: 0, count: 3 });
    s = menuReducer(s, { type: "up" });
    expect(s.index).toBe(2);
    s = menuReducer(s, { type: "down" });
    expect(s.index).toBe(0);
    s = menuReducer(menuReducer(s, { type: "down" }), { type: "show", count: 5 });
    expect(s.index).toBe(1);
    expect(menuReducer(s, { type: "show", count: 1 }).index).toBe(0);
    expect(menuReducer(s, { type: "hover", index: 4 }).index).toBe(4);
    expect(menuReducer(s, { type: "hover", index: 9 }).index).toBe(1);
    expect(menuReducer(s, { type: "show", count: 0 })).toEqual(closedMenu);
    expect(menuReducer(s, { type: "hide" })).toEqual(closedMenu);
    expect(menuReducer(closedMenu, { type: "down" })).toEqual(closedMenu);
    expect(["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape", "a"].map(menuKey)).toEqual(["down", "up", "pick", "pick", "close", undefined]);
  });
});

describe("attachments", () => {
  it("turns picks into refs with one key each", () => {
    const f = mentionRef({ kind: "file", path: "Specs/fire.pdf", name: "fire.pdf", format: "pdf" });
    expect(f).toEqual({ kind: "file", path: "Specs/fire.pdf" });
    expect(refKey({ kind: "file", path: "Specs\\fire.pdf" })).toBe(refKey(f));
    expect(mentionRef({ kind: "knowledge", documentId: "d1", kbId: "k", kbName: "Specs", path: "a.md", name: "a.md", status: "indexed" })).toEqual({ kind: "knowledge", documentId: "d1" });
  });

  it("takes the @name out of the text when its chip is removed", () => {
    expect(removeMention("Check @fire.pdf against @brief.md now", "fire.pdf")).toBe("Check against @brief.md now");
    expect(removeMention("@a.md", "a.md")).toBe("");
    expect(removeMention("see @a.mdx", "a.md")).toBe("see @a.mdx");
    expect(removeMention("mail x@a.md", "a.md")).toBe("mail x@a.md");
  });

  it("builds the /search attachment with citations and sheet refs", () => {
    const hit = { chunkId: 1, kbId: "k", kbName: "Specs", documentId: "d", path: "Specs/fire.pdf", title: "Fire", page: 14, heading: "3 Fire safety", snippet: "", marks: [], text: " EI 60 walls ", score: 1, ref: { path: "Specs/fire.pdf", page: 14 } };
    const a = searchAttachment("EI 60", [hit]);
    expect(a).toMatchObject({ kind: "text", origin: "search", name: "Search: EI 60", refs: [{ path: "Specs/fire.pdf", page: 14 }] });
    expect(a.kind === "text" && a.text).toContain("1. [fire.pdf, p. 14] 3 Fire safety\nEI 60 walls");
    expect(searchAttachment("x", [])).toMatchObject({ text: 'No passages were found for "x" in the project\'s knowledge bases.' });
  });

  it("knows what a file from disk is and refuses big or unknown ones", () => {
    expect(uploadKind("a.png", "image/png")).toBe("image");
    expect(uploadKind("Spec.PDF", "")).toBe("pdf");
    expect(uploadKind("notes.md", "")).toBe("text");
    expect(uploadKind("model.rvt", "")).toBeUndefined();
    expect(uploadRefusal("model.rvt", "", 10)).toMatch(/cannot be attached/);
    expect(uploadRefusal("big.pdf", "application/pdf", 30 * 1048576)).toBe("big.pdf is 30.0 MB. PDFs up to 10.0 MB can be attached; put larger ones in the project folder and mention them with @.");
    expect(uploadRefusal("log.txt", "text/plain", 3 * 1048576)).toMatch(/Text files up to 2.0 MB/);
    expect(uploadRefusal("ok.txt", "text/plain", 1000)).toBeUndefined();
    expect(uploadKind("Doors.XLSX", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("office");
    expect(uploadKind("Spec.docx", "")).toBe("office");
    expect(uploadKind("Old.xls", "application/vnd.ms-excel")).toBeUndefined();
    expect(uploadRefusal("Doors.xlsx", "", 1000)).toBeUndefined();
    expect(uploadRefusal("Big.docx", "", 12 * 1048576)).toBe("Big.docx is 12.0 MB. Excel and Word files up to 10.0 MB can be attached; put larger ones in the project folder and mention them with @.");
    expect(UPLOAD_ACCEPT.split(",")).toEqual(expect.arrayContaining([".xlsx", ".docx", ".pdf", ".md"]));
  });

  it("shows size and tokens on the chip", () => {
    const tok = (n: number) => String(n);
    expect(chipMeta(undefined, tok)).toBe("Reading…");
    expect(chipMeta({ kind: "file", format: "pdf", name: "a.pdf", size: 2048, pages: 3, text: "", chars: 0, truncated: true, tokens: 500 }, tok)).toBe("2 KB, 3 pages, about 500 tokens, cut");
    expect(chipMeta({ kind: "knowledge", format: "reference", name: "a.pdf", text: "", chars: 0, truncated: false, tokens: 40 }, tok)).toBe("reference, about 40 tokens");
  });
});

const skill = (slug: string, over: Partial<Skill> = {}): Skill => ({ id: `built-in:${slug}`, slug, source: "built-in", name: slug.replace(/-/g, " "), description: "", arguments: [], body: "x", ...over });

describe("$ skills in the composer", () => {
  it("opens the skill picker for $ at the start of a word", () => {
    expect(detectTrigger("$", 1)).toEqual({ kind: "skill", query: "", start: 0, end: 1 });
    expect(detectTrigger("please $qa-s", 12)).toEqual({ kind: "skill", query: "qa-s", start: 7, end: 12 });
    expect(detectTrigger("costs US$5", 10)).toBeUndefined();
    expect(detectTrigger("/search $x", 10)).toMatchObject({ kind: "skill" });
  });

  it("filters by slug and name first, then description", () => {
    const list = [skill("check-sheet-naming"), skill("qa-schedule", { description: "checks a schedule" }), skill("summarise-spec-section")];
    expect(filterSkills("qa", list).map((s) => s.slug)).toEqual(["qa-schedule"]);
    expect(filterSkills("check", list).map((s) => s.slug)).toEqual(["check-sheet-naming", "qa-schedule"]);
    expect(filterSkills("", list)).toHaveLength(3);
  });

  it("fills in defaults, reports required arguments, and attaches the skill once", () => {
    const s = skill("qa-schedule", { arguments: [{ name: "schedule", required: true }, { name: "key", default: "Mark" }] });
    const args = skillArgs(s);
    expect(args).toEqual({ schedule: "", key: "Mark" });
    expect(missingArgs(s, args)).toEqual(["schedule"]);
    const ref = skillRef(s, { ...args, schedule: "Door Schedule" });
    expect(ref).toEqual({ kind: "skill", id: "built-in:qa-schedule", args: { schedule: "Door Schedule", key: "Mark" } });
    expect(refKey(ref)).toBe("skill:built-in:qa-schedule");
    expect(skillRef(s, { schedule: "x", key: "" })).toEqual({ kind: "skill", id: "built-in:qa-schedule", args: { schedule: "x" } });
  });
});

describe("slash skills (as in Claude Code)", () => {
  const sk = (slug: string) => ({ id: `project:${slug}`, slug, source: "project", name: slug, description: "", arguments: [], body: "x" }) as Skill;
  it("reads /name and the rest of the message; commands win over skills", () => {
    const skills = [sk("door-check"), sk("search")];
    expect(slashSkill("/door-check level 3 only", skills)).toEqual({ skill: skills[0], rest: "level 3 only" });
    expect(slashSkill("/door-check", skills)?.rest).toBe("");
    expect(slashSkill("/search doors", skills)).toBeUndefined();
    expect(slashSkill("please /door-check", skills)).toBeUndefined();
    expect(slashSkill("/unknown", skills)).toBeUndefined();
  });
});

describe("/team and the @ groups (agent teams)", () => {
  const teams = [{ id: "team-bim", name: "BIM coordination" }, { id: "t2", name: "Review crew" }, { id: "t3", name: "Review board" }];
  it("/team is a command with a name argument, found by parseCommand", () => {
    expect(COMMANDS.find((c) => c.name === "team")).toMatchObject({ arg: "<name>", summary: "tchat.cmdTeam" });
    expect(parseCommand("/team BIM")).toMatchObject({ command: { name: "team" }, arg: "BIM" });
    expect(parseCommand("/team")).toMatchObject({ arg: "" });
    expect(filterCommands("te").map((c) => c.name)).toContain("team");
  });
  it("resolveTeam: exact name or id, then a prefix, then a part; an unclear name is not guessed", () => {
    expect(resolveTeam(teams, "bim coordination")).toEqual({ team: teams[0] });
    expect(resolveTeam(teams, "team-bim")).toEqual({ team: teams[0] });
    expect(resolveTeam(teams, "bim")).toEqual({ team: teams[0] });
    expect(resolveTeam(teams, "crew")).toEqual({ team: teams[1] });
    expect(resolveTeam(teams, "review")).toEqual({ error: "ambiguous", matches: [teams[1], teams[2]] });
    expect(resolveTeam(teams, "zzz")).toEqual({ error: "none" });
    expect(resolveTeam(teams, "  ")).toEqual({ error: "none" });
  });
  it("asks the Core for Agents in a team chat and for Teams in another chat", () => {
    expect(mentionKinds(true)).toEqual(["file", "knowledge", "agent"]);
    expect(mentionKinds(false)).toEqual(["file", "knowledge", "team"]);
  });
  const file: MentionSuggestion = { kind: "file", path: "a.md", name: "a.md", format: "text" };
  const agent = (agentId: string): MentionSuggestion => ({ kind: "agent", agentId, name: agentId.toUpperCase(), ready: true });
  const team: MentionSuggestion = { kind: "team", teamId: "t", name: "BIM", leadName: "Assistant", members: 3, usable: true };
  const members = [{ agentId: "native", role: "Coordinator", state: "idle" as const }, { agentId: "clash", role: "Clash", state: "running" as const }, { agentId: "naming", role: "Naming", state: "offline" as const }];
  it("a team chat offers its members (not the lead) with role and readiness, after files; never teams", () => {
    const rows = mentionRows([team, agent("naming"), agent("native"), file, agent("clash"), agent("other")], { leadAgentId: "native", members });
    expect(rows.map((r) => r.kind)).toEqual(["file", "agent", "agent"]);
    expect(rows.slice(1)).toEqual([{ kind: "agent", agentId: "naming", name: "NAMING", role: "Naming", ready: false }, { kind: "agent", agentId: "clash", name: "CLASH", role: "Clash", ready: true }]);
  });
  it("another chat offers teams after files and knowledge, and no agents", () => {
    expect(mentionRows([team, agent("clash"), file]).map((r) => r.kind)).toEqual(["file", "team"]);
  });
  it("what a pick does: attach a file, address a member, join a team", () => {
    expect(mentionAction(file)).toEqual({ type: "attach", ref: { kind: "file", path: "a.md" } });
    expect(mentionAction(agent("clash"))).toEqual({ type: "member", agentId: "clash", name: "CLASH", ready: true });
    expect(mentionAction(team)).toEqual({ type: "team", teamId: "t", name: "BIM" });
  });
  it("addressedMember finds the first @name that is a member, with spaces written as hyphens", () => {
    const m = [{ agentId: "clash", name: "Clash" }, { agentId: "naming", name: "Naming and standards" }];
    expect(addressedMember("@Clash please check level 2", m)).toBe("clash");
    expect(addressedMember("ask @naming-and-standards about it", m)).toBe("naming");
    expect(addressedMember("mail me@clash.com", m)).toBeUndefined();
    expect(addressedMember("no mention", m)).toBeUndefined();
  });
});
