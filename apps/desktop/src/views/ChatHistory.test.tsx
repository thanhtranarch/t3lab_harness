import type { Conversation } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { filterChats, foldText } from "./ChatHistory";

const chat = (id: string, title: string) => ({ id, title }) as Conversation;
const chats = [chat("1", "Kiểm tra cửa chống cháy"), chat("2", "CLI: list files"), chat("3", "Đổi tên sheet A-101"), chat("4", "CLI: write a note")];

describe("chat search", () => {
  it("folds case and Vietnamese marks", () => {
    expect(foldText("Kiểm Tra ĐỔI")).toBe("kiem tra doi");
  });

  it("filters titles as you type, by every word, without marks", () => {
    expect(filterChats(chats, "").map((c) => c.id)).toEqual(["1", "2", "3", "4"]);
    expect(filterChats(chats, "kiem").map((c) => c.id)).toEqual(["1"]);
    expect(filterChats(chats, "doi ten").map((c) => c.id)).toEqual(["3"]);
    expect(filterChats(chats, "cli note").map((c) => c.id)).toEqual(["4"]);
    expect(filterChats(chats, "cli").map((c) => c.id)).toEqual(["2", "4"]);
    expect(filterChats(chats, "zzz")).toEqual([]);
  });
});
