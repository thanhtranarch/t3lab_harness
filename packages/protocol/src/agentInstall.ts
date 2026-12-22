/**
 * Installing a known agent's CLI from Connections → AI services → Agents (agents.install). Only the fixed
 * package-manager steps listed for that agent run, on the user's click; sign-in steps are shown
 * for the user to run in their own terminal, never run by the app.
 */
import { z } from "zod";
import type { AgentDescriptor } from "./agents.js";

/** A package manager the app may run for an install step. */
export type AgentInstaller = "npm" | "uv";

export interface AgentInstallStep {
  label: string;
  /** run: the app runs it on Install. manual: shown to copy and run yourself (sign-in, a vendor's installer). */
  kind: "run" | "manual";
  /** run steps: the package manager and its fixed arguments. */
  command?: AgentInstaller;
  args?: string[];
  /** run steps: the program the step puts on PATH; the step is skipped when it is found already. */
  provides?: string;
  /** manual steps: the command to copy ("codex login"). */
  text?: string;
  /** manual steps: where the vendor explains it. */
  url?: string;
}

export type AgentInstallState = "running" | "done" | "failed" | "cancelled";

export interface AgentInstallJob {
  id: string;
  state: AgentInstallState;
  /** The run step working now (0-based), or the last one when finished. */
  step: number;
  steps: number;
  /** The newest lines of the steps' output (the last 200). */
  log: string[];
  error?: string;
  /** The agent checked again after the steps (program found or not). */
  agent?: AgentDescriptor;
  startedAt: string;
  endedAt?: string;
}

/** The package managers an install would use: the user's own, else the ones that ship with the app; null: neither. */
export type AgentInstallTools = Record<AgentInstaller, string | null>;

const id = z.string().min(1).max(64);

export const AgentInstallRequestSchemas = {
  /** UI only. Starts installing the agent's CLI; poll agents.installStatus. A running install is returned as it is. */
  "agents.install": z.object({ id }),
  "agents.installStatus": z.object({ id }),
  /** UI only. Stops the running step; nothing after it runs. */
  "agents.installCancel": z.object({ id }),
  /** UI only. Where npm and uv are, or null. */
  "agents.installTools": z.object({}).passthrough(),
  /**
   * UI only. Opens the agent's own sign-in page (`signInUrl`, a fixed address in the Core's list of
   * known agents) in the system browser. It only opens the page: nothing is read, copied or signed in.
   */
  "agents.openSignIn": z.object({ id }),
  /**
   * UI only. Opens a terminal window that shows the agent's sign-in command (a fixed text in the Core's
   * list) and finds its program. The command is not started: the user types it.
   */
  "agents.openTerminal": z.object({ id }),
};

/** agents.openSignIn: the page, and whether a browser was started (if not, the UI shows the address). */
export interface AgentSignInOpen {
  url: string;
  opened: boolean;
}

export interface AgentInstallResults {
  "agents.install": AgentInstallJob;
  /** null: no install was started for this agent since the Core started. */
  "agents.installStatus": AgentInstallJob | null;
  "agents.installCancel": AgentInstallJob | null;
  "agents.installTools": AgentInstallTools;
  "agents.openSignIn": AgentSignInOpen;
  /** opened: false when this PC has no terminal program the app knows. */
  "agents.openTerminal": { opened: boolean };
}
