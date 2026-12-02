import { describe, expect, it } from "vitest";
import { toolText } from "../src/agents/acp.js";

describe("External agent tool results", () => {
  it("a failed call keeps the agent's reason, from content or raw output", () => {
    expect(toolText([{ type: "content", content: { type: "text", text: "Revit add-in not running. Open Revit, then try again." } }], undefined, "Claude Code")).toBe("Revit add-in not running. Open Revit, then try again.");
    expect(toolText(undefined, { error: "connection refused" }, "Claude Code")).toBe('{"error":"connection refused"}');
  });

  it("a failed call without any text says no reason was given, not Done", () => {
    expect(toolText(undefined, undefined, "Claude Code")).toBe("Claude Code gave no reason for the failure.");
    expect(toolText([], undefined)).toBe("Done");
  });
});
