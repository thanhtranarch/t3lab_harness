import type { ToolInfo } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { cut, formatHelp, formatTools, parsePairs } from "../src/format.js";

const write: ToolInfo = {
  id: "files__write", server: "files", name: "write", risk: "write",
  description: "Create or replace a text file in the project folder. The user approves every write.",
  inputSchema: { type: "object", properties: { path: { type: "string", description: "Relative path." }, text: { type: "string" }, mode: { enum: ["a", "b"] } }, required: ["path", "text"] },
};
const read: ToolInfo = { id: "files__read", server: "files", name: "read", risk: "read", description: "Read a text file.", inputSchema: {} };

describe("format", () => {
  it("lists tools in one line each, marking the ones that ask", () => {
    expect(formatTools([read, write]).split("\n")).toEqual([
      "files.read   read  Read a text file.",
      "files.write  ASKS  Create or replace a text file in the project folder.",
    ]);
  });

  it("shows arguments compactly", () => {
    expect(formatHelp(write)).toBe(
      [
        "files.write  (ASKS: changes data; the chat's permission mode decides if the user is asked)",
        "Create or replace a text file in the project folder. The user approves every write.",
        "Arguments:",
        "  path*  string  Relative path.",
        "  text*  string",
        '  mode   "a"|"b"',
        "Run: t3lab call files.write path=… text=…",
      ].join("\n"),
    );
  });

  it("parses key=value with JSON values and dotted keys", () => {
    expect(parsePairs(["n=5", "ok=true", "tags=[\"a\"]", "name=Level 3", "a.b=1"])).toEqual({ n: 5, ok: true, tags: ["a"], name: "Level 3", a: { b: 1 } });
    expect(() => parsePairs(["oops"])).toThrow(/key=value/);
  });

  it("cuts long output and says where to continue", () => {
    expect(cut("short", 10)).toBe("short");
    expect(cut("abcdefghij", 4)).toBe("abcd\n[showing characters 0-4 of 10; next: --offset 4]");
    expect(cut("abcdefghij", 4, 8)).toBe("ij\n[showing characters 8-10 of 10]");
  });
});
