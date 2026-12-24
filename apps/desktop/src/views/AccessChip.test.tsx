import { capByRole, type WebGrant } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { ceilingOf, connectorWord, onlyReads, webWord } from "../core/access";
import { setLanguagePref } from "../i18n";
import { AccessTag } from "./AccessChip";
import { ConnectionsTable } from "./WebChatsPanel";

const noop = () => {};
const grant = (over: Partial<WebGrant> = {}): WebGrant => ({ id: "g1", name: "Web chat 1", clientId: "c1", redirectHost: "claude.ai", mode: "ask", createdAt: "2026-12-08T08:00:00.000Z", callsToday: 0, charsToday: 0, ...over });
const words = (html: string) => [...html.matchAll(/data-access="(\w+)"/g)].map((m) => m[1]);

afterEach(() => setLanguagePref("en", { remember: false }));

describe("Read / Propose / Apply chip", () => {
  it("takes its ceiling from the IT policy and the team role", () => {
    expect(ceilingOf({})).toBe("apply");
    expect(ceilingOf({ autoApprove: "off" })).toBe("apply");
    expect(ceilingOf({ maxMode: "ask" })).toBe("propose");
    expect(ceilingOf({ maxMode: "read-only" })).toBe("read");
    expect(ceilingOf(capByRole({}, "viewer"))).toBe("read");
    expect(ceilingOf(capByRole({}, "member"))).toBe("apply");
  });

  it("a connector only narrows the ceiling", () => {
    expect(connectorWord("apply", {})).toBe("apply");
    expect(connectorWord("apply", { readOnly: true })).toBe("read");
    expect(connectorWord("apply", { asks: true })).toBe("propose");
    expect(connectorWord("read", { asks: true })).toBe("read");
    expect(connectorWord("propose", {})).toBe("propose");
    expect(onlyReads([])).toBe(false);
    expect(onlyReads([{ risk: "read" }])).toBe(true);
    expect(onlyReads([{ risk: "read" }, { risk: "write" }])).toBe(false);
  });

  it("a web chat is Read or Propose, never Apply", () => {
    expect(webWord("ask", true)).toBe("propose");
    expect(webWord("ask", false)).toBe("read");
    expect(webWord("read-only", true)).toBe("read");
    const table = (askOk: boolean) => renderToStaticMarkup(<ConnectionsTable grants={[grant(), grant({ id: "g2", mode: "read-only" }), grant({ id: "g3", revokedAt: "2026-12-09T08:00:00.000Z" })]} askOk={askOk} onRevoke={noop} onRevokeAll={noop} />);
    expect(words(table(true))).toEqual(["propose", "read"]);
    expect(words(table(false))).toEqual(["read", "read"]);
  });

  it("has the word in English and Vietnamese", async () => {
    expect(renderToStaticMarkup(<AccessTag word="propose" />)).toContain(">Propose<");
    await setLanguagePref("vi", { remember: false });
    expect(renderToStaticMarkup(<AccessTag word="propose" />)).toContain(">Đề xuất<");
  });
});
