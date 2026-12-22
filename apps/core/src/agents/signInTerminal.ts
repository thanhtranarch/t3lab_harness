/**
 * "Open terminal" beside an agent's sign-in step (agents.openTerminal): a terminal window in the
 * user's home folder where the agent's command is found, with the command written out. The command is
 * not started: the user types it, so the sign-in stays between them and the vendor's own program
 * (docs/architecture.md 4.3 B, rules 1 to 3). The text comes from known.ts, never from a request.
 */
import type { AgentInstallStep } from "@t3lab/protocol";
import { homedir } from "node:os";
import { defaultCheck, defaultSpawner, scriptLaunch, type Launch, type ProgramCheck, type Spawner } from "../projects/menu.js";
import { childEnv } from "../security/childEnv.js";

/** Nothing cmd or sh reads as syntax. */
const plain = (s: string) => s.replace(/["'%&|<>^!`$\\;()\r\n]/g, "").trim();

/** The step to do in a terminal: the first one with a command to type. */
export const terminalStep = (steps: readonly AgentInstallStep[] | undefined) => steps?.find((s) => s.kind === "manual" && s.text);

export function signInLaunch(platform: NodeJS.Platform, step: AgentInstallStep, dirs: readonly string[], found: ProgramCheck, env: NodeJS.ProcessEnv, home: string): Launch | null {
  const lines = [plain(step.label), `Type this and press Enter:  ${plain(step.text ?? "")}`];
  // An open Windows Terminal starts new tabs with its own environment: the folders are set in the line too.
  const safe = dirs.filter((d) => !/["'%!`$\\]$|["%!`$]/.test(d));
  const command =
    platform === "win32"
      ? [...(safe.length ? [`set "PATH=%PATH%;${safe.join(";")}"`] : []), ...lines.map((l) => `echo ${l}`)].join(" & ")
      : [...(safe.length ? [`export PATH="$PATH:${safe.join(":")}"`] : []), ...lines.map((l) => `echo '${l}'`)].join("; ");
  return scriptLaunch(platform, home, { name: "Sign in", command }, found, env);
}

/** Opens the window; false when this PC has no terminal program for it. */
export function openSignInTerminal(step: AgentInstallStep, dirs: readonly string[], o: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; found?: ProgramCheck; spawn?: Spawner } = {}): boolean {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const launch = signInLaunch(platform, step, dirs, o.found ?? defaultCheck(env, platform), env, homedir());
  if (!launch) return false;
  (o.spawn ?? defaultSpawner)({ ...launch, options: { ...launch.options, env: childEnv(env) } });
  return true;
}
