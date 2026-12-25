import type { BatchRun, Project } from "@t3lab/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { BatchView } from "./BatchView";
import { seedOf, toRule, ruleDraft } from "./batchSeed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = { id: "p1", name: "Riverside", instructions: "", rootFolder: "D:\\Riverside", createdAt: "" } as Project;
const batch = {
  id: "b1", title: "Door comments", state: "done", proposedBy: "You", createdAt: "2026-12-01T00:00:00Z",
  folder: "D:\\Old", task: { kind: "check", checks: ["views", "levels"] }, options: { allowUpgrade: true, fileTimeoutSec: 120 },
  files: ["A", "B"].map((n) => ({ path: `D:\\Old\\${n}.rvt`, name: `${n}.rvt`, status: "done" })),
} as unknown as BatchRun;

async function mount() {
  const call = vi.fn(async (method: string, params: { folder?: string }) => {
    if (method === "batch.list") return [batch];
    if (method === "batch.scan") return { folder: params.folder, files: ["A", "C"].map((n) => ({ path: `D:\\Old\\${n}.rvt`, name: `${n}.rvt`, size: 1 })), windows: [{ id: "w", version: "2025" }] };
    return batch;
  });
  const core = { call, watchBatches: async () => () => {}, onState: () => () => {} } as unknown as CoreClient;
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <CoreContext.Provider value={core}>
        <AppStateContext.Provider value={{ project } as unknown as AppState}><BatchView /></AppStateContext.Provider>
      </CoreContext.Provider>,
    );
  });
  return { r, call };
}
const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
const button = (r: ReactTestRenderer, label: string) => r.root.findAll((n) => n.type === "button" && n.children.join("") === label)[0]!;

describe("Batch: Run again", () => {
  it("offers the project folder in a new form and does not scan by itself", async () => {
    const { r, call } = await mount();
    expect(r.root.findByProps({ "aria-label": "Folder" }).props.value).toBe("D:\\Riverside");
    expect(call.mock.calls.map((c) => c[0])).not.toContain("batch.scan");
  });

  it("fills the form, scans, leaves upgrading off, names missing files and starts only on Start", async () => {
    const { r, call } = await mount();
    await act(async () => r.root.findAll((n) => n.props.className === "item batch-item")[0]!.props.onClick());
    await act(async () => button(r, "Run again").props.onClick());
    expect(call.mock.calls.map((c) => c[0]).filter((m) => m !== "team.roles")).toEqual(["batch.list", "batch.scan"]);
    expect(text(r)).toContain("1 file of the earlier batch is not in this folder: B.rvt");
    expect(text(r)).toContain("The earlier batch upgraded files");
    const start = r.root.findAll((n) => n.type === "button" && n.props.className === "t3-btn t3-btn--primary")[0]!;
    await act(async () => start.props.onClick());
    expect(call.mock.calls.filter((c) => c[0] !== "team.roles").at(-1)).toEqual(["batch.start", { folder: "D:\\Old", files: ["D:\\Old\\A.rvt"], task: batch.task, options: { allowUpgrade: false, fileTimeoutSec: 120 }, session: "w" }]);
  });

  it("keeps a rule's value type and finds the folder of a batch that named files", () => {
    const rule = { kind: "setParameter", category: "Doors", parameter: "Mark", value: 5 } as const;
    expect(toRule(ruleDraft(rule))).toEqual(rule);
    expect(seedOf({ ...batch, folder: undefined } as unknown as BatchRun)).toEqual({ folder: "D:\\Old", recursive: false });
  });
});
