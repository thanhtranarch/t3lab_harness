import type { Clash, Project } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ClashesPanel } from "./ClashesPanel";
import { ExportButtons } from "./IssueExport";

const project: Project = { id: "p1", name: "Riverside", instructions: "", rootFolder: "/p", createdAt: "2026-12-01T00:00:00Z" };
const clash = (n: number): Clash => ({ id: `T/C${n}`, test: "T", name: `C${n}`, status: "new", a: { name: "Duct" }, b: { name: "Beam" } });
const noop = () => {};

(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame ??= (f: () => void) => setTimeout(f, 0);
(globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame ??= (n: number) => clearTimeout(n);

async function open(count: number) {
  const calls: [string, unknown][] = [];
  const set = { id: "cls_1", projectId: "p1", file: "r.xml", format: "navisworks-xml", importedAt: "2026-12-01T00:00:00Z", tests: [{ name: "T", count }], count, warnings: [] };
  const core = {
    call: async (m: string, p: unknown) => {
      calls.push([m, p]);
      if (m === "clash.sets") return [set];
      if (m === "clash.list") return { ...set, clashes: Array.from({ length: count }, (_, n) => clash(n + 1)) };
      if (m === "clash.makeIssues") return { created: [{ id: "iss_1" }, { id: "iss_2" }], skipped: 1 };
      return [];
    },
  } as unknown as CoreClient;
  const box = { indeterminate: false };
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <CoreContext.Provider value={core}>
        <ClashesPanel project={project} hasIfc={false} onShowInModel={noop} frame={(side, main) => <>{side}{main}</>} />
      </CoreContext.Provider>,
      { createNodeMock: (el) => ((el.props as { className?: string }).className === "clash-select-all" ? box : { dataset: {}, querySelectorAll: () => [], querySelector: () => null }) },
    );
  });
  const header = () => r.root.findByProps({ className: "clash-select-all" });
  const row = (n: number) => r.root.findByProps({ "aria-label": `Select C${n}` });
  const make = () => r.root.findAllByType("button").find((b) => [b.props.children].flat().includes("Make issues"))!;
  return { r, calls, box, header, row, make };
}

describe("Clashes: tick all shown, make issues, export them", () => {
  it("the header box ticks and clears all shown clashes and shows a dash for some", async () => {
    const s = await open(3);
    expect([s.header().props.checked, s.box.indeterminate]).toEqual([false, false]);
    await act(async () => s.row(2).props.onChange());
    expect([s.header().props.checked, s.box.indeterminate]).toEqual([false, true]);
    await act(async () => s.header().props.onChange());
    expect([s.header().props.checked, s.box.indeterminate]).toEqual([true, false]);
    expect([1, 2, 3].map((n) => s.row(n).props.checked)).toEqual([true, true, true]);
    await act(async () => s.header().props.onChange());
    expect([1, 2, 3].map((n) => s.row(n).props.checked)).toEqual([false, false, false]);
  });

  it("after Make issues, offers an export of just those issues", async () => {
    const s = await open(3);
    await act(async () => s.header().props.onChange());
    await act(async () => s.make().props.onClick());
    const rows = s.r.root.findAllByType(ExportButtons);
    expect(rows.map((x) => [x.props.label, x.props.source, x.props.projectId])).toEqual([
      ["Export project issues", { kind: "issues", id: "p1" }, "p1"],
      ["Export the 2 new issues", { kind: "issues-some", id: "p1", ids: ["iss_1", "iss_2"] }, undefined],
    ]);
  });

  it("over 2000 ticked: says so and makes nothing", async () => {
    const s = await open(2001);
    await act(async () => s.header().props.onChange());
    expect(s.make().props.disabled).toBe(true);
    expect(JSON.stringify(s.r.toJSON())).toContain("Make issues takes at most 2000 clashes at a time. 2001 are ticked");
    expect(s.calls.some(([m]) => m === "clash.makeIssues")).toBe(false);
  });
});
