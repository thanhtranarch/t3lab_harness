/** CN11: the join link and organiser of calendar events, and a dropped transcript file becoming cards. */
import { readFileSync } from "node:fs";
import { parseTranscriptText, parseVtt } from "@t3lab/assistant-core";
import type { AssistantCard } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { eventSignal } from "../src/assistant/msGraph/calendar.js";
import { setup } from "./assistantHelpers.js";
import { makeDocx } from "./fixtures/makeOffice.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/assistant/${name}`, import.meta.url));
const JOIN = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d";
const event = (projectId: string) =>
  eventSignal(projectId, {
    id: "AAA", subject: "MEP coordination", start: { dateTime: "2026-12-16T07:00:00.0000000" },
    organizer: { emailAddress: { name: "Lan Tran" } }, webLink: "https://outlook.office.com/calendar/item/AAA",
    onlineMeeting: { joinUrl: JOIN },
  }, new Date("2026-12-15T00:00:00Z"))!;

type Result = { utterances: number; kept: number; signals: number; cardIds: string[]; meeting?: string };
const drop = (service: ReturnType<typeof setup>["service"], projectId: string, name: string, file: Buffer) =>
  assistantRpc({ assistant: service }, "assistant.transcript", { projectId, name, data: file.toString("base64"), modified: "2026-12-16T09:00:00.000Z" }) as Promise<Result>;

describe("transcript parsing (CN11)", () => {
  it("reads Teams voice tags and joins a sentence cut across cues; Zoom's Name: text", () => {
    const teams = parseVtt(fixture("teams-meeting.vtt").toString("utf8")).utterances;
    expect(teams.map((u) => [u.speaker, u.at])).toEqual([["Lan Tran", 3], ["Minh Le", 9], ["Minh Le", 725]]);
    expect(teams[0]!.text).toBe("Please send the L12 sprinkler sections by Friday.");
    expect(teams[1]!.text).toBe("Good morning & hello.");
    const zoom = parseVtt(fixture("zoom-meeting.transcript.vtt").toString("utf8")).utterances;
    expect(zoom[0]).toEqual({ at: 1, speaker: "Hoa Pham", text: "Please update the door schedule." });
  });

  it("reads the three text layouts of a .docx", () => {
    const want = [{ at: 63, speaker: "Lan Tran", text: "Please check the riser." }];
    expect(parseTranscriptText("MEP coordination\nLan Tran   1:03\nPlease check the riser.").utterances).toEqual(want);
    expect(parseTranscriptText("Lan Tran 1:03\nPlease check the riser.").utterances).toEqual(want);
    expect(parseTranscriptText("0:1:3.0 --> 0:1:5.2\nLan Tran\nPlease check the riser.").utterances).toEqual(want);
    expect(parseTranscriptText("Transcript\n00:01:03\nLan Tran: Please check the riser.").utterances).toEqual(want);
    expect(parseTranscriptText("just some notes").utterances).toEqual([]);
  });
});

describe("meetings (CN11)", () => {
  it("a calendar event's card carries the join link and the organiser", () => {
    const { service, project } = setup({ start: "2026-12-15T03:00:00.000Z" });
    const r = service.ingest([event(project.id)]);
    const card = service.card(r.cardIds[0]!)!.card as AssistantCard;
    expect(card.summary[0]!.text).toContain("organised by Lan Tran");
    expect(card.resources[0]).toMatchObject({ label: "Join: MEP coordination", link: JOIN });
  });

  it("a dropped .vtt becomes cards with speaker, time and the meeting's link, once", async () => {
    const { service, project } = setup({ start: "2026-12-15T03:00:00.000Z" });
    service.ingest([event(project.id)]);
    const r = await drop(service, project.id, "MEP coordination.vtt", fixture("teams-meeting.vtt"));
    expect(r).toMatchObject({ utterances: 3, kept: 2, signals: 2, meeting: "MEP coordination" });
    const signals = r.cardIds.flatMap((id) => service.card(id)!.signals).filter((s) => s.source === "transcript");
    const ask = signals.find((s) => s.author === "Minh Le")!;
    expect(ask).toMatchObject({ time: "2026-12-16T07:12:05.000Z", link: JOIN, kind: "question" });
    expect(ask.excerpt).toContain("MEP coordination, at 0:12:05");
    expect(service.card(r.cardIds[0]!)!.card.resources.map((x) => x.link)).toContain(JOIN);
    expect((await drop(service, project.id, "MEP coordination.vtt", fixture("teams-meeting.vtt"))).signals).toBe(0);
  });

  it("a .docx with no matching meeting still gives cards, with no link", async () => {
    const { service, project } = setup({ start: "2026-12-15T03:00:00.000Z" });
    const docx = makeDocx([{ text: "Site walk" }, { text: "Lan Tran   0:40" }, { text: "Please check the L12 riser." }]);
    const r = await drop(service, project.id, "Site walk.docx", docx);
    expect(r).toMatchObject({ kept: 1, signals: 1 });
    expect(r.meeting).toBeUndefined();
    const s = service.card(r.cardIds[0]!)!.signals[0]!;
    expect(s).toMatchObject({ source: "transcript", author: "Lan Tran", time: "2026-12-16T09:00:00.000Z" });
    expect(s.link).toBeUndefined();
  });

  it("refuses another file type, a broken .docx and a file with nothing said", async () => {
    const { service, project } = setup();
    await expect(drop(service, project.id, "a.txt", Buffer.from("x"))).rejects.toThrow(/\.vtt or \.docx/);
    await expect(drop(service, project.id, "a.docx", Buffer.from("x"))).rejects.toThrow(/cannot be read/);
    await expect(drop(service, project.id, "a.vtt", Buffer.from("WEBVTT\n"))).rejects.toThrow(/No transcript/);
  });
});
