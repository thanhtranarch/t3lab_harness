import type { Conversation, Project } from "@t3lab/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appShortcut } from "../core/appShortcuts";
import { CoreContext } from "../core/useCore";
import { QuickSwitch, quickGroups, type QuickItem, type QuickTarget } from "./QuickSwitch";

const chat = (id: string, label: string): QuickItem => ({ kind: "chat", id, label });
const project = (id: string, label: string): QuickItem => ({ kind: "project", id, label });
const view: QuickItem = { kind: "view", id: "settings", label: "Settings" };
const none = { chat: [], project: [], view: [] };

describe("the keys that work in every view", () => {
  const win = { mac: false, shell: true };
  it("Ctrl+K opens Go to; on a Mac only Cmd+K, so Ctrl+K still edits the text", () => {
    expect(appShortcut({ key: "k", ctrlKey: true }, win)).toEqual({ kind: "quick" });
    expect(appShortcut({ key: "k", metaKey: true }, { mac: true, shell: true })).toEqual({ kind: "quick" });
    expect(appShortcut({ key: "k", ctrlKey: true }, { mac: true, shell: true })).toBeUndefined();
    expect(appShortcut({ key: "k", ctrlKey: true, altKey: true }, win)).toBeUndefined();
    expect(appShortcut({ key: "k" }, win)).toBeUndefined();
  });
  it("Ctrl+1 to Ctrl+9 pick a view by the key's place, in the desktop app only", () => {
    // A Vietnamese layout writes a letter on the digit row.
    expect(appShortcut({ key: "ă", code: "Digit1", ctrlKey: true }, win)).toEqual({ kind: "view", index: 0 });
    expect(appShortcut({ key: "9", code: "Digit9", ctrlKey: true }, win)).toEqual({ kind: "view", index: 8 });
    expect(appShortcut({ key: "0", code: "Digit0", ctrlKey: true }, win)).toBeUndefined();
    expect(appShortcut({ key: "1", code: "Digit1", ctrlKey: true }, { mac: false, shell: false })).toBeUndefined();
  });
});

describe("Go to: what a query finds", () => {
  it("finds Vietnamese names with or without accents, the best match first", () => {
    const lists = { ...none, chat: [chat("a", "Bản đồ kiểm tra"), chat("b", "Kiểm tra cửa đi")], project: [project("p", "Đồng Khởi")] };
    expect(quickGroups("kiem tra", lists)[0]!.items.map((i) => i.id)).toEqual(["b", "a"]);
    expect(quickGroups("Kiểm", lists)[0]!.items).toHaveLength(2);
    expect(quickGroups("dong khoi", lists)).toEqual([{ id: "project", items: [lists.project[0]] }]);
    expect(quickGroups("zz", lists)).toEqual([]);
  });
  it("puts the group with the best match first, so Enter takes it", () => {
    const groups = quickGroups("set", { chat: [chat("a", "Sunset study")], project: [], view: [view] });
    expect(groups.map((g) => g.id)).toEqual(["view", "chat"]);
  });
  it("shows a few chats and every view before anything is typed", () => {
    const groups = quickGroups("", { ...none, chat: Array.from({ length: 9 }, (_, i) => chat(`${i}`, `c${i}`)), view: [view] });
    expect(groups.map((g) => g.items.length)).toEqual([5, 1]);
  });
});

describe("Go to: the keyboard", () => {
  let tree: ReactTestRenderer | undefined;
  afterEach(() => act(() => tree?.unmount()));

  async function open() {
    const picked: QuickTarget[] = [];
    const onClose = vi.fn();
    const call = vi.fn(async () => [{ id: "c1", title: "Clash report", projectId: "p1" }] as unknown as Conversation[]);
    await act(async () => {
      tree = create(
        <CoreContext.Provider value={{ call } as never}>
          <QuickSwitch projects={[{ id: "p1", name: "Tower" } as Project]} projectId="p1" views={[{ id: "inbox", label: "Inbox" }]} onPick={(t) => picked.push(t)} onClose={onClose} />
        </CoreContext.Provider>,
      );
    });
    const input = () => tree!.root.findByProps({ role: "combobox" });
    const key = async (k: string) => {
      await act(async () => tree!.root.findByType("dialog").props.onKeyDown({ key: k, nativeEvent: {}, preventDefault() {}, stopPropagation() {} }));
    };
    return { picked, onClose, call, input, key };
  }

  it("reads the open project's chats, moves with the arrows and goes with Enter", async () => {
    const q = await open();
    expect(q.call.mock.calls).toEqual([["conversation.list", { projectId: "p1" }]]);
    expect(q.input().props["aria-activedescendant"]).toBe("quick-0");
    await q.key("ArrowUp");
    expect(q.input().props["aria-activedescendant"]).toBe("quick-2");
    await q.key("ArrowDown");
    await q.key("Enter");
    expect(q.picked).toEqual([{ kind: "chat", id: "c1", label: "Clash report" }]);
    await act(async () => q.input().props.onChange({ target: { value: "inb" } }));
    await q.key("Enter");
    expect(q.picked[1]).toMatchObject({ kind: "view", id: "inbox" });
  });

  it("closes on Escape and only reads", async () => {
    const q = await open();
    await q.key("Escape");
    expect(q.onClose).toHaveBeenCalledTimes(1);
    expect(q.picked).toEqual([]);
    expect(q.call).toHaveBeenCalledTimes(1);
  });
});
