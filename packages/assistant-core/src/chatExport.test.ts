import { describe, expect, it } from "vitest";
import { chatMessageKind, messageKey, parseWhatsAppExport } from "./chatExport.js";

/** A 200-line exported group chat (Android style, day first) with notices, media and multi-line messages. */
function whatsAppFixture(): string {
  const out = ["17/12/2026, 08:00 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.", "17/12/2026, 08:01 - Lan created group \"Hotel site\""];
  const talk = [
    ["Lan", "Chào cả nhà"],
    ["Minh", "Anh Hùng kiểm tra giúp em ống chữa cháy tầng 12 trước thứ 6 nhé"],
    ["Hùng", "Ok em"],
    ["Lan", "<Media omitted>"],
    ["Minh", "Chốt dùng trần thạch cao cho sảnh tầng 1"],
    ["Hùng", "Cao độ trần hành lang tầng 12 là bao nhiêu?"],
    ["Lan", "IMG-20261217-WA0003.jpg (file attached)\nẢnh hiện trạng tầng 12"],
    ["Minh", "haha"],
  ];
  let i = 0;
  while (out.length < 200) {
    const [who, text] = talk[i % talk.length]!;
    const min = 2 + Math.floor(i / 2);
    out.push(`17/12/2026, ${String(8 + Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")} - ${who}: ${text}${i % talk.length === 1 ? ` (${i})` : ""}`);
    i++;
  }
  return out.slice(0, 200).join("\n");
}

describe("WhatsApp export (BA40)", () => {
  it("reads Android lines, joins continuation lines, lists media and skips notices", () => {
    const p = parseWhatsAppExport(whatsAppFixture());
    expect(p.order).toBe("dmy");
    expect(p.skipped).toBe(2);
    expect(p.messages[0]).toEqual({ at: "2026-12-17T08:02", author: "Lan", text: "Chào cả nhà", attachments: [] });
    const photo = p.messages.find((m) => m.attachments.length)!;
    expect(photo.attachments).toEqual(["IMG-20261217-WA0003.jpg"]);
    expect(photo.text).toBe("Ảnh hiện trạng tầng 12");
    expect(p.messages.find((m) => m.text === "")).toBeDefined(); // the omitted media leaves an empty message
  });

  it("reads iPhone lines with seconds, and US month-first lines with AM/PM", () => {
    const ios = parseWhatsAppExport("[17/12/2026, 09:41:05] Lan: Please send the L12 sections\n[17/12/2026, 09:42:00] Minh: \u200e<attached: 00000012-PHOTO-2026-12-17.jpg>");
    expect(ios.messages.map((m) => [m.at, m.author, m.text, m.attachments])).toEqual([["2026-12-17T09:41", "Lan", "Please send the L12 sections", []], ["2026-12-17T09:42", "Minh", "", ["00000012-PHOTO-2026-12-17.jpg"]]]);
    const us = parseWhatsAppExport("12/17/26, 9:41\u202fPM - Lan: Check the riser at L12\n12/18/26, 7:05 AM - Minh: ok");
    expect(us.order).toBe("mdy");
    expect(us.messages.map((m) => m.at)).toEqual(["2026-12-17T21:41", "2026-12-18T07:05"]);
  });

  it("keeps work, questions, decisions and dates; drops small talk", () => {
    const today = "2026-12-17";
    expect(chatMessageKind("Anh kiểm tra giúp em ống chữa cháy tầng 12", today)).toBe("request");
    expect(chatMessageKind("Cao độ trần hành lang tầng 12 là bao nhiêu?", today)).toBe("question");
    expect(chatMessageKind("Chốt dùng trần thạch cao cho sảnh", today)).toBe("decision");
    expect(chatMessageKind("Họp lúc 9h ngày mai", today)).toBe("deadline");
    expect(chatMessageKind("haha", today)).toBeUndefined();
    expect(chatMessageKind("Ok em", today)).toBeUndefined();
  });

  it("gives the same message the same key", () => {
    const m = { at: "2026-12-17T09:41", author: "Lan", text: "x" };
    expect(messageKey(m)).toBe(messageKey({ ...m }));
    expect(messageKey(m)).not.toBe(messageKey({ ...m, text: "y" }));
    expect(messageKey(m)).toMatch(/^[0-9a-f]{16}$/);
  });
});
