import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RequestSchemas } from "./api.js";
import {
  FEATURE_IDS, FEATURE_OFF_MESSAGE, FEATURE_SOURCE_FAMILIES, FEATURES, featureById, featureOffMessage, featureOfMethod, featureRefusing, isFeatureId, NEVER_OFF_GROUPS, resolveFeature,
  type FeatureContext, type FeatureId,
} from "./features.js";
import { IT_POLICY_FIELDS, LOCKED_POLICY, POLICY_FEATURE_IDS, POLICY_OFF_MESSAGE, type ItPolicy } from "./itPolicy.js";

const METHODS = Object.keys(RequestSchemas);
const everyOn = Object.fromEntries(FEATURE_IDS.map((id) => [id, true])) as Record<FeatureId, boolean>;
const ctx = (c: Partial<FeatureContext> = {}): FeatureContext => ({ policy: {}, user: everyOn, ...c });
const hits = (pattern: string, m: string) => (pattern.endsWith(".") ? m.startsWith(pattern) : m === pattern);

/** The smallest policy that turns a feature off by its own field. */
const POLICY_OFF: Partial<Record<FeatureId, ItPolicy>> = {
  assistant: { assistant: "off" }, "assistant.push": { assistantPush: "off" }, schedules: { schedules: "off" }, agentTeams: { agentTeams: "off" }, externalAgents: { externalAgents: "off" },
  desktopControl: { desktopControl: "off" }, userTools: { userTools: "off" }, codeMode: { codeMode: "off" }, webConnector: { webConnector: "off" }, phones: { remoteClients: "off" },
  teamSync: { teamSync: "off" }, teamsPosts: { teamsPosts: "off" }, cli: { cliAccess: "off" }, localModel: { localModel: "off" },
  ...Object.fromEntries(FEATURE_SOURCE_FAMILIES.map((f) => [`assistant.source.${f}`, { assistantSources: FEATURE_SOURCE_FAMILIES.filter((x) => x !== f) }])),
  ...Object.fromEntries(POLICY_FEATURE_IDS.map((id) => [id, { features: { [id]: "off" } }])),
};

describe("the feature list", () => {
  it("has the ids of the plan, once each, with today's defaults", () => {
    expect(new Set(FEATURE_IDS).size).toBe(FEATURE_IDS.length);
    expect(FEATURES.filter((f) => f.group !== "sources").map((f) => `${f.id} ${f.defaultOn ? "on" : "off"}`)).toEqual([
      "assistant on", "assistant.brief on", "assistant.calendar on", "assistant.team on", "assistant.week on", "assistant.quickAdd on", "assistant.helpers on", "assistant.ask on",
      "assistant.updates on", "assistant.closeAtSource on", "assistant.chatTasks on", "assistant.replyDraft on", "assistant.inboxCards on", "assistant.phoneToday on", "assistant.push off",
      "schedules on", "learning off", "batch on",
      "agentTeams on", "externalAgents on", "desktopControl off", "userTools on", "codeMode on",
      "webConnector off", "phones off", "teamSync off", "teamsPosts on", "cli off",
      "localModel on", "knowledgePacks on", "artifacts on", "artifactScripts off",
      "a2a off", "groupChat off", "router off", "vectorMap off",
    ]);
    expect(FEATURES.filter((f) => f.group === "sources").map((f) => [f.id, f.defaultOn, f.needs])).toEqual(FEATURE_SOURCE_FAMILIES.map((x) => [`assistant.source.${x}`, true, "assistant"]));
  });

  it("parents exist and have no parent of their own", () => {
    for (const f of FEATURES) if (f.needs) expect([isFeatureId(f.needs), featureById(f.needs).needs], f.id).toEqual([true, undefined]);
  });

  it("a Viewer may not have the features of QFT1", () => {
    expect(FEATURES.filter((f) => f.minRole).map((f) => [f.id, f.minRole])).toEqual(["agentTeams", "externalAgents", "desktopControl", "userTools", "webConnector", "teamSync"].map((id) => [id, "member"]));
  });

  it("every method pattern names a method, and what stays on belongs to the feature", () => {
    for (const f of FEATURES) {
      for (const p of [...f.methods, ...f.staysOn]) expect(METHODS.some((m) => hits(p, m) && featureOfMethod(m) === f.id), `${f.id}: ${p}`).toBe(true);
    }
  });
});

describe("every RPC method is a feature's or never off", () => {
  it("no method is forgotten", () => {
    expect(METHODS.filter((m) => !featureOfMethod(m) && !NEVER_OFF_GROUPS.includes(m.split(".")[0]!))).toEqual([]);
  });
  it("the never-off list has no group that is gone, and none that a feature owns whole", () => {
    for (const g of NEVER_OFF_GROUPS) {
      expect(METHODS.some((m) => m.startsWith(`${g}.`)), g).toBe(true);
      expect(FEATURES.filter((f) => f.methods.includes(`${g}.`)).map((f) => f.id), g).toEqual([]);
    }
  });
  it("the switches, the policy and the permissions can never be turned off", () => {
    for (const m of ["features.get", "features.set", "policy.get", "permissions.get", "permission.respond", "audit.list", "guards.set", "chat.send"]) expect(featureOfMethod(m), m).toBeUndefined();
  });
  it("a part's method is the part's, not its parent's", () => {
    expect(["assistant.cards", "assistant.team", "assistant.week.set", "assistant.phone.act", "assistant.outlook.chats", "assistant.outlook.set", "knowledge.probe", "knowledge.search", "agents.install", "agents.list"].map(featureOfMethod)).toEqual([
      "assistant", "assistant.team", "assistant.week", "assistant.phoneToday", "assistant.source.teams", "assistant", "vectorMap", undefined, "externalAgents", undefined,
    ]);
  });
});

describe("resolveFeature: policy > role > parent > project > user > default", () => {
  describe.each(FEATURES.map((f) => [f.id, f] as const))("%s", (id, f) => {
    it("nothing decided: the default; the user decides when nothing locks it", () => {
      expect(resolveFeature(id, { policy: {} })).toEqual({ on: f.defaultOn });
      expect(resolveFeature(id, ctx())).toEqual({ on: true });
      expect(resolveFeature(id, ctx({ user: { ...everyOn, [id]: false } }))).toEqual({ on: false });
    });

    it("the policy wins over everything and names the contact", () => {
      const off = POLICY_OFF[id];
      // Every feature has a policy switch: its own field, or `features` (FT10).
      expect(off).toBeDefined();
      expect(!!f.policy).toBe(!(POLICY_FEATURE_IDS as readonly string[]).includes(id));
      if (!off) return;
      expect(resolveFeature(id, ctx({ policy: { ...off, contact: "IT, ext. 1" }, role: "viewer", team: [id], project: [id] }))).toEqual({ on: false, lockedBy: "policy", contact: "IT, ext. 1" });
      expect(resolveFeature(id, ctx({ policy: off, role: "owner" }))).toEqual({ on: false, lockedBy: "policy" });
      expect(resolveFeature(id, ctx({ policy: LOCKED_POLICY })).lockedBy).toBe("policy");
    });

    it("the role, then the Owner's team list", () => {
      expect(resolveFeature(id, ctx({ role: "viewer" }))).toEqual(f.minRole ? { on: false, lockedBy: "role", minRole: f.minRole } : { on: true });
      for (const role of ["member", "lead", "owner"] as const) expect(resolveFeature(id, ctx({ role })), role).toEqual({ on: true });
      expect(resolveFeature(id, ctx({ role: "owner", team: [id], project: [id] }))).toEqual({ on: false, lockedBy: "role" });
    });

    it("the parent, before the project", () => {
      if (!f.needs) return;
      expect(resolveFeature(id, ctx({ user: { ...everyOn, [f.needs]: false }, project: [id] }))).toEqual({ on: false, lockedBy: "parent" });
      expect(resolveFeature(id, ctx({ team: [f.needs] }))).toEqual({ on: false, lockedBy: "parent" });
      expect(resolveFeature(id, ctx({ project: [f.needs] }))).toEqual({ on: false, lockedBy: "parent" });
    });

    it("the project narrows only what may be turned off for one project", () => {
      expect(resolveFeature(id, ctx({ project: [id] }))).toEqual(f.projectScoped ? { on: false, lockedBy: "project" } : { on: true });
    });
  });

  it("no layer turns on what the user turned off, and unknown ids do nothing", () => {
    expect(resolveFeature("schedules", { policy: { schedules: "on" }, role: "owner", team: ["nope"], project: ["nope"], user: { schedules: false } })).toEqual({ on: false });
  });

  it("external agents: a list keeps the switch free, an empty list locks it", () => {
    expect(resolveFeature("externalAgents", { policy: { externalAgents: ["codex"] } }).on).toBe(true);
    expect(resolveFeature("externalAgents", { policy: { externalAgents: [] } }).lockedBy).toBe("policy");
  });
});

describe("IT policy for every feature (FT10)", () => {
  /** The field of each feature that has one; all others are a key of `features`. */
  const FIELD: Partial<Record<FeatureId, string>> = {
    assistant: "assistant", "assistant.push": "assistantPush", schedules: "schedules", agentTeams: "agentTeams", externalAgents: "externalAgents", desktopControl: "desktopControl",
    userTools: "userTools", codeMode: "codeMode", webConnector: "webConnector", phones: "remoteClients", teamSync: "teamSync", teamsPosts: "teamsPosts", cli: "cliAccess", localModel: "localModel",
    ...Object.fromEntries(FEATURE_SOURCE_FAMILIES.map((f) => [`assistant.source.${f}`, "assistantSources"])),
  };
  const fieldOf = (id: FeatureId) => FIELD[id] ?? `features.${id}`;

  it("every id is a policy field or in `features`, never both", () => {
    expect([...Object.keys(FIELD), ...POLICY_FEATURE_IDS].sort()).toEqual([...FEATURE_IDS].sort());
    for (const field of Object.values(FIELD)) expect(IT_POLICY_FIELDS).toContain(field);
  });

  it("the IT guide's table is the registry", () => {
    const doc = readFileSync(new URL("../../../docs/it-deployment.md", import.meta.url), "utf8");
    const table = doc.split("### Features\n")[1]!.split("\n### ")[0]!;
    const rows = [...table.matchAll(/^\| `([^`]+)` \| `([^`]+)` \|$/gm)].map((m) => [m[1], m[2]]);
    expect(rows).toEqual(FEATURE_IDS.map((id) => [id, fieldOf(id)]));
  });

  it("learning under a policy keeps only reading its settings", () => {
    const c = ctx({ policy: { features: { learning: "off" } } });
    const refused = (m: string) => featureRefusing(m, (id) => resolveFeature(id, c))?.id;
    expect(refused("learning.settings")).toBeUndefined();
    for (const m of METHODS.filter((x) => featureOfMethod(x) === "learning" && x !== "learning.settings")) expect(refused(m), m).toBe("learning");
  });
});

describe("featureRefusing", () => {
  const refusing = (m: string, c: FeatureContext) => featureRefusing(m, (id) => resolveFeature(id, c))?.id;
  const off = (id: FeatureId) => ctx({ user: { ...everyOn, [id]: false } });

  it("off: every method of a feature is refused except what stays on; on: none is", () => {
    for (const m of METHODS) expect(refusing(m, ctx()), m).toBeUndefined();
    for (const f of FEATURES) {
      for (const m of METHODS.filter((x) => featureOfMethod(x) === f.id)) expect(refusing(m, off(f.id)), m).toBe(f.staysOn.some((p) => hits(p, m)) ? undefined : f.id);
    }
  });

  it("the assistant off refuses its parts too, even what a part keeps on; its settings and Delete answer", () => {
    for (const m of ["assistant.cards", "assistant.card", "assistant.zoneMap", "assistant.brief.get", "assistant.push.key", "assistant.outlook.chats", "assistant.phone.today"]) expect(refusing(m, off("assistant")), m).toBe("assistant");
    for (const m of ["assistant.settings.get", "assistant.settings.set", "assistant.sources", "assistant.sources.forget"]) expect(refusing(m, off("assistant")), m).toBeUndefined();
  });

  it("what is off by default and has its own setting can be set up while it is off", () => {
    for (const m of ["webConnector.setAddress", "webConnector.setEnabled", "desktop.set", "team.set", "learning.setSettings", "devices.pairStart", "cli.addToPath", "assistant.push.subscribe"]) expect(refusing(m, { policy: {} }), m).toBeUndefined();
  });
});

describe("messages and RPC params", () => {
  it("says who turned it off", () => {
    expect(featureOffMessage({ on: false })).toBe(FEATURE_OFF_MESSAGE);
    expect(featureOffMessage({ on: false, lockedBy: "policy" })).toBe(POLICY_OFF_MESSAGE);
    expect(featureOffMessage({ on: false, lockedBy: "role", minRole: "member" })).toBe("Member only");
    expect(featureOffMessage({ on: false, lockedBy: "role" })).toBe("Turned off for the team by its Owner.");
    expect(featureOffMessage({ on: false, lockedBy: "project" })).toBe("Turned off for this project.");
  });
  it("features.set takes a known id and a boolean", () => {
    const set = RequestSchemas["features.set"];
    expect(set.safeParse({ id: "schedules", on: false }).success).toBe(true);
    expect(set.safeParse({ id: "nope", on: false }).success).toBe(false);
    expect(set.safeParse({ id: "schedules" }).success).toBe(false);
    expect(RequestSchemas["features.get"].safeParse({}).success).toBe(true);
  });
});
