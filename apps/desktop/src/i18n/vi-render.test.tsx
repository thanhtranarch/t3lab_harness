import type { ChangeSet, RunSummary } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChangeBars } from "../views/ChangeBars";
import { PermissionCard } from "../views/PermissionCard";
import { ComposerHelp } from "../views/ComposerParts";
import { RunSummaryCard } from "../views/RunSummaryCard";
import { ChatActionsView } from "../remote/RemoteParts";
import { setLanguagePref } from "./index";

beforeEach(() => setLanguagePref("vi", { remember: false }));
afterEach(() => setLanguagePref("en", { remember: false }));

const noop = () => {};

describe("components in Vietnamese", () => {
  it("the approval card", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: { path: "a.txt" }, risk: "write" }} onDecide={noop} />);
    for (const s of ["Cần phê duyệt", "Thay đổi dữ liệu", "Trợ lý muốn chạy", "Cho phép một lần", "Cho phép trong chat này", "Luôn cho phép trong dự án này", "Từ chối"]) expect(html).toContain(s);
    expect(html).not.toContain("Allow once");
  });

  it("the composer help keeps the command keywords and translates their descriptions", () => {
    const html = renderToStaticMarkup(<ComposerHelp onClose={noop} />);
    expect(html).toContain("/new");
    expect(html).toContain("/search");
    expect(html).toContain("Bắt đầu một chat mới trong dự án này");
    expect(html).not.toContain("Start a new chat");
  });

  it("the change bar of a Revit change set", () => {
    const cs = {
      id: "cs1", conversationId: "c", state: "open", target: "revit", createdAt: "", updatedAt: "",
      document: { path: "D:/A.rvt", title: "A", version: "2025" },
      items: [
        { kind: "revit", mode: "staged", id: "i1", status: "pending", excluded: false, elementId: 1, category: "Walls", elementName: "W", parameter: "Mark", before: "1", after: "2", warnings: [], from: { kind: "model", id: "m" } },
        { kind: "revit", mode: "staged", id: "i2", status: "pending", excluded: false, elementId: 2, category: "Walls", elementName: "W", parameter: "Mark", before: "1", after: "2", warnings: [], from: { kind: "model", id: "m" } },
      ],
    } as unknown as ChangeSet;
    const html = renderToStaticMarkup(<ChangeBars sets={[cs]} reviewing={null} onReview={noop} />);
    expect(html).toContain("2 thay đổi");
    expect(html).toContain("cho 2 đối tượng trong");
    expect(html).toContain("Đang chờ, chưa vào model");
    expect(html).toContain(">Duyệt<");
  });

  it("the run summary", () => {
    const s = {
      runId: "r", conversationId: "c", status: "finished", actor: { kind: "model", id: "m", label: "m1" }, wallMs: 4200, startedAt: "", endedAt: "",
      turns: { count: 2, tokensIn: 1200, tokensOut: 40 }, tools: { calls: 3, failed: 1, denied: 0, stopped: 0, timeMs: 900, byTool: [] },
      approvals: { asked: 1, allowed: 1, denied: 0, waitMs: 0 }, questions: { asked: 0, answered: 0 }, sources: [], timeline: [{ lane: "model", label: "Turn 1", startMs: 0, endMs: 100, status: "ok" }],
      delegations: [], orchestrations: [], checks: [],
    } as unknown as RunSummary;
    const html = renderToStaticMarkup(<RunSummaryCard summary={s} onOpenRef={noop} exportable={false} />);
    for (const x of ["Tóm tắt lượt chạy", "Đã xong", "Thời gian", "4,2 giây", "Lượt model", "1,2K vào, 40 ra", "3 lệnh gọi, 1 lỗi", "Phê duyệt", "Dòng thời gian"]) expect(html).toContain(x);
  });

  it("the phone's More sheet", () => {
    const html = renderToStaticMarkup(<ChatActionsView canHandOff={false} onPick={noop} />);
    expect(html).toContain("Chạy pipeline");
    expect(html).toContain("Chạy song song");
    expect(html).toContain("Hãy gửi một tin nhắn trước");
  });
});
