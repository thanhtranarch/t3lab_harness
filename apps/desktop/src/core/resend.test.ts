import type { BusEvent, MessageAttachment, Skill } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { emptyThread, reduceThread, resendDraft, retryRequest, type ThreadMessage, type ThreadState } from "./thread";

let seq = 0;
const ev = (type: BusEvent["type"], payload: unknown, runId = "r1"): BusEvent => ({
  id: `e${++seq}`, seq, ts: "", conversationId: "c", type, payload, runId, from: { kind: "user", id: "u" },
}) as BusEvent;
const fold = (...events: BusEvent[]) => events.reduce(reduceThread, emptyThread);

const said = (runId = "r1", extra: object = {}) => ev("message.created", { messageId: `m-${runId}`, role: "user", text: "Check the doors", ...extra }, runId);
const started = (extra: object = {}, runId = "r1") => ev("run.started", { accountId: "a", model: "m", ...extra }, runId);
const failed = (code = "auth", runId = "r1") => ev("run.failed", { code, message: "Bad key", retryable: false }, runId);
const call = (risk: string, callId = "c1") => ev("tool.call", { callId, toolId: "x__y", server: "x", name: "y", args: {}, risk });
const run = (...between: BusEvent[]): ThreadState => fold(said(), started(), ...between, failed());

describe("retryRequest", () => {
  it("is the last user message with its images, and no model of the failed run", () => {
    const image = { mediaType: "image/png", data: "AAAA" };
    const r = retryRequest(fold(said("r1", { images: [image] }), started(), failed()));
    expect(r).toEqual({ draft: { text: "Check the doors", images: [image], attachments: [] }, missing: [] });
  });

  it("is not offered while a run is active, after a guard stop, or for several agents or a plan", () => {
    expect(retryRequest(fold(said(), started()))).toBeUndefined();
    expect(retryRequest(fold(said(), started(), failed("repeat_output")))).toBeUndefined();
    for (const extra of [{ coordinator: "multi" }, { coordinator: "group" }, { team: { id: "t" } }, { planner: { sessionId: "p" } }]) {
      expect(retryRequest(fold(said(), started(extra), failed()))).toBeUndefined();
    }
  });

  it("is not offered when the failed run is not the one the message started", () => {
    expect(retryRequest(fold(said(), started(), failed(), started({}, "r2"), failed("auth", "r2")))).toBeUndefined();
  });

  it("says when the run used tools that may have changed something", () => {
    expect(retryRequest(run(call("read")))?.caution).toBeUndefined();
    for (const risk of ["write", "destructive", "execute", "network"]) expect(retryRequest(run(call(risk)))?.caution).toBe("changes");
    // A call the user refused never ran.
    const denied = run(call("write"), ev("permission.requested", { requestId: "p", callId: "c1", toolId: "x__y", server: "x", name: "y", args: {}, risk: "write" }), ev("permission.resolved", { requestId: "p", callId: "c1", decision: "deny" }));
    expect(retryRequest(denied)?.caution).toBeUndefined();
    expect(retryRequest(fold(said(), started({ agentId: "codex" }), failed()))?.caution).toBe("external");
  });
});

describe("resendDraft", () => {
  const att = (a: Partial<MessageAttachment>): MessageAttachment => ({ kind: "text", format: "text", name: "n", text: "body", chars: 4, truncated: false, tokens: 1, ...a });
  const msg = (attachments: MessageAttachment[], text = "North wing"): ThreadMessage => ({ id: "m", role: "user", text, reasoning: "", streaming: false, attachments });

  it("attaches files, documents and whole texts again, and names what it cannot", () => {
    const r = resendDraft(msg([
      att({ kind: "file", name: "a.txt", path: "a.txt" }),
      att({ kind: "knowledge", format: "reference", name: "spec.pdf", documentId: "d1" }),
      att({ name: "notes.txt", origin: "upload", size: 4 }),
      att({ name: "big.txt", origin: "upload", truncated: true }),
      att({ name: "scan.pdf", format: "pdf", origin: "pdf", pages: 2, scannedPages: 2 }),
    ]));
    expect(r.draft.attachments.map((a) => a.ref)).toEqual([
      { kind: "file", path: "a.txt" },
      { kind: "knowledge", documentId: "d1" },
      { kind: "text", name: "notes.txt", origin: "upload", text: "body", size: 4 },
    ]);
    expect(r.draft.attachments.every((a) => a.resolved)).toBe(true);
    expect(r.missing).toEqual(["big.txt", "scan.pdf"]);
  });

  it("gives a /command skill the text it was run with, and drops a skill that is gone", () => {
    const skill = { id: "user:review", name: "review", slug: "review", arguments: [], body: "Review $ARGUMENTS", command: true } as unknown as Skill;
    const m = msg([att({ name: "review", origin: "skill", skill: { id: "user:review", source: "user", args: {} }, text: "Review North wing" })]);
    expect(resendDraft(m, [skill]).draft.attachments[0]!.ref).toEqual({ kind: "skill", id: "user:review", args: { ARGUMENTS: "North wing" } });
    expect(resendDraft(m, []).missing).toEqual(["review"]);
  });
});
