import type { KnowledgeBase } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { readCacheFor } from "../core/coreData";
import { FEATURES_READ } from "../core/labs";
import { demoFeatures } from "../demo/features";
import { COMMANDS, commandsFor, parseCommand } from "../core/composer";
import { ConnectionsView } from "./ConnectionsView";
import { ImproveView } from "./ImproveView";
import { LabsVectorMap } from "./KnowledgeView";
import { ComposerHelp } from "./ComposerParts";

/** A Core that has not answered yet: every call waits. */
const waiting = { call: () => new Promise(() => {}), subscribe: () => () => {} } as unknown as CoreClient;
const app = { projectId: "p1", projects: [], openDrawing: () => {} } as unknown as AppState;
/** The Core's answer to features.get, as the screens have it cached. */
const setLabs = (on: boolean) => readCacheFor(waiting).setKey(FEATURES_READ, demoFeatures({ a2a: on, groupChat: on, router: on, vectorMap: on }));
const render = (el: JSX.Element) => renderToStaticMarkup(
  <CoreContext.Provider value={waiting}><AppStateContext.Provider value={app}>{el}</AppStateContext.Provider></CoreContext.Provider>,
);

const kb = {
  id: "kb1", projectId: "p1", name: "Specs", createdAt: "2026-01-01T00:00:00Z", sources: [], documents: [],
  chunking: {}, settings: {}, embedding: { accountId: "local", model: "test-model", label: "Local", where: "this-pc", dims: 3 },
} as unknown as KnowledgeBase;

/** location for the test (vitest runs in Node). */
const g = globalThis as unknown as { location?: unknown };
let had: unknown;
beforeEach(() => {
  had = g.location;
  g.location = { hash: "#agents", pathname: "/", search: "" };
  setLabs(false);
});
afterEach(() => {
  g.location = had;
});

/** The four Labs entries, as each screen shows them. */
const entries = (demoOn: boolean) => {
  const connections = render(<ConnectionsView />);
  return {
    // The Agents list (with its "Add remote agent (A2A)" button) shows once the Core has answered; a
    // static render sees the loading line, so the Publish agents section stands for A2A here.
    a2a: connections.includes("Publish agents (A2A)"),
    group: commandsFor(demoOn).some((c) => c.name === "group"),
    router: render(<ImproveView />).includes("Agent router"),
    vectorMap: render(<LabsVectorMap kb={kb} onShowChunks={() => {}} />).includes("Vector map"),
  };
};

describe("the Labs features' screens", () => {
  it("off (a new install): the four non-BIM entries are hidden", () => {
    expect(entries(false)).toEqual({ a2a: false, group: false, router: false, vectorMap: false });
    // Connections → AI services still shows the agents (loading until the Core answers), without Publish agents.
    const html = render(<ConnectionsView />);
    expect(html).toContain('id="connections-agents"');
    expect(html).not.toContain("Publish agents");
  });

  it("on: the four entries show", () => {
    setLabs(true);
    expect(entries(true)).toEqual({ a2a: true, group: true, router: true, vectorMap: true });
  });

  it("/group is offered only with group chat on: off, it is not offered, not parsed and not in /help", () => {
    const off = commandsFor(false);
    expect(off.map((c) => c.name)).not.toContain("group");
    expect(off.length).toBe(COMMANDS.length - 1);
    expect(parseCommand("/group walls", off)).toBeUndefined();
    expect(parseCommand("/group walls", commandsFor(true))?.command.name).toBe("group");
    expect(renderToStaticMarkup(<ComposerHelp commands={off} onClose={() => {}} />)).not.toContain("/group");
    expect(renderToStaticMarkup(<ComposerHelp commands={commandsFor(true)} onClose={() => {}} />)).toContain("/group");
  });
});
