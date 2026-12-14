import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { ComposerHelp } from "./ComposerParts";

const noop = () => {};
const KEYS: [string, string, string][] = [
  ["Enter / Shift+Enter", "Send the message; Shift+Enter for a new line", "Gửi tin nhắn; Shift+Enter để xuống dòng"],
  ["Ctrl+B", "Show or hide the chats list", "Mở hoặc đóng danh sách chat"],
  ["Ctrl+N", "Start a new chat", "Bắt đầu chat mới"],
  ["Ctrl+.", "Stop the running answer", "Dừng câu trả lời đang chạy"],
  ["Ctrl+/", "Show or hide this help", "Mở hoặc đóng phần trợ giúp này"],
  ["Ctrl+Shift+A", "Go to the agent picker", "Chuyển tới bộ chọn agent"],
  ["Alt+↑", "Edit the last queued message", "Sửa tin nhắn xếp hàng cuối cùng"],
  ["A / D", "Allow once or deny, on a focused approval card", "Cho phép một lần hoặc từ chối, khi thẻ phê duyệt đang được chọn"],
];

afterEach(() => setLanguagePref("en", { remember: false }));
beforeEach(() => setLanguagePref("en", { remember: false }));

describe("ComposerHelp lists the W.2.4 keys", () => {
  it("every key with its English text", () => {
    const html = renderToStaticMarkup(<ComposerHelp onClose={noop} />);
    for (const [key, en] of KEYS) {
      expect(html).toContain(key);
      expect(html).toContain(en);
    }
  });

  it("every key with its Vietnamese text", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<ComposerHelp onClose={noop} />);
    for (const [key, , vi] of KEYS) {
      expect(html).toContain(key);
      expect(html).toContain(vi);
    }
    expect(html).not.toContain("Stop the running answer");
  });
});
