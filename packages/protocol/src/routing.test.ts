import { describe, expect, it } from "vitest";
import { chooseRoute, classifyTask, proposeRoutes, routeKey, type RouteScore, type RouteTarget } from "./routing.js";

const local: RouteTarget = { kind: "native", accountId: "ollama", model: "qwen", local: true };
const cloud: RouteTarget = { kind: "native", accountId: "anthropic", model: "big" };
const claude: RouteTarget = { kind: "agent", agentId: "claude-code" };
const score = (target: RouteTarget, tag: string, accuracy: number, extra: Partial<RouteScore> = {}): RouteScore =>
  ({ target, tag, accuracy, cases: 2, avgMs: 1000, tokensPerCase: 500, errors: 0, ...extra });

describe("classifyTask", () => {
  it.each([
    ["Which numbers break the naming rule?", "naming"],
    ["Kiểm tra quy tắc đặt tên sheet", "naming"],
    ["List the levels in the Revit model", "revit"],
    ["Liệt kê các tham số của tường", "revit"],
    ["On which sheet is door KD-07?", "search"],
    ["Cửa D-104 nằm ở bản vẽ nào?", "search"],
    ["What is the title of sheet A-102?", "sheets"],
    ["Minimum stair riser height in the spec?", "files"],
    ["Theo chỉ dẫn kỹ thuật, chiều cao tối thiểu là bao nhiêu?", "files"],
    ["Hello", "other"],
  ])("%s → %s", (text, tag) => expect(classifyTask(text)).toBe(tag));
  it("grounded messages are knowledge tasks", () => expect(classifyTask("Hello", { grounded: true })).toBe("knowledge"));
});

describe("proposeRoutes", () => {
  it("picks the cheapest target that is as good as the best, local first", () => {
    const t = proposeRoutes([score(local, "sheets", 0.97), score(cloud, "sheets", 1), score(claude, "sheets", 1, { tokensPerCase: 0 })]);
    expect(t.routes.sheets).toEqual(local);
  });
  it("skips targets below the bar or with errors, and tags nobody passes", () => {
    const t = proposeRoutes([
      score(local, "files", 0.5), score(cloud, "files", 0.9), score(claude, "files", 1, { errors: 1 }),
      score(local, "naming", 0.4), score(cloud, "naming", 0.7),
    ]);
    expect(t.routes.files).toEqual(cloud);
    expect(t.routes.naming).toBeUndefined();
    expect(routeKey(t.fallback!)).toBe(routeKey(cloud));
  });
  it("ranks priced targets by money before targets with tokens only", () => {
    const cheap = { ...cloud, model: "cheap" };
    const t = proposeRoutes([score(cloud, "files", 1, { tokensPerCase: 100, costPerCase: 0.05 }), score(cheap, "files", 1, { tokensPerCase: 900, costPerCase: 0.01 }), score(claude, "files", 1, { tokensPerCase: 50 })]);
    expect(t.routes.files).toEqual(cheap);
  });
  it("gives no fallback when no target is good enough overall", () => {
    expect(proposeRoutes([score(local, "files", 0.3), score(local, "knowledge", 0.9)]).fallback).toBeUndefined();
  });
  it("measured tokens beat unknown cost; then the faster one wins", () => {
    expect(proposeRoutes([score(claude, "search", 1, { tokensPerCase: 0 }), score(cloud, "search", 1)]).routes.search).toEqual(cloud);
    const fast = { ...cloud, model: "fast" };
    expect(proposeRoutes([score(cloud, "search", 1, { avgMs: 900 }), score(fast, "search", 1, { avgMs: 300 })]).routes.search).toEqual(fast);
  });
});

describe("chooseRoute", () => {
  it("uses the tag's route, else the fallback, else nothing", () => {
    const table = { routes: { sheets: local }, fallback: cloud };
    expect(chooseRoute(table, "title of sheet A-101?")).toEqual({ tag: "sheets", target: local, source: "table" });
    expect(chooseRoute(table, "hi")).toEqual({ tag: "other", target: cloud, source: "fallback" });
    expect(chooseRoute({ routes: {} }, "hi")).toBeUndefined();
  });
});
