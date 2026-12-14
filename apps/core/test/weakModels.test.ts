import {
  alwaysAsks, callerOfActor, decidePermission, DEFAULT_PERMISSION_SETTINGS, parseWeakModelSetting, WEAK_MODEL_NOTE, weakModelReason, weakModelWrite,
  type PermissionCall, type PermissionRule, type PermissionSettings, type RouteScore,
} from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { parseSettings } from "../src/tools/permissions.js";

// Question 29 (owner, 2026-12-11): a write from a model below the eval threshold always previews and asks,
// also in Auto and Accept edits. The threshold is the user's; no setting means off.
const score = (accuracy: number, target: RouteScore["target"], tag: RouteScore["tag"] = "revit", cases = 10): RouteScore =>
  ({ target, tag, accuracy, cases, avgMs: 0, tokensPerCase: 0, errors: 0 });
const qwen = { kind: "native", accountId: "ollama", model: "qwen2.5:7b" } as const;
const SETTING = { minAccuracy: 0.8, tag: "revit", unmeasured: "trust" } as const;

describe("weak model: the setting", () => {
  it("is off unless a share from 0 to 1 is stored", () => {
    expect(parseWeakModelSetting(undefined)).toBeUndefined();
    expect(parseWeakModelSetting({ minAccuracy: 0 })).toBeUndefined();
    expect(parseWeakModelSetting({ minAccuracy: 80 })).toBeUndefined();
    expect(parseWeakModelSetting({ minAccuracy: "0.8" })).toBeUndefined();
    expect(parseWeakModelSetting({ minAccuracy: 0.8 })).toEqual({ minAccuracy: 0.8, tag: "revit", unmeasured: "trust" });
    expect(parseWeakModelSetting({ minAccuracy: 0.5, tag: "sheets", unmeasured: "ask" })).toEqual({ minAccuracy: 0.5, tag: "sheets", unmeasured: "ask" });
    expect(parseWeakModelSetting({ minAccuracy: 0.5, tag: "nope" })?.tag).toBe("revit");
  });

  it("is kept in permissions.json, and a file without it stays off", () => {
    expect(parseSettings({ version: 1, mode: "ask", rules: [] }).settings.weakModels).toBeUndefined();
    expect(parseSettings({ version: 1, mode: "ask", rules: [], weakModels: { minAccuracy: 0.7 } }).settings.weakModels).toEqual({ minAccuracy: 0.7, tag: "revit", unmeasured: "trust" });
  });
});

describe("weak model: who scored what", () => {
  it("reads the caller from the actor (a model id may hold colons)", () => {
    expect(callerOfActor({ kind: "model", id: "ollama:qwen2.5:7b" })).toEqual({ accountId: "ollama", model: "qwen2.5:7b" });
    expect(callerOfActor({ kind: "agent", id: "codex", label: "Codex" })).toEqual({ agentId: "codex", label: "Codex" });
    expect(callerOfActor({ kind: "model", id: "auto" })).toBeUndefined();
    expect(callerOfActor({ kind: "user", id: "me" })).toBeUndefined();
  });

  it("is weak below the threshold on the setting's tag, and the lowest row counts", () => {
    const who = { accountId: "ollama", model: "qwen2.5:7b" };
    expect(weakModelReason([score(0.6, qwen)], who, SETTING)).toMatch(/60%.*revit.*80%/);
    expect(weakModelReason([score(0.9, qwen)], who, SETTING)).toBeUndefined();
    expect(weakModelReason([score(0.8, qwen)], who, SETTING)).toBeUndefined();
    expect(weakModelReason([score(0.9, qwen), score(0.5, qwen)], who, SETTING)).toMatch(/50%/);
    // Another tag, another model, another account, or no cases do not count.
    expect(weakModelReason([score(0.1, qwen, "naming")], who, SETTING)).toBeUndefined();
    expect(weakModelReason([score(0.1, { ...qwen, model: "llama3" })], who, SETTING)).toBeUndefined();
    expect(weakModelReason([score(0.1, { ...qwen, accountId: "lmstudio" })], who, SETTING)).toBeUndefined();
    expect(weakModelReason([score(0.1, qwen, "revit", 0)], who, SETTING)).toBeUndefined();
    // An external agent by its id.
    expect(weakModelReason([score(0.3, { kind: "agent", agentId: "codex" })], { agentId: "codex" }, SETTING)).toMatch(/30%/);
  });

  it("off, or no caller, is never weak; no score is weak only when unmeasured is ask", () => {
    const who = { accountId: "ollama", model: "qwen2.5:7b" };
    expect(weakModelReason([score(0.1, qwen)], who, undefined)).toBeUndefined();
    expect(weakModelReason([score(0.1, qwen)], undefined, SETTING)).toBeUndefined();
    expect(weakModelReason([], who, SETTING)).toBeUndefined();
    expect(weakModelReason([], who, { ...SETTING, unmeasured: "ask" })).toMatch(/no score/);
  });
});

describe("weak model: the decision", () => {
  const WEAK = "qwen2.5:7b scored 60% on the revit eval cases, below the 80% set in Settings";
  const base: PermissionCall = { toolId: "files__write", server: "files", name: "write", risk: "write", args: { path: "docs/a.md" }, conversationId: "c1", projectId: "p1", inProject: true, undoable: true };
  const AUTO: PermissionSettings = { ...DEFAULT_PERMISSION_SETTINGS, mode: "auto" };
  const EDITS: PermissionSettings = { ...DEFAULT_PERMISSION_SETTINGS, mode: "accept-edits" };
  /** Ask and Read-only are levels only the IT policy sets. */
  const ASK = { maxMode: "ask" as const };
  const rule = (r: Partial<PermissionRule> & Pick<PermissionRule, "effect" | "scope">): PermissionRule => ({ id: "r1", source: "user", createdAt: "2026-12-01T00:00:00Z", ...r });

  it("only writes count: reads and Hub tools are not weak writes", () => {
    expect(weakModelWrite({ ...base, weakModel: WEAK })).toBe(WEAK);
    expect(weakModelWrite({ ...base, risk: "read", weakModel: WEAK })).toBeUndefined();
    expect(weakModelWrite({ ...base, selfApproval: true, weakModel: WEAK })).toBeUndefined();
    expect(weakModelWrite(base)).toBeUndefined();
    expect(alwaysAsks({ ...base, weakModel: WEAK })).toBe(WEAK);
  });

  it("Auto: a weak write asks, a read runs, a staged write only proposes", () => {
    const v = decidePermission({ ...base, weakModel: WEAK }, AUTO);
    expect(v.decision).toBe("ask");
    expect(v.auto).toBeFalsy();
    expect(v.reason).toContain(WEAK_MODEL_NOTE);
    expect(decidePermission({ ...base, risk: "read", weakModel: WEAK }, AUTO).decision).toBe("allow");
    const staged = decidePermission({ ...base, staged: true, weakModel: WEAK }, AUTO);
    expect(staged.decision).toBe("allow");
    expect(staged.auto).toBeFalsy();
    // Without the mark the same write runs through Auto.
    expect(decidePermission(base, AUTO)).toMatchObject({ decision: "allow", auto: true });
  });

  it("Accept edits: a weak write asks, though the same write without the mark is an edit that runs", () => {
    const v = decidePermission({ ...base, weakModel: WEAK }, EDITS);
    expect(v.decision).toBe("ask");
    expect(v.auto).toBeFalsy();
    expect(v.reason).toContain(WEAK);
    expect(decidePermission({ ...base, risk: "read", weakModel: WEAK }, EDITS).decision).toBe("allow");
    expect(decidePermission(base, EDITS)).toMatchObject({ decision: "allow", auto: true });
  });

  it("no allow rule approves a weak write, in Ask, Accept edits or Auto; a deny rule still denies", () => {
    const allow: PermissionSettings = { ...DEFAULT_PERMISSION_SETTINGS, rules: [rule({ effect: "allow", scope: "global", tool: "files__write" })] };
    expect(decidePermission(base, allow, ASK).decision).toBe("allow");
    expect(decidePermission({ ...base, weakModel: WEAK }, allow, ASK)).toMatchObject({ decision: "ask", source: "guard" });
    expect(decidePermission({ ...base, weakModel: WEAK }, { ...allow, mode: "accept-edits" })).toMatchObject({ decision: "ask", source: "guard" });
    expect(decidePermission({ ...base, weakModel: WEAK }, { ...allow, mode: "auto" }).decision).toBe("ask");
    const deny: PermissionSettings = { ...DEFAULT_PERMISSION_SETTINGS, rules: [rule({ effect: "deny", scope: "global", tool: "files__write" })] };
    expect(decidePermission({ ...base, weakModel: WEAK }, deny, ASK).decision).toBe("deny");
    expect(decidePermission({ ...base, weakModel: WEAK }, { ...deny, mode: "accept-edits" }).decision).toBe("deny");
    expect(decidePermission({ ...base, weakModel: WEAK }, { ...deny, mode: "auto" }).decision).toBe("deny");
  });

  it("Read-only (an IT policy cap) still denies the write", () => {
    expect(decidePermission({ ...base, weakModel: WEAK }, DEFAULT_PERMISSION_SETTINGS, { maxMode: "read-only" }).decision).toBe("deny");
  });
});
