import { resolveProjectSettings, DEFAULT_CHECKS } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { defaultAgentFor } from "./projectDefaults";

type Pair = { discipline?: string; agentPreset?: string };
const agents = [{ id: "native" }, { id: "preset-disc-arc", discipline: "arc" }, { id: "preset-door" }, { id: "preset-disc-mep", discipline: "mep" }];
const resolved = (file: Pair | undefined, user: Pair = {}) => resolveProjectSettings(file ? { version: 1, ...file } : undefined, user, DEFAULT_CHECKS, true);

describe("defaultAgentFor", () => {
  it("uses the agent preset first, then the agent of the discipline", () => {
    expect(defaultAgentFor(resolved({ agentPreset: "preset-door", discipline: "arc" }), agents)).toBe("preset-door");
    expect(defaultAgentFor(resolved({ discipline: "mep" }), agents)).toBe("preset-disc-mep");
  });

  it("follows project file, then the user's setting", () => {
    expect(defaultAgentFor(resolved(undefined, { agentPreset: "preset-door" }), agents)).toBe("preset-door");
    expect(defaultAgentFor(resolved({ agentPreset: "preset-disc-arc" }, { agentPreset: "preset-door" }), agents)).toBe("preset-disc-arc");
    expect(defaultAgentFor(resolved(undefined, { discipline: "arc" }), agents)).toBe("preset-disc-arc");
  });

  it("falls back with no error when the preset or discipline is gone", () => {
    expect(defaultAgentFor(resolved({ agentPreset: "preset-removed" }), agents)).toBeUndefined();
    expect(defaultAgentFor(resolved({ discipline: "cns" }), agents)).toBeUndefined();
    // A removed preset does not hide a discipline that still exists.
    expect(defaultAgentFor(resolved({ agentPreset: "preset-removed", discipline: "arc" }), agents)).toBe("preset-disc-arc");
    expect(defaultAgentFor(resolved(undefined), agents)).toBeUndefined();
    expect(defaultAgentFor(undefined, agents)).toBeUndefined();
    expect(defaultAgentFor(resolved({ discipline: "arc" }), [])).toBeUndefined();
  });
});
