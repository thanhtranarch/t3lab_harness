// The website embeds the actual phone and desktop apps. The two sample clients
// share an in-memory event stream over a per-preview, same-origin browser channel.
import type { Actor, BusEvent, Conversation } from "@t3lab/protocol";
import { App } from "../App";
import { setDemoFiles, setDemoSocket } from "../core/client";
import { setLanguagePref } from "../i18n";
import { RemoteApp } from "../remote/RemoteApp";
import { demoSocket, type DemoFixture } from "./socket";
import fixture from "./fixture.json";

const query = new URLSearchParams(location.search);
const phone = query.get("walkthrough") === "phone";
const vi = query.get("lang") === "vi";
const language = vi ? "vi" : "en";
const room = query.get("room") ?? crypto.randomUUID();
const channel = new BroadcastChannel(`harness-walkthrough-${room}`);
void setLanguagePref(language, { remember: false });
const draft = vi
  ? "Kiểm tra Fire Rating của cửa D-104 trong Revit, CAD và bảng PDF."
  : "Check the fire rating of door D-104 in Revit, CAD, and the PDF schedule.";
const date = new Date().toISOString();
const conversation: Conversation = {
  id: "conv-walkthrough",
  projectId: "proj_01M8RADA5TGCGKY818S7RFXRAC",
  title: "D-104 · Fire Rating",
  createdAt: date,
  updatedAt: date,
};
const initialChat = { conversationId: conversation.id, projectId: conversation.projectId! };
const sample = { conversationId: conversation.id, draft, device: { id: "walkthrough", name: "Phone", token: "t3d_walkthrough" } };
const events: BusEvent[] = [];
const stored = fixture as unknown as DemoFixture;
const fx: DemoFixture = { calls: stored.calls, events: { [conversation.id]: events } };
const watchers = new Set<(event: BusEvent) => void>();
const pending = new Map<number, BusEvent>();
const user: Actor = { kind: "user", id: "user", label: "You" };
const assistant: Actor = { kind: "model", id: "assistant", label: vi ? "Trợ lý" : "Assistant" };
const tools = [
  { stage: "revit", name: "element.parameters", file: "Riverside.rvt", result: "D-104 · Fire Rating: EI30" },
  { stage: "cad", name: "drawing.find_tag", file: "A-105.dwg", result: "D-104 · Fire Rating: EI60" },
  { stage: "pdf", name: "schedule.find", file: "Door schedule.pdf", result: "D-104 · Required Fire Rating: EI60" },
];

function receive(event: BusEvent) {
  if (event.seq <= events.length) return;
  pending.set(event.seq, event);
  let next = pending.get(events.length + 1);
  while (next) {
    pending.delete(next.seq);
    events.push(next);
    for (const watch of watchers) watch(next);
    next = pending.get(events.length + 1);
  }
}
channel.addEventListener("message", ({ data }) => {
  if (data?.event?.conversationId === conversation.id) receive(data.event);
  if (data?.requestHistory) channel.postMessage({ history: events });
  if (Array.isArray(data?.history)) data.history.forEach((event: BusEvent) => {
    if (event.conversationId === conversation.id) receive(event);
  });
});
channel.postMessage({ requestHistory: true });

let running = false;
function runSample(text: string) {
  const runId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  running = true;
  function emit(type: BusEvent["type"], payload: unknown, from = assistant) {
    const event: BusEvent = {
      id: crypto.randomUUID(), seq: (events.at(-1)?.seq ?? 0) + 1, ts: new Date().toISOString(),
      conversationId: conversation.id, runId, type, from, payload,
    };
    receive(event);
    channel.postMessage({ event });
  }
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  void (async () => {
    emit("message.created", { messageId, role: "user", text }, user);
    emit("run.started", { accountId: "mock", model: "mock-echo" }, user);
    emit("message.created", { messageId: crypto.randomUUID(), role: "assistant", text: vi
      ? "Mình sẽ đối chiếu cửa D-104 trong ba tệp."
      : "I’ll compare door D-104 across the three files." });
    for (const tool of tools) {
      const callId = crypto.randomUUID();
      const toolId = `${tool.stage}__${tool.name}`;
      emit("tool.call", { callId, toolId, server: tool.stage, name: tool.name, args: { file: tool.file, door: "D-104" }, risk: "read", permission: { decision: "allow" } });
      channel.postMessage({ stage: tool.stage });
      await delay(matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1150);
      emit("tool.result", { callId, toolId, text: tool.result, isError: false, durationMs: 1150 });
    }
    const summary = vi
      ? "D-104 không khớp Fire Rating. Revit ghi EI30. Bản vẽ CAD A-105 và bảng thống kê PDF ghi EI60. Đề xuất kiểm tra và duyệt thay đổi Fire Rating trong Revit."
      : "D-104 has a fire-rating mismatch. Revit reports EI30. CAD sheet A-105 and the PDF schedule specify EI60. Review the proposed rating before changing the Revit model.";
    emit("message.created", { messageId: crypto.randomUUID(), role: "assistant", text: summary });
    emit("run.finished", { finishReason: "stop", inputTokens: 0, outputTokens: 0 });
    channel.postMessage({ stage: "done" });
    running = false;
  })();
  return { result: { runId, messageId } };
}

setDemoSocket(demoSocket(fx, {
  watch: (watch) => {
    watchers.add(watch);
    return () => watchers.delete(watch);
  },
  answer(method, params) {
    switch (method) {
      case "ui.settings": return { result: { ...stored.calls["ui.settings"]?.[0]?.result as object, language, welcomeDone: true } };
      case "conversation.list": return { result: [conversation] };
      case "conversation.events": return { result: events };
      case "teamChat.status": return { result: null };
      case "events.subscribe": return { result: { ok: true, replayed: events.length } };
      case "events.unsubscribe": return { result: { ok: true } };
      case "device.self": return { result: { ...sample.device, scopes: ["read", "send", "approve"] } };
      case "chat.send": {
        const args = params as { conversationId?: string; text?: string };
        if (phone && !running && args.conversationId === conversation.id && args.text) return runSample(args.text);
        return undefined;
      }
    }
    return undefined;
  },
}));
setDemoFiles("/demo-files/");

export function Walkthrough() {
  return phone ? <RemoteApp sample={sample} /> : <App initialChat={initialChat} initialTheme="dark" />;
}
