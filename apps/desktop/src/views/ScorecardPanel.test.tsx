import type { Scorecard } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { ScorecardTable } from "./ScorecardPanel";

const CARD: Scorecard = {
  since: "2026-09-14T00:00:00.000Z",
  rows: [
    { kind: "skill", id: "check-doors", runs: 5, approvals: 3, rejections: 1, undos: 2, errors: 4, failStreak: 3, evalScore: 0.5, lastUsed: "2026-12-10T08:00:00.000Z", flag: "weak" },
    { kind: "recipe", id: "rename-sheets", runs: 2, approvals: 0, rejections: 0, undos: 0, errors: 0, failStreak: 0, evalScore: null, lastUsed: "2026-12-11T08:00:00.000Z" },
    { kind: "skill", id: "idle", runs: 0, approvals: 0, rejections: 0, undos: 0, errors: 0, failStreak: 0, evalScore: null, flag: "unused" },
  ],
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Improve → Skills and recipes", () => {
  it("lists numbers per item and flags a weak and an unused one", () => {
    void setLanguagePref("en", { remember: false });
    const html = renderToStaticMarkup(<ScorecardTable card={CARD} />);
    const plain = text(html);
    for (const s of ["check-doors", "rename-sheets", "Weak: 3 failures in a row", "Unused", "50%", "Recipe", "Skill"]) expect(plain).toContain(s);
    expect(html).toContain("sc-weak");
    expect(html).toContain("sc-unused");
  });

  it("says so when nothing was used, and speaks Vietnamese", async () => {
    await setLanguagePref("en", { remember: false });
    expect(text(renderToStaticMarkup(<ScorecardTable card={{ since: CARD.since, rows: [] }} />))).toContain("No skill or recipe was used");
    await setLanguagePref("vi", { remember: false });
    expect(text(renderToStaticMarkup(<ScorecardTable card={CARD} />))).toContain("Yếu: lỗi 3 lần liên tiếp");
    await setLanguagePref("en", { remember: false });
  });
});
