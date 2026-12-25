/** TK12 and TK14: a person's edit of a card and their note are kept by later scans. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import type { SignalDraft } from "../src/assistant/localSources.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = (service: ReturnType<typeof setup>["service"], method: string, params: Record<string, unknown>) => assistantRpc({ assistant: service }, method, params) as Promise<AssistantTaskCard>;

const mail = (projectId: string, n: number, due: string): SignalDraft => ({
  input: { projectId, source: "outlook", externalId: `m${n}`, threadId: "t1", time: `2026-12-1${n}T02:00:00.000Z`, title: `Please re-route the sprinkler main at L12 (${n})`, excerpt: "", kind: "request" },
  hints: { event: "new", due: { date: due, from: "mail from PM" } },
});

function card() {
  const s = setup({ start: "2026-12-14T09:00:00.000Z" });
  const { cardIds } = s.service.ingest([mail(s.project.id, 1, "2026-12-18")]);
  return { ...s, id: cardIds[0]! };
}
const get = (service: ReturnType<typeof setup>["service"], id: string) => service.card(id)!.card as AssistantTaskCard;

describe("edit a card (TK12)", () => {
  it("keeps an edited title, date and ticked step after a later signal of the same card", async () => {
    const { service, project, id } = card();
    const step = get(service, id).steps[0]!.id;
    await rpc(service, "assistant.edit", { id, title: "Move the sprinkler main" });
    await rpc(service, "assistant.edit", { id, due: "2026-12-30" });
    await rpc(service, "assistant.edit", { id, step: { id: step, done: true } });
    expect(service.ingest([mail(project.id, 2, "2026-12-19")]).cardIds).toEqual([id]);
    const after = get(service, id);
    expect(after).toMatchObject({ title: "Move the sprinkler main", titleBy: "user", due: { date: "2026-12-30", from: "set by you" }, dueBy: "user" });
    expect(after.steps[0]!.done).toBe(true);
    expect(after.timeline).toHaveLength(2);
  });

  it("a removed date stays removed, a step can be unticked, and an unknown step or a bad date is refused", async () => {
    const { service, project, id } = card();
    const step = get(service, id).steps[0]!.id;
    await rpc(service, "assistant.edit", { id, due: null });
    service.ingest([mail(project.id, 2, "2026-12-19")]);
    expect(get(service, id).due).toBeUndefined();
    await rpc(service, "assistant.edit", { id, step: { id: step, done: true } });
    expect((await rpc(service, "assistant.edit", { id, step: { id: step, done: false } })).steps[0]!.done).toBeUndefined();
    await expect(rpc(service, "assistant.edit", { id, step: { id: "nope", done: true } })).rejects.toMatchObject({ code: "bad_request" });
    await expect(rpc(service, "assistant.edit", { id, due: "2026-13-45" })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("my note on the timeline (TK14)", () => {
  it("adds a manual line, keeps attached links, and survives the next signal", async () => {
    const { service, project, id } = card();
    service.attach(id, [{ label: "Spec", link: "https://example.com/spec" }]);
    const noted = await rpc(service, "assistant.note", { id, text: "Called Minh, he starts Monday" });
    expect(noted.resources.map((r) => r.label)).toContain("Spec");
    expect(noted.state).toBe("proposed");
    service.ingest([mail(project.id, 2, "2026-12-19")]);
    expect(get(service, id).timeline.filter((l) => l.source === "manual").map((l) => l.text)).toEqual(["Called Minh, he starts Monday"]);
  });
});
