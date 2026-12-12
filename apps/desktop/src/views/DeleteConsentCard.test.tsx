import type { PermissionRequestedPayload } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "../core/thread";
import { setLanguagePref } from "../i18n";
import { deleteList, PermissionCard } from "./PermissionCard";

const noop = () => {};
afterEach(async () => {
  await setLanguagePref("en", { remember: false });
});

const deletes = { total: 3, byCategory: [{ category: "Doors", count: 2 }, { category: "Windows", count: 1 }] };
const tool = { server: "revit", name: "move_elements", args: { element_ids: [1001] }, risk: "write" as const, alwaysAsk: true, reason: "Revit would also delete 3 elements (2 Doors, 1 Windows) that this call did not name.", deletes };

describe("the delete card (the add-in's delete guard)", () => {
  it("shows what would go, says nothing changed yet, and offers only Allow once and Deny", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={tool} onDecide={noop} />);
    expect(html).toContain("It would also delete 3 elements that the call did not name: 2 Doors, 1 Windows.");
    expect(html).toContain("Nothing has changed yet.");
    expect(html).toContain("tag-destructive");
    expect(html).toContain("Allow once");
    expect(html).not.toContain("Allow for this chat");
    expect(html).not.toContain("Always allow");
  });

  it("in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<PermissionCard tool={tool} onDecide={noop} />);
    expect(html).toContain("Lệnh này còn xóa thêm 3 đối tượng mà nó không nêu tên: 2 Doors, 1 Windows.");
    expect(html).toContain("Chưa có gì thay đổi.");
    expect(html).not.toContain("It would also delete");
  });

  it("names at most six categories and counts the rest", () => {
    const many = { total: 9, byCategory: Array.from({ length: 8 }, (_, i) => ({ category: `C${i}`, count: i < 7 ? 1 : 2 })) };
    expect(deleteList(many)).toBe("1 C0, 1 C1, 1 C2, 1 C3, 1 C4, 1 C5, +3");
    expect(deleteList({ total: 2, byCategory: [] })).toBe("2");
  });

  it("the thread keeps the deletes of a second question on a call that already ran once", () => {
    const ev = (type: string, payload: unknown, seq: number) => ({ id: `e${seq}`, seq, type, conversationId: "c", runId: "r", from: { kind: "system", id: "core" }, ts: "", payload }) as never;
    let s = reduceThread(emptyThread, ev("tool.call", { callId: "k1", toolId: "revit__move_elements", server: "revit", name: "move_elements", args: {}, risk: "write" }, 1));
    s = reduceThread(s, ev("permission.requested", { requestId: "q1", callId: "k1", toolId: "revit__move_elements", server: "revit", name: "move_elements", args: {}, risk: "write", alwaysAsk: true, deletes } satisfies PermissionRequestedPayload, 2));
    expect(s.tools.k1).toMatchObject({ status: "asking", alwaysAsk: true, deletes });
  });
});
