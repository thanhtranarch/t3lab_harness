import { describe, expect, it } from "vitest";
import { LINK_MAX_CHARS, PROMPT_MAX_CHARS, cleanPrompt, draftWithLink, makePromptLink, parsePromptLink } from "./promptLink";

const projects = [
  { id: "p1", name: "Tower A" },
  { id: "p2", name: "Hospital" },
  { id: "p3", name: "hospital" },
];
const ok = (raw: string) => {
  const r = parsePromptLink(raw, projects);
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r.link;
};
const refused = (raw: string) => {
  const r = parsePromptLink(raw, projects);
  return r.ok ? "accepted" : r.reason;
};

describe("parsePromptLink", () => {
  it("reads the prompt", () => {
    expect(ok("t3lab://new?prompt=Run%20the%20door%20check")).toEqual({ prompt: "Run the door check", notes: [] });
    expect(ok("t3lab://new?prompt=Run+the+door+check").prompt).toBe("Run the door check");
    expect(ok("T3LAB://NEW/?prompt=x").prompt).toBe("x");
    expect(ok("  t3lab://new?prompt=x  ").prompt).toBe("x");
    expect(ok("t3lab://new?prompt=" + encodeURIComponent("Tầng 2: kiểm tra cửa ✓")).prompt).toBe("Tầng 2: kiểm tra cửa ✓");
  });

  it("refuses what is not a new-chat link", () => {
    expect(refused("https://example.com/?prompt=x")).toBe("not-a-link");
    expect(refused("t3lab:new?prompt=x")).toBe("not-a-link");
    expect(refused("")).toBe("not-a-link");
    expect(refused(undefined as never)).toBe("not-a-link");
    expect(refused("t3lab://settings?prompt=x")).toBe("unknown-action");
    expect(refused("t3lab://new/extra?prompt=x")).toBe("unknown-action");
    expect(refused("t3lab://user:pw@new?prompt=x")).toBe("unknown-action");
    expect(refused("t3lab://new")).toBe("empty-prompt");
    expect(refused("t3lab://new?prompt=")).toBe("empty-prompt");
    expect(refused("t3lab://new?prompt=%20%0A%E2%80%AE")).toBe("empty-prompt");
    expect(refused("t3lab://new?project=p1")).toBe("empty-prompt");
    expect(refused("t3lab://" + "a".repeat(LINK_MAX_CHARS))).toBe("too-long");
  });

  it("strips control and invisible direction characters, keeps line breaks and tabs", () => {
    expect(cleanPrompt("a\u0000b\u0007c\u001bd\u007fe")).toBe("abcde");
    expect(cleanPrompt("a\r\nb\rc\td")).toBe("a\nb\nc\td");
    expect(cleanPrompt("x‮evil‬​⁦y﻿")).toBe("xevily");
    expect(ok("t3lab://new?prompt=a%00b%1B%5B31mc").prompt).toBe("ab[31mc");
    expect(ok("t3lab://new?prompt=line1%0Aline2").prompt).toBe("line1\nline2");
  });

  it("cuts a long prompt and says so", () => {
    const l = ok(`t3lab://new?prompt=${"a".repeat(PROMPT_MAX_CHARS + 500)}`);
    expect(l.prompt).toHaveLength(PROMPT_MAX_CHARS);
    expect(l.notes).toEqual([{ code: "prompt-truncated", limit: PROMPT_MAX_CHARS }]);
    expect(ok(`t3lab://new?prompt=${"a".repeat(PROMPT_MAX_CHARS)}`).notes).toEqual([]);
    // The cut never splits an emoji.
    const emoji = ok(`t3lab://new?prompt=${encodeURIComponent("a".repeat(PROMPT_MAX_CHARS - 1) + "😀😀")}`);
    expect(emoji.prompt).toBe("a".repeat(PROMPT_MAX_CHARS - 1));
  });

  it("takes a project only when it is known", () => {
    expect(ok("t3lab://new?prompt=x&project=p1").projectId).toBe("p1");
    expect(ok("t3lab://new?prompt=x&project=tower%20a").projectId).toBe("p1");
    const unknown = ok("t3lab://new?prompt=x&project=Secret");
    expect(unknown.projectId).toBeUndefined();
    expect(unknown.notes).toEqual([{ code: "project-unknown", value: "Secret" }]);
    // Two projects share a name: not guessed.
    const amb = ok("t3lab://new?prompt=x&project=HOSPITAL");
    expect(amb.projectId).toBeUndefined();
    expect(amb.notes).toEqual([{ code: "project-ambiguous", value: "HOSPITAL" }]);
    expect(ok("t3lab://new?prompt=x&project=p2").projectId).toBe("p2");
    expect(ok("t3lab://new?prompt=x&project=").notes).toEqual([]);
    const none = parsePromptLink("t3lab://new?prompt=x&project=p1", []);
    expect(none.ok && none.link.projectId).toBeFalsy();
  });

  it("keeps an agent id as a hint and drops anything that is not an id", () => {
    expect(ok("t3lab://new?prompt=x&agent=claude-code").agent).toBe("claude-code");
    const bad = ok("t3lab://new?prompt=x&agent=" + encodeURIComponent("<script>"));
    expect(bad.agent).toBeUndefined();
    expect(bad.notes).toEqual([{ code: "agent-invalid" }]);
    expect(ok("t3lab://new?prompt=x&agent=" + "a".repeat(80)).agent).toBeUndefined();
  });

  it("ignores unknown and repeated parameters and cannot reach any setting", () => {
    const l = ok("t3lab://new?prompt=first&prompt=second&send=1&autorun=true&mode=bypass&permissions=all&model=x&utm_source=chat");
    expect(l).toEqual({ prompt: "first", notes: [] });
    expect(Object.keys(l).sort()).toEqual(["notes", "prompt"]);
  });
});

describe("draftWithLink", () => {
  it("never replaces what the user already wrote", () => {
    expect(draftWithLink("", "Run the door check")).toBe("Run the door check");
    expect(draftWithLink("  \n", "Run the door check")).toBe("Run the door check");
    expect(draftWithLink("my own text\n", "Run the door check")).toBe("my own text\n\nRun the door check");
  });
});

describe("makePromptLink", () => {
  it("makes a link that reads back the same", () => {
    const prompt = "Run the door check on level 2:\n- fire rating\n- width > 900 & clear height\n100% done? Tầng 2 ✓";
    const made = makePromptLink({ prompt, project: "Tower A", agent: "native" })!;
    expect(made.cut).toBe(false);
    expect(made.url.startsWith("t3lab://new?prompt=")).toBe(true);
    expect(ok(made.url)).toEqual({ prompt, projectId: "p1", agent: "native", notes: [] });
  });

  it("is undefined for an empty draft, cuts a long one, drops a bad agent", () => {
    expect(makePromptLink({ prompt: "  \n " })).toBeUndefined();
    const long = makePromptLink({ prompt: "a".repeat(PROMPT_MAX_CHARS + 10) })!;
    expect(long.cut).toBe(true);
    expect(ok(long.url).prompt).toHaveLength(PROMPT_MAX_CHARS);
    expect(makePromptLink({ prompt: "x", agent: "a b" })!.url).toBe("t3lab://new?prompt=x");
  });

  it("keeps the link under the size limit even when every character encodes long", () => {
    const wide = makePromptLink({ prompt: "😀".repeat(PROMPT_MAX_CHARS) })!;
    expect(wide.cut).toBe(true);
    expect(wide.url.length).toBeLessThanOrEqual(LINK_MAX_CHARS);
    expect(ok(wide.url).prompt.startsWith("😀")).toBe(true);
  });
});
