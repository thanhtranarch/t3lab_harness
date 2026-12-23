import type { CheckDef, ProviderAccount, Schedule } from "@t3lab/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { loadScheduleModel, saveScheduleModel } from "../core/chatPrefs";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { setLanguagePref } from "../i18n";
import { SchedulesView } from "./SchedulesView";
import { copyOf, draftOf, emptyDraft, inputOf, suggestedTitle } from "./schedulesModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const checks = [{ id: "sheets", name: "Sheet numbers" }] as CheckDef[];
const stored: Schedule = {
  id: "s1", projectId: "p1", title: "My nightly", enabled: true, when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
  target: { kind: "folder" }, checks: "all", limits: { maxTokens: 1000, maxMinutes: 5, maxQuestionsPerRun: 3 }, catchUp: "once",
} as Schedule;

function memory(broken = false) {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => { if (broken) throw new Error("blocked"); return data.get(k) ?? null; },
    setItem: (k: string, v: string) => { if (broken) throw new Error("blocked"); data.set(k, v); },
  });
}
afterEach(() => { vi.unstubAllGlobals(); void setLanguagePref("en", { remember: false }); });

describe("a schedule's title", () => {
  it("says what it checks and when, until the user types one", async () => {
    const d = emptyDraft();
    expect(suggestedTitle(d)).toBe("All checks, Revit: Daily at 02:00, Mon–Fri");
    expect(suggestedTitle({ ...d, checksMode: "some", checkIds: ["sheets"], targetKind: "folder", whenKind: "every" }, checks)).toContain("Sheet numbers, ");
    const r = inputOf(d, "p1");
    expect(r.ok && r.input.title).toBe(suggestedTitle(d));
    const typed = inputOf({ ...d, title: "Mine", titleAuto: false }, "p1");
    expect(typed.ok && typed.input.title).toBe("Mine");
    expect(inputOf({ ...d, titleAuto: false }, "p1")).toMatchObject({ ok: false, field: "title" });
    await setLanguagePref("vi", { remember: false });
    expect(suggestedTitle(d)).not.toContain("All checks");
  });
  it("stays as stored when editing", () => {
    const r = inputOf({ ...draftOf(stored), time: "05:00" }, "p1");
    expect(r.ok && r.input.title).toBe("My nightly");
  });
  it("is copied into a new schedule that is off", () => {
    const c = copyOf(stored);
    expect(c.id).toBeUndefined();
    expect(c).toMatchObject({ enabled: false, title: "My nightly (copy)", titleAuto: false });
    expect(copyOf({ ...stored, title: "x".repeat(200) }).title).toHaveLength(200);
  });
});

const accounts = [
  { id: "cloud", kind: "anthropic", label: "Key", where: "cloud" },
  { id: "local", kind: "ollama", label: "Ollama", where: "this-pc" },
] as unknown as ProviderAccount[];

async function mount(o: { localOnly?: boolean } = {}) {
  const call = vi.fn(async (method: string, params: { accountId?: string }) => {
    if (method === "schedules.list") return [stored];
    if (method === "policy.get") return null;
    if (method === "providers.list") return accounts;
    if (method === "provider.models") return [{ id: `model-of-${params.accountId}`, displayName: "M" }];
    if (method === "fallback.get") return { localOnly: o.localOnly ? ["p1"] : [] };
    if (method === "checks.get") return { checks };
    return [];
  });
  if (!vi.isMockFunction(globalThis.window?.addEventListener)) vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const core = { call, watchApprovals: async () => () => {}, onState: () => () => {} } as unknown as CoreClient;
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <CoreContext.Provider value={core}>
        <AppStateContext.Provider value={{ projectId: "p1", projects: [{ id: "p1", name: "P" }] } as unknown as AppState}><SchedulesView /></AppStateContext.Provider>
      </CoreContext.Provider>,
    );
  });
  const press = async (match: (p: Record<string, unknown>) => boolean) => act(async () => r.root.find((n) => typeof n.type === "string" && match(n.props)).props.onClick());
  return { r, call, press };
}
const selects = (r: ReactTestRenderer) => r.root.findAllByType("select").map((s) => s.props.value as string);
const newOne = (p: Record<string, unknown>) => p["aria-label"] === "New scheduled check" && p.className === "t3-icon-btn";
const agentSwitch = (p: Record<string, unknown>) => p["aria-label"] === "Agent step after the checks";

describe("the agent step", () => {
  it("starts off, then takes the account and model picked last", async () => {
    memory();
    saveScheduleModel({ accountId: "cloud", model: "model-of-cloud" });
    const { r, press } = await mount();
    await press(newOne);
    expect(r.root.find((n) => n.type === "button" && agentSwitch(n.props)).props["aria-checked"]).toBe(false);
    await press(agentSwitch);
    expect(selects(r)).toEqual(expect.arrayContaining(["cloud", "model-of-cloud"]));
  });
  it.each([
    ["a cloud model in a local-only project", { accountId: "cloud", model: "model-of-cloud" }, true],
    ["a model no longer listed", { accountId: "local", model: "gone" }, false],
    ["an account that is gone", { accountId: "old", model: "m" }, false],
  ])("does not preselect %s", async (_n, pick, localOnly) => {
    memory();
    saveScheduleModel(pick);
    const { r, press } = await mount({ localOnly });
    await press(newOne);
    await press(agentSwitch);
    expect(selects(r)).not.toContain(pick.accountId);
    expect(selects(r)).not.toContain(pick.model);
  });
  it("works without storage", async () => {
    memory(true);
    expect(() => saveScheduleModel({ accountId: "a", model: "m" })).not.toThrow();
    expect(loadScheduleModel()).toBeUndefined();
  });
});

describe("Duplicate", () => {
  it("opens a filled form and saves nothing", async () => {
    const { r, call, press } = await mount();
    await act(async () => r.root.findAllByType("button").find((b) => b.props.className === "item sched-item" && JSON.stringify(b.props["aria-current"]) === "false")!.props.onClick());
    await act(async () => r.root.findAllByType("button").find((b) => b.children.includes("Duplicate"))!.props.onClick());
    expect(r.root.findAllByType("input").some((i) => i.props.value === "My nightly (copy)")).toBe(true);
    expect(call.mock.calls.map((c) => c[0])).not.toContain("schedules.set");
    expect(call.mock.calls.map((c) => c[0])).not.toContain("schedules.runNow");
  });
});
