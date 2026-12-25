/** TK16 (Done with "Also resolve the issue") and TK18 (Today with no project). */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import type { SignalDraft } from "../src/assistant/localSources.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = <T = AssistantTaskCard>(service: ReturnType<typeof setup>["service"], method: string, params: Record<string, unknown>) => assistantRpc({ assistant: service }, method, params) as Promise<T>;

const mail = (projectId: string, id: string, title: string, due?: string, issueId?: string): SignalDraft => ({
  input: { projectId, source: issueId ? "issue" : "outlook", externalId: id, time: "2026-12-11T02:00:00.000Z", title, excerpt: "", kind: "request", ...(issueId ? { refs: { issueId } } : {}) },
  hints: { event: "new", ...(due ? { due: { date: due, from: "mail" } } : {}) },
});

describe("Done with the issue (TK16)", () => {
  const made = (s: ReturnType<typeof setup>) => {
    const [issue] = s.issues.add(s.project.id, [{ title: "Sprinkler vs beam", description: "", status: "open", priority: "high", elements: [], labels: [], source: { kind: "manual" }, createdBy: "test" }]);
    const id = s.service.ingest([mail(s.project.id, issue!.id, "Please fix the sprinkler clash at L12", undefined, issue!.id)]).cardIds[0]!;
    s.service.setState(id, { action: "accept" });
    return { id, issueId: issue!.id };
  };
  const audit = (s: ReturnType<typeof setup>) => s.store.auditBetween("2000-01-01", "2100-01-01").filter((r) => JSON.stringify(r).includes("to done"));

  it("sets the issue to resolved and writes one audit row", async () => {
    const s = setup({ start: "2026-12-14T09:00:00.000Z" });
    const { id, issueId } = made(s);
    const done = await rpc(s.service, "assistant.setState", { id, action: "done", resolveIssue: true });
    expect(done.state).toBe("done");
    expect(s.issues.list(s.project.id).find((i) => i.id === issueId)!.status).toBe("resolved");
    expect(audit(s)).toHaveLength(1);
    expect(JSON.stringify(audit(s)[0])).toContain("resolved");
  });

  it("leaves the issue as it is without the option", async () => {
    const s = setup({ start: "2026-12-14T09:00:00.000Z" });
    const { id, issueId } = made(s);
    await rpc(s.service, "assistant.setState", { id, action: "done" });
    expect(s.issues.list(s.project.id).find((i) => i.id === issueId)!.status).toBe("open");
  });
});

describe("tasks of every project (TK18)", () => {
  it("returns the open tasks of two projects in rank order, without the closed ones", async () => {
    const s = setup({ start: "2026-12-14T09:00:00.000Z" });
    const other = s.chats.createProject("Other", "", null);
    const later = s.service.ingest([mail(s.project.id, "a", "Please check the door schedule", "2026-12-28")]).cardIds[0]!;
    const soon = s.service.ingest([mail(other.id, "b", "Please send the facade drawings", "2026-12-15")]).cardIds[0]!;
    const closed = s.service.ingest([mail(other.id, "c", "Please order the fire dampers", "2026-12-14")]).cardIds[0]!;
    s.service.setState(closed, { action: "dismiss", reason: "duplicate" });
    const all = await rpc<{ cards: AssistantTaskCard[] }>(s.service, "assistant.cards", { projectId: null, closed: true });
    expect(all.cards.map((c) => [c.id, c.projectId])).toEqual([[soon, other.id], [later, s.project.id]]);
  });
});
