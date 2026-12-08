import { BUILTIN_DISCIPLINES, type AgentDescriptor, type DisciplineProfile } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { AgentPicker } from "./AgentPicker";
import { DisciplineBadge, disciplineInfo, disciplineOfAgent } from "./DisciplineBadge";

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "native", status: "ready", caps: { choosesModel: false, tools: true, images: true, reasoning: false }, ...over });
const native = agent({ id: "native", name: "Assistant", source: "builtin" });
const mep = agent({ id: "preset-disc-mep", name: "MEP", source: "preset", discipline: "mep" });
const arc = agent({ id: "preset-disc-arc", name: "Architecture", source: "preset", discipline: "arc" });
const fakeCore = { call: () => Promise.resolve({}) } as unknown as CoreClient;
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore}>{node}</CoreContext.Provider>);

describe("discipline agents in the chat's agent picker", () => {
  it('shows a first "Disciplines" group with each agent\'s code, in profile order', () => {
    const html = render(<AgentPicker value="native" all={[native, mep, arc]} apps={[]} label={(a) => a.name} disciplines={BUILTIN_DISCIPLINES} onChange={() => {}} />);
    const groups = [...html.matchAll(/<optgroup label="([^"]+)">/g)].map((m) => m[1]);
    expect(groups).toEqual(["Disciplines", "Ready", "Use T3Lab from another app"]);
    expect(html).toContain('<optgroup label="Disciplines"><option value="preset-disc-arc">ARC · Architecture</option><option value="preset-disc-mep">MEP · MEP</option></optgroup>');
    // A discipline agent is picked by its id, like any ready agent, and is not listed twice.
    expect(html.match(/value="preset-disc-mep"/g)).toHaveLength(1);
  });

  it("uses the code the user gave the profile, and has no group without discipline agents", () => {
    const own: DisciplineProfile[] = [{ ...BUILTIN_DISCIPLINES[2]!, code: "MECH" }];
    expect(render(<AgentPicker value="native" all={[native, mep]} apps={[]} label={(a) => a.name} disciplines={own} onChange={() => {}} />)).toContain(">MECH · MEP<");
    expect(render(<AgentPicker value="native" all={[native]} apps={[]} label={(a) => a.name} onChange={() => {}} />)).not.toContain("Disciplines");
  });
});

describe("DisciplineBadge", () => {
  it("is the code in the neutral tag style, with the name as its title", () => {
    expect(renderToStaticMarkup(<DisciplineBadge code="ARC" name="Architecture" />)).toBe('<span class="t3-tag" title="Architecture">ARC</span>');
  });

  it("finds an agent's discipline and its code", () => {
    expect(disciplineOfAgent(mep)).toBe("mep");
    // Only the id (a subagent): the prefix and a profile with that id.
    expect(disciplineOfAgent({ id: "preset-disc-cns" })).toBe("cns");
    expect(disciplineOfAgent({ id: "preset-disc-overview" })).toBeUndefined();
    expect(disciplineOfAgent({ id: "preset-disc-civil" }, [{ ...BUILTIN_DISCIPLINES[0]!, id: "civil", code: "CIV" }])).toBe("civil");
    expect(disciplineOfAgent(native)).toBeUndefined();
    expect(disciplineInfo("prefab")).toEqual({ code: "PRE", name: "Prefab" });
    expect(disciplineInfo("landscape-2")).toEqual({ code: "LANDSC", name: "landscape-2" });
  });
});
