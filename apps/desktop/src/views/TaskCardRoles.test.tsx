import type { AssistantTaskCard, PersonRole } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { publishRoles } from "../core/roles";
import { CoreContext } from "../core/useCore";
import { DEMO_ROLES } from "../demo/roles";
import { todayDemo } from "../demo/today";
import { setLanguagePref } from "../i18n";
import { TaskCard } from "./TaskCard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const task = todayDemo(new Date(2026, 11, 15, 10, 0, 0)).cards.find((c) => c.kind === "task") as AssistantTaskCard;
const noop = () => {};
const actions = { open: noop, start: noop, act: noop, read: noop, snooze: noop, assign: noop, people: [] };

/** The card for a role; `inForce: false` is a team without a roles file. */
function show(role: PersonRole, inForce = true) {
  const core = { call: async () => ({ ...DEMO_ROLES, role, inForce }) } as unknown as CoreClient;
  publishRoles(core, { ...DEMO_ROLES, role, inForce });
  let r!: TestRenderer.ReactTestRenderer;
  act(() => { r = TestRenderer.create(<CoreContext.Provider value={core}><TaskCard card={{ ...task, state: "proposed" }} today="2026-12-15" actions={actions} /></CoreContext.Provider>); });
  const off = r.root.findAll((n) => n.type === "button" && !!n.props.disabled).map((b) => b.props.title as string);
  return { off, text: JSON.stringify(r.toJSON()) };
}

afterEach(async () => void (await setLanguagePref("en")));

describe("a task card and the role (FT12)", () => {
  it("a Lead, and anyone without a roles file, has every button and no lock", () => {
    for (const s of [show("lead"), show("owner"), show("viewer", false)]) {
      expect(s.off).toEqual([]);
      expect(s.text).not.toContain("codicon-lock");
    }
  });

  it("a Member works on the card; Assign is locked with two words, in both languages", async () => {
    const s = show("member");
    expect(s.off).toEqual(["Assign"]);
    expect(s.text).toContain("codicon-lock");
    expect(s.text).toContain("Lead only");
    await setLanguagePref("vi");
    expect(show("member").text).toContain("Chỉ trưởng nhóm");
  });

  it("a Viewer opens the card and nothing more, with one lock", () => {
    const s = show("viewer");
    expect(s.off).toHaveLength(5);
    expect(s.off).not.toContain("Open");
    expect(s.text.match(/codicon-lock/g)).toHaveLength(1);
    expect(s.text).toContain("Member only");
  });
});
