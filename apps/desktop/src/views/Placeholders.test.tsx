import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { useOtherApps } from "./OtherApps";
import { HostAddinsPanel } from "./HostAddinsPanel";
import { ConnectionsView } from "./ConnectionsView";

/** A Core that has not answered yet: every call waits. */
const waiting = { call: () => new Promise(() => {}), subscribe: () => () => {} } as unknown as CoreClient;
const render = (el: JSX.Element) => renderToStaticMarkup(<CoreContext.Provider value={waiting}>{el}</CoreContext.Provider>);

describe("Pages show at once and fill in", () => {
  it("the other apps group lists the apps with Checking… before the Core answers", () => {
    const Apps = () => {
      const part = useOtherApps();
      return <ul>{part.group.items.map((i) => <li key={i.id}>{i.title} {i.status}</li>)}</ul>;
    };
    const html = render(<Apps />);
    expect(html).toContain("Claude Desktop");
    expect(html).toContain("Codex");
    expect(html).toContain("Checking…");
  });

  it("the add-in panel says it is checking instead of staying empty", () => {
    expect(render(<HostAddinsPanel />)).toContain("Checking…");
  });

  it("the section list shows … while loading, never a wrong 0", () => {
    const g = globalThis as unknown as { location?: unknown };
    const had = g.location;
    g.location = { hash: "", pathname: "/", search: "" };
    try {
      const html = render(<ConnectionsView />);
      expect(html).toContain("…");
      expect(html).not.toMatch(/>0 (accounts|connected|tools)</);
      expect(html).not.toContain("0 ready");
    } finally {
      g.location = had;
    }
  });
});
