import type { KnowledgeBase } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { LABS_KEY, setLabs } from "../core/labs";
import { COMMANDS, commandsFor, parseCommand } from "../core/composer";
import { ConnectionsView } from "./ConnectionsView";
import { ImproveView } from "./ImproveView";
import { LabsVectorMap } from "./KnowledgeView";
import { ComposerHelp } from "./ComposerParts";
import { LabsSettings } from "./LabsSettings";

/** A Core that has not answered yet: every call waits. */
const waiting = { call: () => new Promise(() => {}), subscribe: () => () => {} } as unknown as CoreClient;
const app = { projectId: "p1", projects: [], openDrawing: () => {} } as unknown as AppState;
const render = (el: JSX.Element) => renderToStaticMarkup(
  <CoreContext.Provider value={waiting}><AppStateContext.Provider value={app}>{el}</AppStateContext.Provider></CoreContext.Provider>,
);

const kb = {
  id: "kb1", projectId: "p1", name: "Specs", createdAt: "2026-01-01T00:00:00Z", sources: [], documents: [],
  chunking: {}, settings: {}, embedding: { accountId: "local", model: "test-model", label: "Local", where: "this-pc", dims: 3 },
} as unknown as KnowledgeBase;

/** localStorage and location for the test (vitest runs in Node). */
const g = globalThis as unknown as { localStorage?: Storage; location?: unknown };
let had: { localStorage?: Storage; location?: unknown };
beforeEach(() => {
  had = { localStorage: g.localStorage, location: g.location };
  const data = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  g.location = { hash: "#agents", pathname: "/", search: "" };
});
afterEach(() => {
  g.localStorage = had.localStorage;
  g.location = had.location;
});

/** The four Labs entries, as each screen shows them. */
const entries = () => {
  const connections = render(<ConnectionsView />);
  return {
    // The Agents list (with its "Add remote agent (A2A)" button) shows once the Core has answered; a
    // static render sees the loading line, so the Publish agents section stands for A2A here.
    a2a: connections.includes("Publish agents (A2A)"),
    group: commandsFor(localStorage.getItem(LABS_KEY) === "on").some((c) => c.name === "group"),
    router: render(<ImproveView />).includes("Agent router"),
    vectorMap: render(<LabsVectorMap kb={kb} onShowChunks={() => {}} />).includes("Vector map"),
  };
};

describe("Settings → Labs", () => {
  it("off (a new install): the four non-BIM entries are hidden", () => {
    expect(entries()).toEqual({ a2a: false, group: false, router: false, vectorMap: false });
    // Connections → AI services still shows the agents (loading until the Core answers), without Publish agents.
    const html = render(<ConnectionsView />);
    expect(html).toContain('id="connections-agents"');
    expect(html).not.toContain("Publish agents");
  });

  it("on: the four entries show", () => {
    setLabs(true);
    expect(localStorage.getItem(LABS_KEY)).toBe("on");
    expect(entries()).toEqual({ a2a: true, group: true, router: true, vectorMap: true });
  });

  it("the switch in Settings reads the saved choice", () => {
    expect(render(<LabsSettings />)).toContain('role="switch" aria-checked="false"');
    expect(render(<LabsSettings />)).toContain("Off: only the BIM screens show");
    setLabs(true);
    const html = render(<LabsSettings />);
    expect(html).toContain('role="switch" aria-checked="true"');
    expect(html).toContain("Show advanced agent features");
    for (const line of ["Remote agents (A2A) and Publish agents", "Group chat", "Agent router", "Vector map and query probe"]) expect(html).toContain(line);
  });

  it("/group is a Labs command: off, it is not offered, not parsed and not in /help", () => {
    const off = commandsFor(false);
    expect(off.map((c) => c.name)).not.toContain("group");
    expect(off.length).toBe(COMMANDS.length - 1);
    expect(parseCommand("/group walls", off)).toBeUndefined();
    expect(parseCommand("/group walls", commandsFor(true))?.command.name).toBe("group");
    expect(renderToStaticMarkup(<ComposerHelp commands={off} onClose={() => {}} />)).not.toContain("/group");
    expect(renderToStaticMarkup(<ComposerHelp commands={commandsFor(true)} onClose={() => {}} />)).toContain("/group");
  });
});
