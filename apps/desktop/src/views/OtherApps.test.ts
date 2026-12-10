import type { McpClientInfo } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { shown, sortApps } from "./OtherApps";

const app = (id: string, connected: boolean, found: boolean) => ({ id, name: id, connected, found, configPath: "" }) as McpClientInfo;

describe("Use T3Lab in other apps", () => {
  it("lists connected apps first, then apps found on this PC, keeping the catalogue's order", () => {
    const list = [app("a", false, false), app("b", false, true), app("c", true, true), app("d", false, true)];
    expect(sortApps(list).map((x) => x.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("gives a row only to apps on this PC or with an entry left; the rest are named in one line", () => {
    const left = { ...app("e", false, false), leftover: true } as McpClientInfo;
    expect([app("a", false, false), app("b", false, true), app("c", true, true), left].filter(shown).map((x) => x.id)).toEqual(["b", "c", "e"]);
  });
});
