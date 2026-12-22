import type { LocalServerScan } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { ChooseProject, GoTo, Missing, addRunningServers } from "./Fixes";

const server = (port: number, accountId?: string): LocalServerScan["servers"][number] => ({ kind: "ollama", port, baseUrl: `http://127.0.0.1:${port}/v1`, models: [], ...(accountId ? { accountId } : {}) });

describe("The button of an empty state (UX06)", () => {
  it("adds only the servers the app does not have, and tells how many run", async () => {
    const calls: [string, unknown][] = [];
    const core = { call: async (m: string, p: unknown) => (calls.push([m, p]), m === "provider.findLocalServers" ? { servers: [server(11434, "acc"), server(1234)], checked: [], at: "" } : {}) } as unknown as Parameters<typeof addRunningServers>[0];
    expect(await addRunningServers(core, (s) => `S${s.port}`)).toBe(2);
    expect(calls.slice(1)).toEqual([["provider.addServer", { label: "S1234", baseUrl: "http://127.0.0.1:1234/v1" }]]);
  });

  it("shows the text alone where the app has no views to open (a phone, the small window)", () => {
    const html = renderToStaticMarkup(<Missing text="No agent."><GoTo view="connections" section="agents">Open</GoTo><ChooseProject /></Missing>);
    expect(html).toContain("No agent.");
    expect(html).not.toContain("<button");
  });

  it("shows the button in the app", () => {
    const app = { setView: () => {}, openProjectDialog: () => {} } as unknown as AppState;
    const html = renderToStaticMarkup(<AppStateContext.Provider value={app}><GoTo view="settings" section="local-model">Install a pack</GoTo><ChooseProject /></AppStateContext.Provider>);
    expect(html.match(/<button/g)).toHaveLength(2);
  });
});
