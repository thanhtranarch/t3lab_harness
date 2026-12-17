import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createChat } from "./newChat";

function fakeCore() {
  const log: string[] = [];
  const core = {
    call: async (method: string, params: Record<string, unknown>) => {
      log.push(`${method} ${JSON.stringify(params)}`);
      if (method === "conversation.create") return { id: "c1", title: "New chat" };
      if (method === "permissions.setMode") return { mode: "accept-edits", conversations: { c1: params.mode }, policy: {} };
      throw new Error(method);
    },
    subscribe: async (id: string) => {
      log.push(`subscribe ${id}`);
    },
  };
  return { core: core as unknown as Parameters<typeof createChat>[0], log };
}

describe("createChat: the mode picked before a chat exists (9.3)", () => {
  it("sets the picked mode on the new chat before it subscribes", async () => {
    const { core, log } = fakeCore();
    const seen: unknown[] = [];
    const c = await createChat(core, { projectId: "p1", mode: "auto", onMode: (s) => seen.push(s), onCreated: (x) => seen.push(x.id) });
    expect(c.id).toBe("c1");
    expect(log).toEqual([
      'conversation.create {"projectId":"p1"}',
      'permissions.setMode {"mode":"auto","conversationId":"c1"}',
      "subscribe c1",
    ]);
    expect(seen[0]).toBe("c1");
    expect(seen).toHaveLength(2);
  });

  it("leaves the mode alone when none was picked", async () => {
    const { core, log } = fakeCore();
    await createChat(core, {});
    expect(log).toEqual(["conversation.create {}", "subscribe c1"]);
  });

  it("is what Send and the pipeline and group starts use in ChatView (Compare is Send with the agent bar, CX07)", () => {
    const src = readFileSync(join(__dirname, "..", "views", "ChatView.tsx"), "utf8");
    // One place creates chats with the picked mode; no other conversation.create in the view but "New chat".
    expect(src.match(/conversation\.create/g)).toHaveLength(1);
    expect(src).toMatch(/const chatForRun = async \(\) => current \?\? \(await startChat\(\)\)\.id;/);
    expect(src).not.toMatch(/"parallel\.run"/);
    for (const m of ["pipeline.run", "group.run"]) expect(src).toMatch(new RegExp(`"${m.replace(".", "\\.")}", \\{ conversationId: await chatForRun\\(\\)`));
  });
});
