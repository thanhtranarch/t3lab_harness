/** BA46: "Why here" is said in the user's language from the rank codes, with the locale's date. */
import type { AssistantTaskCard } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { setLanguagePref, translate } from "../i18n";
import { TaskCard, whyLines } from "./TaskCard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const card: AssistantTaskCard = {
  id: "c1", kind: "task", projectId: "p", title: "Duct", summary: [], timeline: [], resources: [], signalIds: [],
  state: "proposed", steps: [], links: {}, history: [], createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z",
  due: { date: "2026-12-20", from: "set by you" },
  rankWhy: ["Due Sunday (set by you)", "Blocks the critical issue “Beam”"],
  rankCodes: [{ code: "dueWeekday", date: "2026-12-20", from: "set by you" }, { code: "blocksIssue", title: "“Beam”", critical: true }],
};
const noop = () => {};
const actions = { open: noop, start: noop, act: noop, read: noop };
const text = (n: TestRenderer.ReactTestInstance): string => n.children.map((c) => (typeof c === "string" ? c : text(c))).join("");

describe("Why here (BA46)", () => {
  afterEach(() => act(async () => { await setLanguagePref("en", { remember: false }); }));

  it("vi: the row says it in Vietnamese, with no raw ISO date", async () => {
    await act(async () => { await setLanguagePref("vi", { remember: false }); });
    let r!: TestRenderer.ReactTestRenderer;
    act(() => { r = TestRenderer.create(<AppStateContext.Provider value={{} as AppState}><TaskCard card={card} today="2026-12-15" actions={actions} /></AppStateContext.Provider>); });
    const why = r.root.findAll((n) => n.type === "span" && String(n.props.className).startsWith("today-why"))[0]!;
    expect(text(why)).toBe("Vì sao: Hạn Chủ Nhật (bạn đặt)");
    expect(why.props.title).toContain("Chặn issue khẩn cấp “Beam”");
    expect(why.props.title).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("en: the same words as the card's text; a later date in the locale's form", () => {
    const t = (k: Parameters<typeof translate>[1], v?: Parameters<typeof translate>[2]) => translate("en", k, v);
    const tt = t as Parameters<typeof whyLines>[0];
    expect(whyLines(tt, "en", card)).toEqual(card.rankWhy);
    expect(whyLines(tt, "en", { ...card, rankCodes: [{ code: "dueDate", date: "2027-01-30" }] })).toEqual(["Due Jan 30, 2027"]);
    expect(whyLines(tt, "en", { ...card, rankCodes: [{ code: "dueToday", from: "set in the chat" }] })).toEqual(["Due today (set in the chat)"]);
  });

  it("no arrow or middle dot as a separator (DESIGN.md); a due date set in the chat is said in Vietnamese", () => {
    const tt = ((k: Parameters<typeof translate>[1], v?: Parameters<typeof translate>[2]) => translate("vi", k, v)) as Parameters<typeof whyLines>[0];
    const lines = whyLines(tt, "vi", { ...card, rankCodes: [
      { code: "dependency", first: "str", order: ["str", "arc", "mep", "fitout"] },
      { code: "inZones", where: "Tower › L12 › Corridor · MEP-FP" },
      { code: "dueToday", from: "set in the chat" },
    ] });
    expect(lines).toEqual(["STR làm trước (STR, ARC, MEP, Fit-out)", "Trong khu của bạn (Tower / L12 / Corridor, MEP-FP)", "Hạn hôm nay (đặt trong chat)"]);
  });

  it("a card with no codes keeps its text", () => {
    const { rankCodes: _, ...old } = card;
    expect(whyLines((() => "") as unknown as Parameters<typeof whyLines>[0], "vi", old)).toEqual(card.rankWhy);
  });
});
