import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_QUEUE, QUEUE_CAP, afterRun, editItem, enqueue, loadQueue, moveItem, moveTo, removeItem, resume, saveQueue, takeNext, type ChatQueue, type QueuedPicks } from "./chatQueue";
import { QueueStack, pickTag } from "../views/QueueStack";

const native: QueuedPicks = { agentId: "native", accountId: "mock", model: "mock-echo" };
const draft = (text: string) => ({ text, images: [], attachments: [] });
const texts = (q: ChatQueue) => q.items.map((i) => i.draft.text);
const fill = (...xs: string[]) => xs.reduce<ChatQueue>((q, x) => enqueue(q, draft(x), native)!, EMPTY_QUEUE);

beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(), key: () => null, length: 0,
  } as Storage;
});

describe("Messages waiting for the answer", () => {
  it("keep the order they were written in, up to the cap", () => {
    const q = fill("Check the stair widths", "Then export the sheets", "Then send the report");
    expect(texts(q)).toEqual(["Check the stair widths", "Then export the sheets", "Then send the report"]);
    let full = EMPTY_QUEUE;
    for (let i = 0; i < QUEUE_CAP; i++) full = enqueue(full, draft(`m${i}`), native)!;
    expect(enqueue(full, draft("one too many"), native)).toBeUndefined();
  });

  it("can be reordered (drag, Alt+Up/Down), edited and removed", () => {
    const q = fill("a", "b", "c");
    const [a, b, c] = q.items;
    expect(texts(moveItem(q, c!.id, -1))).toEqual(["a", "c", "b"]);
    expect(texts(moveItem(q, a!.id, -1))).toEqual(["a", "b", "c"]);
    expect(texts(moveTo(q, a!.id, 2))).toEqual(["b", "c", "a"]);
    expect(texts(editItem(q, b!.id, "B!"))).toEqual(["a", "B!", "c"]);
    expect(texts(removeItem(q, b!.id))).toEqual(["a", "c"]);
  });

  it("go out one by one as each run ends, each with its own agent and model", () => {
    let q = enqueue(fill("first"), draft("second"), { agentId: "codex" })!;
    const sent: string[] = [];
    for (let run = 0; run < 3; run++) {
      q = afterRun(q, "finished");
      const next = takeNext(q);
      if (!next) break;
      sent.push(`${next.item.draft.text}@${next.item.picks.agentId}`);
      q = next.rest;
    }
    expect(sent).toEqual(["first@native", "second@codex"]);
  });

  it("pause when a run fails or the user stops it, until Resume", () => {
    let q = afterRun(fill("a", "b"), "failed");
    expect(q.paused).toBe("failed");
    expect(takeNext(q)).toBeUndefined();
    q = resume(q);
    expect(takeNext(q)?.item.draft.text).toBe("a");
    expect(afterRun(fill("a"), "stopped").paused).toBe("stopped");
    expect(afterRun(EMPTY_QUEUE, "failed").paused).toBeUndefined();
  });

  it("are kept per chat on this PC and come back paused after a restart", () => {
    saveQueue("conv_1", fill("a", "b"));
    saveQueue("conv_2", fill("x"));
    expect(texts(loadQueue("conv_1"))).toEqual(["a", "b"]);
    expect(loadQueue("conv_1").paused).toBe("restored");
    expect(texts(loadQueue("conv_2"))).toEqual(["x"]);
    saveQueue("conv_2", EMPTY_QUEUE);
    expect(loadQueue("conv_2")).toEqual(EMPTY_QUEUE);
  });

  it("show as a numbered stack, the first marked Next, the rest folded", () => {
    const q = enqueue(fill("Check the stair widths", "Then export the sheets", "c", "d"), draft("e"), { agentId: "codex" })!;
    const html = renderToStaticMarkup(<QueueStack queue={q} running agents={[{ id: "codex", name: "Your Codex" }]} current={native}
      onEdit={() => {}} onRemove={() => {}} onMove={() => {}} onMoveTo={() => {}} onSendNow={() => {}} onResume={() => {}} />);
    expect(html).toMatch(/>1<\/span><span class="t3-tag queue-next">Next<\/span><span class="queue-text"[^>]*>Check the stair widths/);
    expect(html).toContain(">2</span>");
    expect(html).toContain("2 more waiting");
    expect(html).toContain("Stop and send now");
    expect(pickTag({ agentId: "codex" }, native, [{ id: "codex", name: "Your Codex" }])).toBe("Your Codex");
    expect(pickTag(native, native, [])).toBeUndefined();
    const paused = renderToStaticMarkup(<QueueStack queue={{ ...q, paused: "failed" }} running={false} agents={[]} current={native}
      onEdit={() => {}} onRemove={() => {}} onMove={() => {}} onMoveTo={() => {}} onSendNow={() => {}} onResume={() => {}} />);
    expect(paused).toContain("Queue paused");
    expect(paused).toContain("Resume");
  });
});
