import { FEATURES, resolveFeature, type AssistantCard, type FeatureRow } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { chatTask, commandsFor, parseCommand } from "../core/composer";
import { hiddenSurfaces } from "../core/featureSurfaces";
import { longChatEvents } from "../core/longChat";
import { runStepBlocks } from "../core/steps";
import { foldEvents } from "../core/thread";
import { CoreContext } from "../core/useCore";
import { todayDemo } from "../demo/today";
import { setLanguagePref } from "../i18n";
import { AnswerMenu } from "./AnswerMenu";
import { ChatTaskChips, tasksOfChat, useProjectCards } from "./ChatTasks";
import { MessageList, type MessageListActions, type MessageListProps } from "./MessageList";
import { PermissionCard } from "./PermissionCard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => setLanguagePref("en", { remember: false }));

const noop = () => {};
const demo = todayDemo(new Date(2026, 11, 15, 10, 0, 0));
const link = (c: AssistantCard, conversationId: string, createdAt: string): AssistantCard => (c.kind === "task" ? { ...c, createdAt, links: { ...c.links, conversationId } } : c);
const tasks = demo.cards.filter((c) => c.kind === "task");

describe("chatTask (TK17)", () => {
  it("takes the first line that says something as the title and the rest as details", () => {
    expect(chatTask("## Findings:\n\n- **Re-route** the [duct](https://x.y) at `L12`\n- Then run the check\n```py\nprint(1)\n```\n| a | b |")).toEqual({ title: "Re-route the duct at L12", details: "Then run the check" });
    expect(chatTask("Here is what I found:")).toEqual({ title: "Here is what I found:" });
    expect(chatTask("```js\nx\n```\n---")).toBeUndefined();
  });

  it("cuts a long line at 80 characters and keeps all of it in the details", () => {
    const line = "Check the clear height of the corridor ceiling against the new structural beams on every level";
    const r = chatTask(line)!;
    expect(r.title).toHaveLength(80);
    expect(r.details).toBe(line);
    expect(chatTask("a ".repeat(2000))!.details!.length).toBeLessThanOrEqual(500);
  });

  it("reads a written date and a zone name; never a guess", () => {
    const zones = [{ id: "ta", name: "Tower A" }, { id: "ta-l12", name: "L12" }];
    expect(chatTask("Re-route the duct at L12 by 30/12/2026", zones)).toEqual({ title: "Re-route the duct at L12 by 30/12/2026", due: "2026-12-30", zone: "L12" });
    expect(chatTask("Check L120 by 2026-02-31, 1/2 inch, Friday", zones)).toEqual({ title: "Check L120 by 2026-02-31, 1/2 inch, Friday" });
    expect(chatTask("Fix L12", [...zones, { id: "tb-l12", name: "L12" }])!.zone).toBeUndefined();
  });
});

describe("/task and the switch", () => {
  const rows = (user: Record<string, boolean>): FeatureRow[] => FEATURES.map((f) => ({ id: f.id, ...resolveFeature(f.id, { policy: {}, user }) }));
  it("is offered while on and gone while off, also with the assistant off", () => {
    expect(parseCommand("/task Fix the riser")).toMatchObject({ command: { name: "task" }, arg: "Fix the riser" });
    for (const [user, there] of [[{}, true], [{ "assistant.chatTasks": false }, false], [{ assistant: false }, false]] as const) {
      expect(commandsFor(false, hiddenSurfaces(rows(user)).commands).some((c) => c.name === "task")).toBe(there);
    }
  });
});

describe("Make a task in the answer menu", () => {
  const thread = foldEvents(longChatEvents({ turns: 1 }));
  const makeTask = vi.fn();
  const actions = new Proxy({}, { get: (_t, k) => (k === "makeTask" ? makeTask : () => Promise.resolve()) }) as unknown as MessageListActions;
  const props = (over: Partial<MessageListProps>): MessageListProps => ({
    thread, current: "long", replay: null, hidden: false, projectId: "p1", project: undefined, toolRows: "all",
    cards: new Map(), runSteps: runStepBlocks(thread, "all"), wallOfRun: new Map(), runTokens: new Map(), leanRuns: new Set(), groundedRuns: new Set(), citeMaps: new Map(), noteAt: new Map(),
    fb: { notes: [], pending: [] } as unknown as MessageListProps["fb"], ending: new Set(), remembering: undefined, historyTarget: undefined, hasOlder: false, olderLoading: false, convTeam: undefined, judges: [],
    openArt: null, artInSlot: false, start: false, greeting: "greet.morning1" as MessageListProps["greeting"], scroller: { current: null }, historyMessage: { current: null }, actions, ...over,
  });
  const items = (over: Partial<MessageListProps>) => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => { r = TestRenderer.create(<MessageList {...props(over)} />); });
    const out = r.root.findAllByType(AnswerMenu).flatMap((m) => (m.props as Parameters<typeof AnswerMenu>[0]).items).filter((i) => i.key === "task");
    act(() => r.unmount());
    return out;
  };

  it("is on answers only while the switch is on, and hands over the answer's text", () => {
    expect(items({})).toEqual([]);
    const on = items({ canMakeTask: true });
    const answers = thread.messages.filter((m) => m.role === "assistant" && m.text.trim() && !m.id.startsWith("call:"));
    expect(on.length).toBeGreaterThan(0);
    expect(on.length).toBeLessThanOrEqual(answers.length);
    expect(on[0]!.label).toBe("Make a task");
    on.at(-1)!.act();
    expect(answers.map((m) => m.text)).toContain(makeTask.mock.calls[0]![0]);
  });
});

describe("the approval card", () => {
  const html = (args: unknown) => renderToStaticMarkup(<PermissionCard tool={{ server: "tasks", name: "add", args, risk: "write", alwaysAsk: true }} onDecide={noop} />).replace(/<[^>]+>/g, "");
  it("shows the title, the due date and the zone, and offers nothing to remember", async () => {
    expect(html({ title: "Fix the riser", due: "2026-12-30", zone: "L12" })).toContain("Fix the riser. Due: 2026-12-30. Zone: L12.");
    expect(html({ title: "Fix the riser" })).toContain("Fix the riser. Due: none. Zone: automatic.");
    expect(html({ title: "Fix the riser" })).not.toContain("Always allow");
    await setLanguagePref("vi", { remember: false });
    expect(html({ title: "Fix the riser", due: "2026-12-30" })).toContain("Hạn: 2026-12-30. Khu vực: tự động.");
  });
});

describe("the chips of a chat's tasks", () => {
  it("lists this chat's tasks, newest first, and opens the card", () => {
    const cards = demo.cards.map((c) => (c.id === tasks[0]!.id ? link(c, "c1", "2026-12-14T01:00:00.000Z") : c.id === tasks[1]!.id ? link(c, "c1", "2026-12-15T01:00:00.000Z") : c.id === tasks[2]!.id ? link(c, "c2", "2026-12-15T01:00:00.000Z") : c));
    const mine = tasksOfChat(cards, "c1");
    expect(mine.map((c) => c.id)).toEqual([tasks[1]!.id, tasks[0]!.id]);
    expect(tasksOfChat(cards, undefined)).toEqual([]);
    const open = vi.fn();
    let r!: TestRenderer.ReactTestRenderer;
    act(() => { r = TestRenderer.create(<ChatTaskChips tasks={mine} onOpen={open} />); });
    act(() => r.root.findAllByType("button")[0]!.props.onClick());
    expect(open).toHaveBeenCalledWith(tasks[1]!.id);
    expect(renderToStaticMarkup(<ChatTaskChips tasks={[]} onOpen={open} />)).toBe("");
    expect(renderToStaticMarkup(<ChatTaskChips tasks={[...mine, ...mine, mine[0]!]} onOpen={open} />)).toContain("+2");
  });

  it("reads the cards only while on, and again when the project's cards change", async () => {
    let push!: (c: { projectId: string | null }) => void;
    const call = vi.fn(async () => ({ cards: demo.cards, unsorted: 0 }));
    const client = { call, onAssistant: (cb: typeof push) => ((push = cb), noop) } as unknown as CoreClient;
    let seen = 0;
    const Probe = ({ on }: { on: boolean }) => ((seen = useProjectCards(on, "p1").cards.length), null);
    const tree = (on: boolean) => <CoreContext.Provider value={client}><Probe on={on} /></CoreContext.Provider>;
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => { r = TestRenderer.create(tree(false)); });
    expect(call).not.toHaveBeenCalled();
    await act(async () => r.update(tree(true)));
    expect(seen).toBe(demo.cards.length);
    await act(async () => push({ projectId: "p2" }));
    expect(call).toHaveBeenCalledTimes(1);
    await act(async () => push({ projectId: "p1" }));
    expect(call).toHaveBeenCalledTimes(2);
    await act(async () => r.update(tree(false)));
    expect(seen).toBe(0);
    act(() => r.unmount());
  });
});
