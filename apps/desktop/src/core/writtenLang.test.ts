import { describe, expect, it } from "vitest";
import { lastWrittenLang, writtenLang } from "./writtenLang";

describe("writtenLang", () => {
  it("reads Vietnamese from its letters, English from plain words", () => {
    expect(writtenLang("okay, ưng rồi")).toBe("vi");
    expect(writtenLang("Kiểm tra tất cả cửa ở Level 2")).toBe("vi");
    expect(writtenLang("check every door on Level 2")).toBe("en");
  });

  it("says nothing for too little, code, paths and links", () => {
    expect(writtenLang("ok")).toBeUndefined();
    expect(writtenLang("42")).toBeUndefined();
    expect(writtenLang("`doc.GetElement(id)` https://example.com/a/b /plan")).toBeUndefined();
  });

  it("takes the user's latest message that shows a language", () => {
    const m = (role: string, text: string) => ({ role, text });
    expect(lastWrittenLang([m("user", "check every door please"), m("assistant", "Xong rồi"), m("user", "ok")])).toBe("en");
    expect(lastWrittenLang([m("user", "check every door please"), m("user", "sửa giúp tôi")])).toBe("vi");
    expect(lastWrittenLang([m("assistant", "Xong rồi")])).toBeUndefined();
  });
});
