import { BUILTIN_DISCIPLINES, NO_CAPS, type ModelInfo, type ProviderAccount, type Skill } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { readCacheFor } from "../core/coreData";
import { CoreContext } from "../core/useCore";
import { DisciplineForm, DisciplinesPanel, MakeAgentsForm, ResetProfiles, canMakeAgents, draftOfProfile, profileFromDraft, saveDiscipline, splitCategories, withDefaultSkills } from "./DisciplinesPanel";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const account: ProviderAccount = { id: "acc", kind: "mock", label: "Office server", credential: "none" };
const live: ModelInfo[] = [{ id: "live-1", displayName: "Live model one", contextWindow: 1, maxOutput: 1, caps: { ...NO_CAPS }, source: "api" }];
const skill = (slug: string): Skill => ({ id: `built-in:${slug}`, slug, source: "built-in", name: slug, description: slug }) as Skill;

function fakeCore() {
  const calls: { method: string; params: unknown }[] = [];
  const core = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      return Promise.resolve(method === "disciplines.save" ? (params as { profile: unknown }).profile : []);
    },
  } as unknown as CoreClient;
  return { core, calls };
}

describe("Builder → Disciplines", () => {
  it("ticks every skill by default, but keeps a list the user changed", () => {
    const all = [{ slug: "a" }, { slug: "b" }, { slug: "a" }];
    const arc = BUILTIN_DISCIPLINES[0]!;
    expect(withDefaultSkills(arc, all).skills).toEqual(["a", "b"]);
    expect(withDefaultSkills({ ...arc, id: "new", skills: [] }, all).skills).toEqual(["a", "b"]);
    expect(withDefaultSkills({ ...arc, skills: ["b"] }, all).skills).toEqual(["b"]);
    expect(withDefaultSkills(arc, undefined).skills).toEqual(arc.skills);
  });

  it("lists the four built-in profiles with their code, name and counts", () => {
    const { core } = fakeCore();
    readCacheFor(core).set("disciplines.list", {}, BUILTIN_DISCIPLINES);
    readCacheFor(core).set("providers.list", {}, [account]);
    const html = renderToStaticMarkup(<CoreContext.Provider value={core}><DisciplinesPanel /></CoreContext.Provider>);
    const plain = text(html);
    for (const p of BUILTIN_DISCIPLINES) {
      expect(html).toContain(`<span class="t3-tag" title="${p.name}">${p.code}</span>`);
      expect(plain).toContain(p.name);
    }
    expect(plain).toContain("ARC Architecture 2 skills · 3 checks Read only");
    expect(plain).toContain("Make 4 agents");
    expect(plain).toContain("Reset to built-in");
  });

  it('"Make agents" stays off until an account and a model of its live list are picked', () => {
    const props = { count: 4, accounts: [account], models: live, onAccount: noop, onModel: noop, onMake: noop };
    const button = (html: string) => /<button class="t3-btn t3-btn--sm t3-btn--primary"([^>]*)>Make 4 agents<\/button>/.exec(html)?.[1] ?? "";
    expect(button(renderToStaticMarkup(<MakeAgentsForm {...props} accountId="" model="" />))).toContain('disabled=""');
    expect(button(renderToStaticMarkup(<MakeAgentsForm {...props} accountId="acc" model="" />))).toContain('disabled=""');
    const ready = renderToStaticMarkup(<MakeAgentsForm {...props} accountId="acc" model="live-1" />);
    expect(button(ready)).not.toContain("disabled");
    // The model list is the account's live list, nothing else.
    expect(ready).toContain('<option value="live-1" selected="">Live model one</option>');
    expect(canMakeAgents({ ids: ["arc"], accountId: "acc", model: "" })).toBe(false);
    expect(canMakeAgents({ ids: [], accountId: "acc", model: "live-1" })).toBe(false);
    expect(canMakeAgents({ ids: ["arc"], accountId: "acc", model: "live-1" })).toBe(true);
  });

  it("a save sends the edited profile to disciplines.save", async () => {
    const { core, calls } = fakeCore();
    const draft = { ...draftOfProfile(BUILTIN_DISCIPLINES[0]!), name: "  Architecture team ", categoriesText: "Doors, Walls,, Doors , Rooms", skills: ["arc-room-data"], readOnly: false };
    const saved = await saveDiscipline(core, draft);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("disciplines.save");
    expect(saved).toMatchObject({ id: "arc", code: "ARC", name: "Architecture team", categories: ["Doors", "Walls", "Rooms"], skills: ["arc-room-data"], readOnly: false });
    await expect(saveDiscipline(core, { ...draft, name: " " })).rejects.toThrow(/name/);
    expect(calls).toHaveLength(1);
  });

  it("the form shows the skills of skills.list, and keeps a skill the list does not have", () => {
    const draft = draftOfProfile(BUILTIN_DISCIPLINES[0]!);
    const html = renderToStaticMarkup(<DisciplineForm draft={draft} set={noop} skills={[skill("arc-door-fire-rating"), skill("other-skill"), skill("other-skill")]} onSave={noop} onCancel={noop} />);
    const plain = text(html);
    expect(plain).toContain("arc-door-fire-rating");
    expect(plain.match(/other-skill/g)).toHaveLength(1);
    expect(plain).toContain("arc-room-data (not found)");
    expect(html).toContain('value="Walls, Doors, Windows, Rooms');
    expect(plain).toContain("Read tools only");
  });

  it("reset asks first", () => {
    expect(text(renderToStaticMarkup(<ResetProfiles asking={false} onAsk={noop} onConfirm={noop} onCancel={noop} />)).trim()).toBe("Reset to built-in");
    const asking = renderToStaticMarkup(<ResetProfiles asking onAsk={noop} onConfirm={noop} onCancel={noop} />);
    expect(asking).toContain('role="alertdialog"');
    expect(text(asking)).toContain("Put back the four built-in profiles?");
  });

  it("splits the category list and refuses a bad draft", () => {
    expect(splitCategories(" Doors ,Walls,,Doors ")).toEqual(["Doors", "Walls"]);
    expect("error" in profileFromDraft({ ...draftOfProfile(BUILTIN_DISCIPLINES[1]!), code: "cns" })).toBe(true);
  });
});
