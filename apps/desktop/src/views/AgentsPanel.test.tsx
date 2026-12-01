import type { AgentDescriptor } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { TurnOn, acceptNotice, rowsWithNotice } from "./AgentsPanel";

const codex = { id: "codex", name: "Codex", kind: "acp", status: "unavailable", caps: {}, notice: "Codex uses your own OpenAI sign-in and plan.", warning: "Sends the chat to OpenAI." } as unknown as AgentDescriptor;

describe("Turning on an external agent", () => {
  it("opens the notice right under the agent's row, not below the table", () => {
    const rows = rowsWithNotice([{ id: "native" }, { id: "codex" }, { id: "claude" }], "codex");
    expect(rows.map((r) => `${r.agent.id}${r.notice ? ":notice" : ""}`)).toEqual(["native", "codex", "codex:notice", "claude"]);
    expect(rowsWithNotice([{ id: "codex" }], undefined).some((r) => r.notice)).toBe(false);
  });

  it("shows the notice and the warning with one button that accepts and turns the agent on", () => {
    const core = { call: () => Promise.resolve(codex) } as unknown as CoreClient;
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={core}><TurnOn agent={codex} onDone={() => {}} onCancel={() => {}} /></CoreContext.Provider>,
    );
    expect(html).toContain("Codex uses your own OpenAI sign-in and plan.");
    expect(html).toContain("Sends the chat to OpenAI.");
    expect(html).toContain("I understand, turn on");
    expect(html).not.toContain('type="checkbox"');
  });

  it("accepting sends the switch with the notice accepted", async () => {
    const calls: unknown[] = [];
    const core = { call: (method: string, params: unknown) => (calls.push([method, params]), Promise.resolve({ ...codex, enabled: true, noticeAccepted: true })) };
    const on = await acceptNotice(core as unknown as CoreClient, "codex");
    expect(calls).toEqual([["agents.setEnabled", { id: "codex", enabled: true, acceptNotice: true }]]);
    expect(on.enabled).toBe(true);
  });
});
