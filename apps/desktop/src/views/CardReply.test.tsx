/** BA48: Draft reply, Make issue and Make task on a card. */
import type { AssistantTaskCard, AssistantUpdateCard } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { setLanguagePref } from "../i18n";
import { asksReply, CardReply } from "./CardReply";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const line = (kind: "question" | "decision" | "request", time: string, source = "outlook") => ({ signalId: `s_${time}`, source, kind, time, text: "Can we lower the duct?", author: "Minh" });
const base = { projectId: "p1", title: "Duct", summary: [], resources: [], signalIds: ["s"], createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z" };
const task = (patch: Partial<AssistantTaskCard> = {}): AssistantTaskCard => ({ ...base, id: "c1", kind: "task", state: "proposed", timeline: [line("question", "2026-12-14T03:00:00Z")], steps: [], links: {}, history: [], ...patch });
const update: AssistantUpdateCard = { ...base, id: "u1", kind: "update", read: false, timeline: [line("decision", "2026-12-14T03:00:00Z")] };

const show = async (card: AssistantTaskCard | AssistantUpdateCard, on = true, disable: string[] = []) => {
  const call = vi.fn(async (method: string) => (method === "projectFile.get" ? { file: { features: { disable } } } : method === "features.get" ? { features: [{ id: "assistant.replyDraft", on }] } : method === "assistant.replyDraft" ? { sentences: [], text: "Hi Minh." } : method === "assistant.makeIssue" || method === "assistant.makeTask" ? card : undefined));
  const core = { call, onFeatures: () => () => {}, onProjectFile: () => () => {} } as unknown as CoreClient;
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={core}><CardReply card={card} /></CoreContext.Provider>); });
  const names = () => r.root.findAllByType("button").map((b) => b.children.join(""));
  const click = (name: string) => act(async () => { r.root.findAllByType("button").find((b) => b.children.join("") === name)!.props.onClick(); });
  return { r, call, names, click };
};

afterEach(async () => { vi.unstubAllGlobals(); await setLanguagePref("en", { remember: false }); });

describe("CardReply (BA48)", () => {
  it("shows the draft in a box with Copy, and only the clipboard gets it", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { r, call, names, click } = await show(task());
    expect(names()).toEqual(["Draft reply", "Make issue"]);
    await click("Draft reply");
    expect(call).toHaveBeenCalledWith("assistant.replyDraft", { id: "c1", lang: "en" });
    expect(r.root.findByType("textarea").props.value).toBe("Hi Minh.");
    await click("Copy");
    expect(writeText).toHaveBeenCalledWith("Hi Minh.");
    expect(names()).toContain("Copied");
    expect(names().some((n) => /send/i.test(n))).toBe(false);
  });

  it("makes an issue from a task without one, and a task from an update", async () => {
    const a = await show(task());
    await a.click("Make issue");
    expect(a.call).toHaveBeenCalledWith("assistant.makeIssue", { id: "c1" });
    expect((await show(task({ links: { issueId: "iss_1" } }))).names()).toEqual(["Draft reply"]);
    const u = await show(update);
    expect(u.names()).toEqual(["Make task"]);
    await u.click("Make task");
    expect(u.call).toHaveBeenCalledWith("assistant.makeTask", { id: "u1" });
  });

  it("is hidden while the switch is off, and on a closed task", async () => {
    expect((await show(task(), false)).names()).toEqual([]);
    expect((await show(task(), true, ["assistant.replyDraft"])).names()).toEqual([]);
    expect((await show(task({ state: "done" }))).names()).toEqual([]);
  });

  it("offers a reply only when the newest line asks", () => {
    expect(asksReply(task({ timeline: [line("question", "2026-12-14T03:00:00Z"), line("decision", "2026-12-15T03:00:00Z")] }))).toBe(false);
    expect(asksReply(task({ timeline: [line("question", "2026-12-14T03:00:00Z"), line("request", "2026-12-15T03:00:00Z", "issue")] }))).toBe(true);
    expect(asksReply(task({ timeline: [line("request", "2026-12-15T03:00:00Z", "issue")] }))).toBe(false);
  });

  it("speaks Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    expect((await show(task())).names()).toEqual(["Soạn trả lời", "Tạo issue"]);
  });
});
