import { describe, expect, it } from "vitest";
import { answerQuestion, answerText, parseQuestion } from "./ask.js";
import { HOTEL_ZONES_JSON } from "./__fixtures__/hotel.js";
import type { TaskCard, UpdateCard } from "./cards.js";
import { indexZones, parseZones } from "./zones.js";

const parsed = parseZones(HOTEL_ZONES_JSON);
if (!parsed.ok) throw new Error("fixture");
const zones = indexZones(parsed.zones);
const NOW = "2026-12-16T03:00:00.000Z";
const TODAY = "2026-12-16"; // Wednesday
const g = (value: string) => ({ value, confidence: 1, by: "user" as const, reason: "" });
const line = (kind: "request" | "decision" | "question", text: string) => ({ signalId: "s", source: "outlook" as const, kind, time: "2026-12-14T00:00:00.000Z", text });
const task = (id: string, title: string, p: Partial<TaskCard> = {}): TaskCard => ({
  id, kind: "task", state: "accepted", projectId: "p1", title, summary: [], timeline: [], resources: [{ label: "mail", link: `https://outlook.office.com/${id}` }], signalIds: ["s"], steps: [], links: {}, history: [],
  createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z", ...p,
});
const as = (name: string, ack?: "sent" | "accepted" | "declined") => ({ name, at: "2026-12-10T00:00:00.000Z", ...(ack ? { ack } : {}) });
const cards = [
  task("duct", "Re-route duct at L12 grid C–D (RFI-031)", { zone: g("t-l12"), discipline: g("mep-hvac"), due: { date: "2026-12-15", from: "mail" }, assignee: as("Minh", "sent") }),
  task("ceil", "Corridor ceiling height L12", { zone: g("t-l12-cor"), discipline: g("arc"), due: { date: "2026-12-16", from: "mail" }, assignee: as("Lan") }),
  task("spr", "Sprinkler main L13 corridor", { zone: g("t-l13-cor"), discipline: g("mep-fp"), due: { date: "2026-12-18", from: "mail" }, assignee: as("Thảo") }),
  task("drain", "B2 drainage falls", { zone: g("b-b2"), discipline: g("mep-pl"), due: { date: "2026-12-28", from: "mail" }, assignee: as("Đức", "declined") }),
  task("lobby", "Lobby ceiling finish", { zone: g("p-l1-lobby"), discipline: g("arc"), timeline: [line("decision", "Client approved the timber finish")], assignee: as("Lan") }),
  task("beam", "Beam depth at L12 for ducts", { zone: g("t-l12"), discipline: g("str"), due: { date: "2026-12-14", from: "mail" }, assignee: as("Huy") }),
  task("roof", "Roof drain outlets", { zone: g("t-rf"), discipline: g("mep-pl"), state: "done", assignee: as("Đức") }),
  task("pods", "Bathroom pod connections RFI-040", { discipline: g("mep-pl"), snoozedUntil: "2026-12-20T00:00:00.000Z" }),
  task("kit", "Kitchen exhaust riser", { zone: g("p-l3-kitchen"), discipline: g("mep-hvac"), due: { date: "2026-12-17", from: "mail" }, assignee: as("Minh") }),
  { id: "upd", kind: "update", read: false, projectId: "p1", title: "STR rev C issued", summary: [], timeline: [line("decision", "STR rev C decided: beams lowered at L12")], resources: [], signalIds: ["s"], zone: g("t-l12"), createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z" } as UpdateCard,
];
const people = ["Minh", "Lan", "Thảo", "Đức", "Huy"];

describe("ask the assistant (BA34): 20 eval questions", () => {
  // [question, expected card ids (all must be cited, nothing else)]
  const evals: [string, string[]][] = [
    ["What is overdue?", ["beam", "duct"]],
    ["What is overdue on L12?", ["beam", "duct"]],
    ["Việc nào quá hạn ở tầng 12?", ["beam", "duct"]],
    ["What is due today?", ["ceil"]],
    ["What is due this week?", ["beam", "duct", "ceil", "kit", "spr"]],
    ["What does Minh have this week?", ["duct", "kit"]],
    ["Việc của Lan tuần này?", ["ceil"]],
    ["What is waiting on others?", ["beam", "duct", "drain"]],
    ["Anything about RFI-031?", ["duct"]],
    ["Anything about RFI-040?", ["pods"]],
    ["What was decided?", ["lobby", "upd"]],
    ["What was decided at L12?", ["upd"]],
    ["What is snoozed?", ["pods"]],
    ["What is done?", ["roof"]],
    ["Open MEP tasks on L13?", ["spr"]],
    ["What is open in the kitchen?", ["kit"]],
    ["Tasks about drainage", ["drain"]],
    ["Anything on the lobby ceiling?", ["lobby"]],
    ["What should Huy do?", ["beam"]],
    ["Việc đang mở ở hầm 2?", ["drain"]],
  ];
  it.each(evals)("%s", (q, expected) => {
    const a = answerQuestion(q, cards, { now: NOW, today: TODAY, zones, people });
    expect([...a.cardIds].sort(), JSON.stringify(a.query)).toEqual([...expected].sort());
    // Every sentence about a card cites it, and every cite is a listed source.
    const n = a.sources.length;
    for (const s of a.sentences) for (const c of s.cites) expect(c).toBeGreaterThanOrEqual(1), expect(c).toBeLessThanOrEqual(n);
    for (const s of a.sentences.slice(1)) expect(s.cites.length).toBe(1);
  });

  it("says when nothing matches and prints sources with links", () => {
    const none = answerQuestion("What is overdue on the roof?", cards, { now: NOW, today: TODAY, zones, people });
    expect(none.sentences[0]!.text).toMatch(/^No cards overdue \(.+\)\.$/);
    expect(none.sources).toEqual([]);
    const a = answerQuestion("Anything about RFI-031?", cards, { now: NOW, today: TODAY, zones, people });
    expect(answerText(a)).toContain("[1] Re-route duct at L12 grid C–D (RFI-031) (card duct, https://outlook.office.com/duct)");
    expect(answerQuestion("Việc nào quá hạn?", cards, { now: NOW, today: TODAY, zones, people, lang: "vi" }).sentences[0]!.text).toBe("2 thẻ quá hạn.");
    expect(parseQuestion("What does Minh have?", { people }).person).toBe("Minh");
  });
});
