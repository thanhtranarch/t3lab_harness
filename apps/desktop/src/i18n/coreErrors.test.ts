import { describe, expect, it } from "vitest";
import { translateCoreError } from "./coreErrors";

describe("Core error texts in the UI language", () => {
  it("keeps English as sent", () => {
    expect(translateCoreError("Project not found", "en")).toBe("Project not found");
  });
  it("translates common errors to Vietnamese and keeps the values", () => {
    expect(translateCoreError("Project not found", "vi")).toBe("Không tìm thấy project.");
    expect(translateCoreError("Unknown provider account: ollama-2", "vi")).toBe("Không có tài khoản nhà cung cấp ollama-2.");
    expect(translateCoreError("The project has no folder. Set one in the project settings.", "vi")).toMatch(/^Project chưa có thư mục/);
    expect(translateCoreError("This device may not call batch.start. Change its access in Settings → Devices on the PC.", "vi")).toContain("(batch.start)");
    expect(translateCoreError("It did not answer within 30 s. Check that the command …", "vi")).toMatch(/^Server không trả lời trong 30 giây/);
    expect(translateCoreError("Prices are not available", "vi")).toBe("Chức năng này không dùng được ở đây (Prices).");
    expect(translateCoreError("Turned off by your organization's policy.", "vi")).toBe("Chính sách của tổ chức đã tắt chức năng này.");
  });
  it("leaves unknown messages as the Core wrote them", () => {
    expect(translateCoreError("path: Required", "vi")).toBe("path: Required");
  });
});
