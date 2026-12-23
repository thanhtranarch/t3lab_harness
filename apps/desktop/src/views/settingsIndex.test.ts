import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messagesIn, setLanguagePref } from "../i18n";
import { searchSections, type Section } from "./Sections";
import { SECTION_SOURCES, settingNames } from "./settingsIndex";

const sections = (): Section[] => Object.keys(SECTION_SOURCES).map((id) => ({ id, label: id, names: settingNames(id), render: () => null }));

describe("search in Settings", () => {
  it("has a line for every section of the page, and every line finds messages", () => {
    const src = readFileSync(new URL("./SettingsView.tsx", import.meta.url), "utf8");
    const ids = [...src.matchAll(/\{ id: "([a-z-]+)", label:/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(10);
    expect(Object.keys(SECTION_SOURCES).sort()).toEqual([...ids].sort());
    for (const source of Object.values(SECTION_SOURCES).flat()) expect(messagesIn(source), source).not.toEqual([]);
  });

  it("finds a section by the name of a setting in it, and says which", () => {
    const [hit] = searchSections(sections(), "tool rows");
    expect(hit!.id).toBe("general");
    expect(String(hit!.meta).toLowerCase()).toContain("tool rows");
    expect(searchSections(sections(), "qqqq")).toEqual([]);
    expect(searchSections(sections(), "  ")).toHaveLength(Object.keys(SECTION_SOURCES).length);
  });

  it("follows the language on screen, with or without accents", async () => {
    await setLanguagePref("vi", { remember: false });
    try {
      const names = settingNames("general");
      const name = names.find((n) => /[À-ỹ]/.test(n) && !/đ/i.test(n))!;
      const bare = name.normalize("NFD").replace(/\p{M}/gu, "");
      expect(searchSections(sections(), bare).map((s) => s.id)).toContain("general");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });

});
