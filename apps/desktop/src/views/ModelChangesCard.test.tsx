import type { ModelChangesSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "../core/thread";
import { setLanguagePref } from "../i18n";
import { hostApp, ModelChangesCard } from "./ModelChangesCard";

afterEach(async () => {
  await setLanguagePref("en", { remember: false });
});

const ok: ModelChangesSummary = { created: 1, modified: 2, deleted: 0, deletedOther: 0, changesTotal: 3, verify: { checked: 3, matched: 3, mismatched: [], outcome: "verified" } };
const partial: ModelChangesSummary = {
  created: 0, modified: 2, deleted: 1, deletedOther: 2, changesTotal: 3,
  verify: { checked: 2, matched: 1, mismatched: [{ id: "1002", field: "Length", expected: 4000, actual: null }], outcome: "partial" },
};

describe("the Model changes card (question 9)", () => {
  it("shows the counts and that every value landed", () => {
    const html = renderToStaticMarkup(<ModelChangesCard changes={ok} server="revit" />);
    expect(html).toContain("Model changes in Revit");
    expect(html).toContain("1 created · 2 modified · 0 deleted");
    expect(html).toContain("Read back: all 3 values landed.");
    expect(html).toContain('role="status"');
  });

  it("partial: what did not land, what Revit also deleted, as an alert", () => {
    const html = renderToStaticMarkup(<ModelChangesCard changes={partial} server="revit" />);
    expect(html).toContain("Revit also deleted 2 elements that the call did not name.");
    expect(html).toContain("Read back: 1 of 2 values did not land. Check the model in Revit.");
    expect(html).toContain("1002, Length:");
    expect(html).toContain("expected 4000, found —");
    expect(html).toContain('role="alert"');
  });

  it("not_checked asks the user to check", () => {
    const html = renderToStaticMarkup(<ModelChangesCard changes={{ ...ok, verify: { checked: 0, matched: 0, mismatched: [], outcome: "not_checked" } }} server="autocad" />);
    expect(html).toContain("AutoCAD did not read this write back. Check the model in AutoCAD.");
    expect(hostApp("sketchup-bridge")).toBe("sketchup-bridge");
  });

  it("in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<ModelChangesCard changes={partial} server="revit" />);
    expect(html).toContain("Thay đổi trong model Revit");
    expect(html).toContain("0 tạo mới · 2 sửa · 1 xóa");
    expect(html).toContain("Đọc lại: 1 trên 2 giá trị không được ghi.");
    expect(html).not.toContain("Read back");
  });

  it("the chat keeps it from the tool.result event", () => {
    const ev = (type: string, payload: unknown, seq: number) => ({ id: `e${seq}`, seq, type, conversationId: "c", runId: "r", from: { kind: "system", id: "core" }, ts: "", payload }) as never;
    let s = reduceThread(emptyThread, ev("tool.call", { callId: "c1", toolId: "revit__set_parameter", server: "revit", name: "set_parameter", args: {}, risk: "write" }, 1));
    s = reduceThread(s, ev("tool.result", { callId: "c1", toolId: "revit__set_parameter", text: "{}", isError: false, durationMs: 5, modelChanges: ok }, 2));
    expect(s.tools.c1).toMatchObject({ status: "done", modelChanges: ok });
  });
});
