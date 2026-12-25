/**
 * Read / Propose / Apply (roadmap/aj-roles.md AJ.6, RL08): the highest word a connector may have.
 * The ceiling is the permission cap the Core enforces (`permissions.get`): the IT policy, already
 * narrowed by the team role (capByRole). A connector that can only read stays Read.
 */
import { useContext, useEffect, useState } from "react";
import { policyMaxMode, type PermissionPolicy, type ToolInfo, type WebMode } from "@t3lab/protocol";
import type { CoreClient } from "./client";
import { useTeamRoles } from "./roles";
import { CoreContext } from "./useCore";

export type AccessWord = "read" | "propose" | "apply";

export function ceilingOf(policy: PermissionPolicy): AccessWord {
  const max = policyMaxMode(policy);
  return max === "read-only" ? "read" : max === "ask" ? "propose" : "apply";
}

/** `readOnly`: it has only tools that read. `asks`: every tool of it asks first (an untrusted server). */
export function connectorWord(ceiling: AccessWord, c: { readOnly?: boolean | undefined; asks?: boolean | undefined }): AccessWord {
  if (c.readOnly || ceiling === "read") return "read";
  return c.asks ? "propose" : ceiling;
}

/** True when the tools are known and every one only reads. Not known: false. */
export const onlyReads = (tools: readonly Pick<ToolInfo, "risk">[]): boolean => tools.length > 0 && tools.every((x) => x.risk === "read");

/** A web chat never applies: in Ask it stages, and Apply is at the PC. `askOk`: the connector's mode and the cap allow Ask. */
export const webWord = (mode: WebMode, askOk: boolean): AccessWord => (mode === "ask" && askOk ? "propose" : "read");

const FRESH_MS = 5000;
/** One request for a list of rows. */
const cache = new WeakMap<CoreClient, { key: string; at: number; word: Promise<AccessWord | undefined> }>();

function load(core: CoreClient, key: string): Promise<AccessWord | undefined> {
  const known = cache.get(core);
  if (known && known.key === key && Date.now() - known.at < FRESH_MS) return known.word;
  // A device token cannot read it (UI token only): no chip there.
  const word = Promise.resolve(core.call("permissions.get", {})).then((s) => ceilingOf(s.policy)).catch(() => undefined);
  cache.set(core, { key, at: Date.now(), word });
  return word;
}

/** The ceiling in force, or undefined while not known. Read again when the role or the IT policy changes. */
export function useCeiling(): AccessWord | undefined {
  const core = useContext(CoreContext);
  const role = useTeamRoles()?.role ?? "";
  const [word, setWord] = useState<AccessWord>();
  useEffect(() => {
    if (!core) return;
    let live = true;
    const ask = (key: string) => void load(core, key).then((w) => live && setWord(w));
    ask(role);
    const off = core.onPolicy?.((s) => ask(`${role} ${JSON.stringify(s.policy)}`));
    return () => {
      live = false;
      off?.();
    };
  }, [core, role]);
  return word;
}
