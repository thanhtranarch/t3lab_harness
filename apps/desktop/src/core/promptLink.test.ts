import { describe, expect, it } from "vitest";
import { LINK_MAX_CHARS, PROMPT_MAX_CHARS, cleanPrompt, draftWithLink, linkFromSearch, makePromptLink, parsePromptLink, resolveLinkTeam, webAppLink, withoutLink } from "./promptLink";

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

describe("the team hint (agent teams)", () => {
  const teams = [{ id: "team-bim", name: "BIM coordination" }, { id: "t2", name: "Review" }, { id: "t3", name: "review" }];
  it("reads team as a hint: cleaned, cut, never an action", () => {
    expect(ok("t3lab://new?prompt=hi&team=BIM%20coordination").team).toBe("BIM coordination");
    expect(ok("t3lab://new?prompt=hi").team).toBeUndefined();
    expect(ok(`t3lab://new?prompt=hi&team=${"x".repeat(500)}`).team).toHaveLength(200);
    expect(ok("t3lab://new?prompt=hi&team=a%00b%E2%80%AEc").team).toBe("abc");
    // The first of a repeated parameter counts.
    expect(ok("t3lab://new?prompt=hi&team=one&team=two").team).toBe("one");
  });
  it("resolves by id or exact name; unknown and ambiguous names are not guessed", () => {
    expect(resolveLinkTeam("team-bim", teams)).toEqual({ team: teams[0] });
    expect(resolveLinkTeam("bim COORDINATION", teams)).toEqual({ team: teams[0] });
    expect(resolveLinkTeam("Nope", teams)).toEqual({ note: { code: "team-unknown", value: "Nope" } });
    expect(resolveLinkTeam("review", teams)).toEqual({ note: { code: "team-ambiguous", value: "review" } });
  });
  it("a link with a team still holds only the draft: no other field is set by it", () => {
    const link = ok("t3lab://new?prompt=hi&team=Review");
    expect(Object.keys(link).sort()).toEqual(["notes", "prompt", "team"]);
  });
  it("makePromptLink adds the team name", () => {
    expect(makePromptLink({ prompt: "x", team: "BIM coordination" })!.url).toBe("t3lab://new?prompt=x&team=BIM%20coordination");
  });
});

describe("web app links (web+t3lab, OC15)", () => {
  it("open as the same t3lab:// link, once", () => {
    const made = makePromptLink({ prompt: "Check doors & walls" })!;
    const web = webAppLink(made.url);
    expect(web).toMatch(/^web\+t3lab:\/\/new\?/);
    const search = `?link=${encodeURIComponent(web)}`;
    expect(linkFromSearch(search)).toBe(made.url);
    expect(parsePromptLink(linkFromSearch(search)!, [])).toMatchObject({ ok: true, link: { prompt: "Check doors & walls" } });
    expect(linkFromSearch("?link=t3lab%3A%2F%2Fopen")).toBe("t3lab://open");
    expect(linkFromSearch("?link=")).toBeUndefined();
    expect(linkFromSearch("")).toBeUndefined();
    expect(withoutLink({ pathname: "/app", search, hash: "" })).toBe("/app");
    expect(withoutLink({ pathname: "/app", search: `${search}&a=1`, hash: "#x" })).toBe("/app?a=1#x");
  });
});
