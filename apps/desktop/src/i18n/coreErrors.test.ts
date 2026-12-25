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
    expect(translateCoreError('Another open change set also changes 2 elements of this one (also changed in: "Structure"). Nothing was changed. Review both, then apply anyway or discard one.', "vi")).toBe('Một change set đang mở khác cũng thay đổi cùng đối tượng hoặc file (cũng thay đổi trong: "Structure"). Không có gì thay đổi. Hãy duyệt cả hai, rồi vẫn áp dụng hoặc bỏ một bộ.');
    expect(translateCoreError("Lead only", "vi")).toBe("Chỉ trưởng nhóm");
    expect(translateCoreError("settings.url: A manual proxy needs an address", "vi")).toBe("Proxy thủ công cần có địa chỉ.");
    expect(translateCoreError("settings.url: Use a proxy address such as http://proxy.example.com:8080", "vi")).toBe("Hãy nhập địa chỉ proxy, ví dụ http://proxy.example.com:8080.");
  });
  it("leaves unknown messages as the Core wrote them", () => {
    expect(translateCoreError("path: Required", "vi")).toBe("path: Required");
  });
});
