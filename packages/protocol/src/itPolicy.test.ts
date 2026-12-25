import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  IT_POLICY_FIELDS,
  ItPolicySchema,
  LOCKED_POLICY,
  POLICY_FEATURE_IDS,
  allowListAllows,
  parseItPolicy,
  policyAllowsAgent,
  policyAllowsAgentTeams,
  policyAllowsTeamsAutoPost,
  policyAllowsTeamsInbound,
  policyAllowsPackUpdates,
  policyAllowsPackAutoApply,
  policyAllowsCatalogEntry,
  policyAllowsCloudAccount,
  policyAllowsCloudFallback,
  policyAllowsLan,
  policyAllowsRemote,
  policyAllowsSchedules,
  policyAllowsTeamPublish,
  policyAllowsTeamSync,
  policyAllowsWebConnector,
  policyManages,
  policyTeamMaxParallel,
  policyUpdateChannels,
} from "./itPolicy.js";
import { capMode } from "./permissions.js";
import { AGENT_TEAM_LIMITS } from "./agentTeams.js";

interface Case {
  name: string;
  text: string;
  locked: boolean;
  updates: "on" | "off" | "stable" | "beta";
}
/** Shared with the Shell's test (apps/desktop/src-tauri/src/policy.rs), so both sides read files the same way. */
const CASES = JSON.parse(readFileSync(new URL("../fixtures/it-policy-cases.json", import.meta.url), "utf8")) as Case[];

describe("IT policy schema", () => {
  it.each(CASES)("$name", (c) => {
    const r = parseItPolicy(c.text);
    expect(!!r.error).toBe(c.locked);
    expect(r.policy.updates ?? "on").toBe(c.updates);
    if (c.locked) expect({ ...r.policy, contact: undefined }).toEqual({ ...LOCKED_POLICY, contact: undefined });
  });

  it("a broken file is locked: everything it can turn off is off and the mode is Read-only", () => {
    const { policy, error } = parseItPolicy("{ broken");
    expect(error).toMatch(/Not valid JSON/);
    expect(policy.maxMode).toBe("read-only");
    expect(policyAllowsRemote(policy) || policyAllowsLan(policy) || policyAllowsCloudFallback(policy)).toBe(false);
    expect(policyAllowsAgent(policy, "codex")).toBe(false);
    expect(policyAllowsAgent(policy, "native")).toBe(true);
    expect(policyAllowsCatalogEntry(policy, "filesystem")).toBe(false);
    expect(policyAllowsCloudAccount(policy, { id: "anthropic", kind: "anthropic" })).toBe(false);
    expect(policyUpdateChannels(policy)).toEqual([]);
  });

  it("keeps a valid contact of a broken file and names the bad field", () => {
    const r = parseItPolicy(JSON.stringify({ contact: "IT, ext. 12", remoteClient: "off" }));
    expect(r.error).toMatch(/remoteClient/);
    expect(r.policy.contact).toBe("IT, ext. 12");
    expect(r.policy.remoteClients).toBe("off");
  });

  it("keeps a valid proxy of a broken file, so the PC still reaches what IT allows", () => {
    const proxy = { mode: "manual", url: "http://proxy.example.com:8080", noProxy: [".corp.example"] };
    const r = parseItPolicy(JSON.stringify({ proxy, cliAcess: "off" }));
    expect(r.error).toMatch(/cliAcess/);
    expect(r.policy.proxy).toEqual(proxy);
    expect(r.policy.cliAccess).toBe("off");
    expect(parseItPolicy(JSON.stringify({ proxy: { mode: "manual" } })).policy.proxy).toBeUndefined();
  });

  it("sign-in app ids (FS12): public ids only; a broken file keeps valid ones, the Microsoft two together or not at all", () => {
    const microsoftClientId = "11111111-2222-3333-4444-555555555555";
    const ids = { microsoftClientId, microsoftTenant: "contoso.com", apsClientId: "AbCd1234_x" };
    expect(parseItPolicy(JSON.stringify(ids))).toEqual({ policy: ids });
    expect(policyManages({ apsClientId: "AbCd1234_x" })).toBe(true);
    const typo = parseItPolicy(JSON.stringify({ ...ids, cliAcess: "off" }));
    expect(typo.error).toMatch(/cliAcess/);
    expect(typo.policy).toEqual({ ...LOCKED_POLICY, ...ids });
    const badTenant = parseItPolicy(JSON.stringify({ ...ids, microsoftTenant: "https://contoso.com" }));
    expect(badTenant.error).toMatch(/microsoftTenant/);
    expect(badTenant.policy).toEqual({ ...LOCKED_POLICY, apsClientId: ids.apsClientId });
    expect(IT_POLICY_FIELDS.filter((f) => /secret|token|password|key/i.test(f))).toEqual([]);
  });

  it("a proxy alone manages the PC", () => {
    expect(policyManages({ proxy: { mode: "system" } })).toBe(true);
  });

  it("allow-lists: absent or on allow all, off none, a list its ids, case-insensitive", () => {
    expect(allowListAllows(undefined, "x")).toBe(true);
    expect(allowListAllows("on", "x")).toBe(true);
    expect(allowListAllows("off", "x")).toBe(false);
    expect(allowListAllows([], "x")).toBe(false);
    expect(allowListAllows(["Codex"], "codex")).toBe(true);
    expect(allowListAllows(["azure"], "srv-1", "azure")).toBe(true);
    expect(allowListAllows(["azure"], undefined)).toBe(false);
  });

  it("remote clients off also turns the LAN listener off; cloud providers off also turns cloud fallback off", () => {
    expect(policyAllowsLan({ remoteClients: "off" })).toBe(false);
    expect(policyAllowsLan({ lanListener: "off" })).toBe(false);
    expect(policyAllowsRemote({ lanListener: "off" })).toBe(true);
    expect(policyAllowsCloudFallback({ cloudProviders: "off" })).toBe(false);
    expect(policyAllowsCloudFallback({ cloudProviders: ["anthropic"] })).toBe(true);
  });

  it("update channels", () => {
    expect(policyUpdateChannels({})).toEqual(["stable", "beta"]);
    expect(policyUpdateChannels({ updates: "stable" })).toEqual(["stable"]);
    expect(policyUpdateChannels({ updates: "off" })).toEqual([]);
  });

  it("managed means some field limits something; contact alone does not", () => {
    expect(policyManages({})).toBe(false);
    expect(policyManages({ contact: "IT", version: 1, updates: "on" })).toBe(false);
    expect(policyManages({ cliAccess: "off" })).toBe(true);
    expect(policyManages({ externalAgents: [] })).toBe(true);
  });

  it("team sync: off, follow only, or a fixed folder; a broken file turns it off", () => {
    expect(policyAllowsTeamSync({}) && policyAllowsTeamPublish({})).toBe(true);
    expect(policyAllowsTeamSync({ teamSync: "follow" })).toBe(true);
    expect(policyAllowsTeamPublish({ teamSync: "follow" })).toBe(false);
    expect(policyAllowsTeamSync({ teamSync: "off" })).toBe(false);
    expect(policyAllowsTeamSync(parseItPolicy("{").policy)).toBe(false);
    expect(parseItPolicy(JSON.stringify({ teamFolder: "\\\\srv\\bim\\team" })).policy.teamFolder).toBe("\\\\srv\\bim\\team");
    expect(parseItPolicy(JSON.stringify({ teamFolder: "  " })).error).toMatch(/teamFolder/);
    expect(policyManages({ teamFolder: "X:\\team" })).toBe(true);
  });

  it("pack updates (BK20): on, off or auto; a feed pin is text; locked policy has updates off", () => {
    expect(parseItPolicy(JSON.stringify({ packUpdates: "auto", packFeed: "https://packs.example.com/feed.json" })).error).toBeUndefined();
    expect(parseItPolicy(JSON.stringify({ packUpdates: "stable" })).error).toBeDefined();
    expect(LOCKED_POLICY.packUpdates).toBe("off");
    expect(policyAllowsPackUpdates({})).toBe(true);
    expect(policyAllowsPackAutoApply({})).toBe(false);
    expect(policyAllowsPackAutoApply({ packUpdates: "auto" })).toBe(true);
    expect(policyAllowsPackUpdates({ packUpdates: "off" })).toBe(false);
  });

  it("local model (LM03, LM17): on or off, a pack allow list, Internet or share only; the locked policy has it off", async () => {
    const { policyAllowsLocalModel, policyAllowsModelPack, policyAllowsPackDownload } = await import("./itPolicy.js");
    expect(parseItPolicy(JSON.stringify({ localModel: "off", modelPacks: ["starter"], modelPackSource: "share" })).error).toBeUndefined();
    expect(parseItPolicy(JSON.stringify({ modelPackSource: "usb" })).error).toBeDefined();
    expect(policyAllowsLocalModel({})).toBe(true);
    expect(policyAllowsModelPack({ modelPacks: ["starter"] }, "starter")).toBe(true);
    expect(policyAllowsModelPack({ modelPacks: ["starter"] }, "pro")).toBe(false);
    expect(policyAllowsModelPack({ localModel: "off" }, "starter")).toBe(false);
    expect(policyAllowsPackDownload({ modelPackSource: "share" })).toBe(false);
    expect(policyAllowsPackDownload({})).toBe(true);
    expect(policyAllowsLocalModel(LOCKED_POLICY)).toBe(false);
    expect(policyAllowsPackDownload(LOCKED_POLICY)).toBe(false);
  });

  it("web connector: on or off; any other value locks the file; the locked policy has it off; remote clients off does not touch it", () => {
    expect(parseItPolicy(JSON.stringify({ webConnector: "off" })).policy.webConnector).toBe("off");
    expect(parseItPolicy(JSON.stringify({ webConnector: "on" })).policy.webConnector).toBe("on");
    const bad = parseItPolicy(JSON.stringify({ webConnector: true }));
    expect(bad.error).toMatch(/webConnector/);
    expect(bad.policy.webConnector).toBe("off");
    expect(LOCKED_POLICY.webConnector).toBe("off");
    expect(policyAllowsWebConnector({})).toBe(true);
    expect(policyAllowsWebConnector({ webConnector: "on" })).toBe(true);
    expect(policyAllowsWebConnector({ webConnector: "off" })).toBe(false);
    expect(policyAllowsWebConnector(LOCKED_POLICY)).toBe(false);
    expect(policyAllowsWebConnector({ remoteClients: "off" })).toBe(true);
    expect(policyManages({ webConnector: "off" })).toBe(true);
  });

  it("knows every documented field", () => {
    expect([...IT_POLICY_FIELDS].sort()).toEqual(Object.keys(ItPolicySchema.shape).sort());
    expect(IT_POLICY_FIELDS).toEqual(["version", "contact", "maxMode", "autoApprove", "remoteClients", "lanListener", "externalAgents", "cliAccess", "extensions", "userTools", "codeMode", "mcpCatalog", "cloudProviders", "cloudFallback", "updates", "a2aPublish", "webConnector", "schedules", "proxy", "teamSync", "teamFolder", "teamsPosts", "teamsAutoPost", "teamsInbound", "agentTeams", "agentTeamMaxParallel", "packUpdates", "packFeed", "assistant", "assistantSources", "assistantCloud", "assistantPush", "localModel", "modelPacks", "modelPackSource", "desktopControl", "microsoftClientId", "microsoftTenant", "apsClientId", "features"]);
  });

  it("features (FT10): off limits, on alone does not; the locked policy turns every one off", () => {
    expect(parseItPolicy(JSON.stringify({ features: { batch: "off" } })).policy.features).toEqual({ batch: "off" });
    expect(parseItPolicy(JSON.stringify({ features: { bacth: "off" } })).error).toMatch(/features/);
    expect(policyManages({ features: { batch: "off" } })).toBe(true);
    expect(policyManages({ features: { batch: "on" } })).toBe(false);
    expect(LOCKED_POLICY.features).toEqual(Object.fromEntries(POLICY_FEATURE_IDS.map((id) => [id, "off"])));
  });

  it("agent teams: on unless the policy says off; a broken file turns them off; the parallel cap is a whole number 1 to 6", () => {
    expect(policyAllowsTeamsAutoPost({})).toBe(true); // the schedule's and project's own switches are off by default
    expect(policyAllowsTeamsAutoPost({ teamsAutoPost: "on" })).toBe(true);
    expect(policyAllowsTeamsAutoPost({ teamsAutoPost: "off" })).toBe(false);
    expect(policyAllowsTeamsAutoPost({ teamsAutoPost: "on", teamsPosts: "off" })).toBe(false);
    expect(policyAllowsTeamsAutoPost(parseItPolicy("{").policy)).toBe(false);
    expect(parseItPolicy(JSON.stringify({ teamsAutoPost: "sometimes" })).error).toMatch(/teamsAutoPost/);
    // Questions from Teams (TM05): the project's saved key is its own opt-in; the policy can only say no.
    expect(policyAllowsTeamsInbound({})).toBe(true);
    expect(policyAllowsTeamsInbound({ teamsInbound: "off" })).toBe(false);
    expect(policyAllowsTeamsInbound({ teamsInbound: "on", teamsPosts: "off" })).toBe(false);
    expect(policyAllowsTeamsInbound(parseItPolicy("{").policy)).toBe(false);
    expect(policyAllowsAgentTeams({})).toBe(true);
    expect(policyAllowsAgentTeams({ agentTeams: "on" })).toBe(true);
    expect(policyAllowsAgentTeams(parseItPolicy(JSON.stringify({ agentTeams: "off" })).policy)).toBe(false);
    expect(policyAllowsAgentTeams(parseItPolicy("{").policy)).toBe(false);
    expect(LOCKED_POLICY.agentTeams).toBe("off");
    expect(policyManages({ agentTeams: "off" })).toBe(true);
    expect(policyManages({ agentTeams: "on" })).toBe(false);
    expect(parseItPolicy(JSON.stringify({ agentTeams: "sometimes" })).error).toMatch(/agentTeams/);
    expect(parseItPolicy(JSON.stringify({ agentTeamMaxParallel: 3 })).policy.agentTeamMaxParallel).toBe(3);
    for (const bad of [0, 7, 2.5, "3"]) expect(parseItPolicy(JSON.stringify({ agentTeamMaxParallel: bad })).error, String(bad)).toMatch(/agentTeamMaxParallel/);
    expect(policyManages({ agentTeamMaxParallel: 6 })).toBe(true);
    // The cap: the team's own setting, never above the policy, never under 1.
    expect(policyTeamMaxParallel({}, 4)).toBe(4);
    expect(policyTeamMaxParallel({ agentTeamMaxParallel: 2 }, 4)).toBe(2);
    expect(policyTeamMaxParallel({ agentTeamMaxParallel: 6 }, 3)).toBe(3);
    expect(policyTeamMaxParallel({ agentTeamMaxParallel: 1 }, 6)).toBe(1);
    // The policy's upper bound is the team limit.
    expect(ItPolicySchema.shape.agentTeamMaxParallel.safeParse(AGENT_TEAM_LIMITS.maxParallelMax).success).toBe(true);
    expect(ItPolicySchema.shape.agentTeamMaxParallel.safeParse(AGENT_TEAM_LIMITS.maxParallelMax + 1).success).toBe(false);
  });

  it("schedules: on unless the policy says off; a broken file turns them off", () => {
    expect(policyAllowsSchedules({})).toBe(true);
    expect(policyAllowsSchedules({ schedules: "on" })).toBe(true);
    expect(policyAllowsSchedules(parseItPolicy(JSON.stringify({ schedules: "off" })).policy)).toBe(false);
    expect(policyManages({ schedules: "off" })).toBe(true);
    expect(parseItPolicy(JSON.stringify({ schedules: "sometimes" })).error).toMatch(/schedules/);
    expect(policyAllowsSchedules(parseItPolicy("{").policy)).toBe(false);
  });

  it("reads the old Auto-approve ids as auto and keeps ask / read-only as strict levels; autoApprove off caps at Accept edits; a broken file turns it off", () => {
    expect(parseItPolicy(JSON.stringify({ maxMode: "auto-writes" })).policy.maxMode).toBe("auto");
    expect(parseItPolicy(JSON.stringify({ maxMode: "auto-approve" })).policy.maxMode).toBe("auto");
    // A policy never gets looser: its old "ask" and "read-only" stay those levels (a user's do not).
    expect(parseItPolicy(JSON.stringify({ maxMode: "ask" })).policy.maxMode).toBe("ask");
    expect(parseItPolicy(JSON.stringify({ maxMode: "read-only" })).policy.maxMode).toBe("read-only");
    expect(parseItPolicy(JSON.stringify({ maxMode: "accept-edits" })).policy.maxMode).toBe("accept-edits");
    expect(parseItPolicy(JSON.stringify({ maxMode: "auto" })).policy.maxMode).toBe("auto");
    expect(parseItPolicy(JSON.stringify({ maxMode: "sometimes" })).error).toMatch(/maxMode/);
    const off = parseItPolicy(JSON.stringify({ autoApprove: "off" })).policy;
    expect(off.autoApprove).toBe("off");
    expect(policyManages(off)).toBe(true);
    expect(capMode("auto", { autoApprove: off.autoApprove })).toBe("accept-edits");
    expect(capMode("accept-edits", { autoApprove: "off" })).toBe("accept-edits");
    expect(capMode("auto", { autoApprove: "on" })).toBe("auto");
    expect(capMode("read-only", { autoApprove: "off" })).toBe("read-only");
    expect(capMode("auto", { maxMode: "auto", autoApprove: "off" })).toBe("accept-edits");
    expect(capMode("auto", { maxMode: "ask", autoApprove: "off" })).toBe("ask");
    expect(LOCKED_POLICY.autoApprove).toBe("off");
  });
});

describe("project assistant fields (BA15)", () => {
  it("a missing field allows; off and the locked policy turn it off; a list allows only those sources", async () => {
    const m = await import("./itPolicy.js");
    expect(m.policyAllowsAssistant({})).toBe(true);
    expect(m.policyAllowsAssistantSource({}, "outlook")).toBe(true);
    expect(m.policyAllowsAssistant({ assistant: "off" })).toBe(false);
    expect(m.policyAllowsAssistantSource({ assistant: "off" }, "folder")).toBe(false);
    expect(m.policyAllowsAssistantSource({ assistantSources: ["folder", "issue"] }, "folder")).toBe(true);
    expect(m.policyAllowsAssistantSource({ assistantSources: ["folder", "issue"] }, "outlook")).toBe(false);
    expect(m.policyAllowsAssistantCloud({ assistantCloud: "off" })).toBe(false);
    expect(m.policyAllowsAssistantPush({ assistantPush: "off" })).toBe(false);
    for (const f of [m.policyAllowsAssistant, m.policyAllowsAssistantCloud, m.policyAllowsAssistantPush]) expect(f(m.LOCKED_POLICY)).toBe(false);
    const parsed = m.parseItPolicy(JSON.stringify({ assistant: "off", assistantSources: ["outlook"], assistantCloud: "on", assistantPush: "off" }));
    expect(parsed.error).toBeUndefined();
    expect(parsed.policy).toMatchObject({ assistant: "off", assistantSources: ["outlook"], assistantCloud: "on", assistantPush: "off" });
  });
});
