import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { ALL_GREETINGS, GREETINGS, partOfDay, pickGreeting } from "./greetings";

type Cat = Record<string, Record<string, unknown>>;
const text = (cat: Cat, key: string) => {
  const [ns, k] = key.split(".") as [string, string];
  return cat[ns]?.[k];
};

describe("Greetings on an empty chat", () => {
  it("every greeting key exists in English and Vietnamese, short enough for one line", () => {
    expect(ALL_GREETINGS.length).toBeGreaterThanOrEqual(12);
    for (const key of ALL_GREETINGS) {
      for (const cat of [en, vi] as unknown as Cat[]) {
        const s = text(cat, key);
        expect(typeof s, key).toBe("string");
        expect((s as string).length, key).toBeLessThanOrEqual(40);
      }
    }
  });

  it("picks from the lines for the time of day and the general ones", () => {
    expect(partOfDay(8)).toBe("morning");
    expect(partOfDay(14)).toBe("afternoon");
    expect(partOfDay(22)).toBe("evening");
    expect(partOfDay(3)).toBe("evening");
    expect(pickGreeting(8, () => 0)).toBe(GREETINGS.morning[0]);
    expect(pickGreeting(14, () => 0.999)).toBe(GREETINGS.any.at(-1));
    expect(GREETINGS.evening).not.toContain(pickGreeting(9, () => 0));
  });
});
