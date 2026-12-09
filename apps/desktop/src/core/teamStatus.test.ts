import type { BusEvent, TeamChatStatus } from "@t3lab/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { CoreClient, setDemoSocket } from "./client";
import { TeamStatusStore, applyTeamStatus, leadIsBusy, removeTeamStatus } from "./teamStatus";

export const status = (id: string, over: Partial<TeamChatStatus> = {}): TeamChatStatus => ({
  conversationId: id, title: `Chat ${id}`, projectId: "p", teamId: "team-bim", teamName: "BIM coordination", leadAgentId: "native", state: "idle", waiting: 0, updatedAt: "2026-12-08T10:00:00Z",
  members: [{ agentId: "native", name: "Assistant", role: "Coordinator", isLead: true, state: "idle" }],
  ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("applyTeamStatus", () => {
  it("replaces the row of a chat, adds a new one, and keeps the newest first", () => {
    let list = [status("a", { updatedAt: "2026-12-08T10:00:00Z" }), status("b", { updatedAt: "2026-12-08T09:00:00Z" })];
    list = applyTeamStatus(list, status("b", { state: "running", updatedAt: "2026-12-08T11:00:00Z" }));
    expect(list.map((s) => [s.conversationId, s.state])).toEqual([["b", "running"], ["a", "idle"]]);
    list = applyTeamStatus(list, status("c", { updatedAt: "2026-12-08T12:00:00Z" }));
    expect(list.map((s) => s.conversationId)).toEqual(["c", "b", "a"]);
    expect(removeTeamStatus(list, "b").map((s) => s.conversationId)).toEqual(["c", "a"]);
  });
  it("a lead that works or waits for the user blocks a lead change", () => {
    expect(leadIsBusy({ state: "running" })).toBe(true);
    expect(leadIsBusy({ state: "waiting_user" })).toBe(true);
    for (const s of ["idle", "failed", "stopped", "broken"] as const) expect(leadIsBusy({ state: s })).toBe(false);
  });
});

describe("TeamStatusStore", () => {
  function fake(answers: TeamChatStatus[] | Error) {
    const calls: unknown[] = [];
    let onTeam: (s: TeamChatStatus) => void = () => {};
    let onEvent: (e: BusEvent) => void = () => {};
    let onState: (s: string) => void = () => {};
    const core = {
      call: async (method: string, params: unknown) => {
        calls.push([method, params]);
        if (answers instanceof Error) throw answers;
        const only = (params as { conversationId?: string }).conversationId;
        return only ? answers.filter((a) => a.conversationId === only) : answers;
      },
      onTeam: (cb: typeof onTeam) => ((onTeam = cb), () => {}),
      onEvent: (cb: typeof onEvent) => ((onEvent = cb), () => {}),
      onState: (cb: typeof onState) => ((onState = cb), () => {}),
    };
    return { core: core as never, calls, push: (s: TeamChatStatus) => onTeam(s), event: (e: Partial<BusEvent>) => onEvent(e as BusEvent), state: (s: string) => onState(s) };
  }

  it("reads the list once and applies each push", async () => {
    const f = fake([status("a")]);
    const store = new TeamStatusStore(f.core);
    let changes = 0;
    store.subscribe(() => changes++);
    await tick();
    expect(store.snapshot().map((s) => s.conversationId)).toEqual(["a"]);
    f.push(status("a", { state: "waiting_user", waiting: 2, updatedAt: "2026-12-08T10:00:05Z" }));
    expect(store.snapshot()[0]).toMatchObject({ state: "waiting_user", waiting: 2 });
    f.push(status("z", { updatedAt: "2026-12-08T10:00:09Z" }));
    expect(store.snapshot().map((s) => s.conversationId)).toEqual(["z", "a"]);
    expect(changes).toBe(3);
    // One subscription: a second subscriber does not ask again.
    store.subscribe(() => {});
    expect(f.calls.filter((c) => (c as string[])[0] === "teamChat.status")).toHaveLength(1);
  });

  it("asks again after a reconnect, drops a chat that left its team, reads one that joined", async () => {
    const f = fake([status("a"), status("b")]);
    const store = new TeamStatusStore(f.core);
    store.subscribe(() => {});
    await tick();
    f.state("closed");
    f.state("open");
    await tick();
    expect(f.calls.filter((c) => (c as unknown[])[1] && Object.keys((c as unknown[][])[1]!).length === 0)).toHaveLength(2);
    f.event({ type: "team.detached", conversationId: "a" });
    expect(store.snapshot().map((s) => s.conversationId)).toEqual(["b"]);
    f.event({ type: "team.attached", conversationId: "a" });
    await tick();
    expect(store.snapshot().map((s) => s.conversationId).sort()).toEqual(["a", "b"]);
  });

  it("a Core without team chats leaves the list empty", async () => {
    const store = new TeamStatusStore(fake(new Error("Not built yet")).core);
    store.subscribe(() => {});
    await tick();
    expect(store.snapshot()).toEqual([]);
  });
});

describe("the client's team push", () => {
  class Sock {
    static OPEN = 1;
    static last: Sock;
    readyState = 1;
    onopen?: () => void;
    onmessage?: (m: { data: string }) => void;
    onclose?: () => void;
    constructor() {
      Sock.last = this;
      setTimeout(() => this.onopen?.(), 0);
    }
    send(raw: string) {
      const r = JSON.parse(raw) as { id: number };
      setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: r.id, result: [] }) }), 0);
    }
    close() {}
  }
  beforeEach(() => {
    (globalThis as { WebSocket: unknown }).WebSocket = Sock;
    setDemoSocket(Sock as unknown as typeof WebSocket);
  });

  it("hands a { type: 'team' } message to onTeam listeners, and stops after the unsubscribe", async () => {
    const c = new CoreClient({ port: 1, token: "t" });
    c.connect();
    await tick();
    const got: string[] = [];
    const off = c.onTeam((s) => got.push(s.conversationId));
    Sock.last.onmessage?.({ data: JSON.stringify({ type: "team", status: status("x") }) });
    off();
    Sock.last.onmessage?.({ data: JSON.stringify({ type: "team", status: status("y") }) });
    expect(got).toEqual(["x"]);
  });
});
