/**
 * Agents (docs/architecture.md 5.2). The native agent runs in the Core with the
 * provider and model the user picks; external agents (ACP, step 5) bring their own.
 */

import type { AgentInstallStep } from "./agentInstall.js";
import type { AgentRuntimeSettings } from "./connSettings.js";

export type AgentKind = "native" | "acp" | "process" | "remote";

export interface AgentCaps {
  /** The user picks the provider and model for each message (native agents). */
  choosesModel: boolean;
  /** Can use the harness tools (files, drawings, Revit, MCP servers). */
  tools: boolean;
  /** Accepts image attachments. */
  images: boolean;
  /** Reports its reasoning. */
  reasoning: boolean;
}

export interface AgentDescriptor {
  /** "native" for the built-in agent. */
  id: string;
  name: string;
  kind: AgentKind;
  /** Who makes it, for external agents ("OpenAI", "Anthropic"). */
  vendor?: string;
  description?: string;
  caps: AgentCaps;
  /** ready: can take a message now. unavailable: installed but off, missing or failing (see detail). */
  status: "ready" | "unavailable";
  detail?: string;
  /** builtin: the native agent. known: pre-filled entry for a program we know. config: from agents.json. preset: made in Builder → Agents. */
  source?: "builtin" | "known" | "config" | "preset";
  /** The user's switch (external agents are off until turned on). */
  enabled?: boolean;
  /** Turned off by the IT policy (externalAgents); the switch cannot turn it on. */
  managed?: boolean;
  /** Where the program was found; none when it is not installed. */
  program?: string;
  /** How to install it, in plain text. */
  install?: string;
  /** The steps of Install (agents.install): fixed package-manager commands the app runs on the user's click, and sign-in steps shown for the user to run. */
  installSteps?: AgentInstallStep[];
  /** The vendor's own sign-in page (https), for "Open sign-in page" (agents.openSignIn). Known agents only. */
  signInUrl?: string;
  /** Shown before first use: whose plan and terms apply. */
  notice?: string;
  noticeAccepted?: boolean;
  /** A strong warning (for example a sign-in the vendor's terms do not allow in other software). */
  warning?: string;
  /** Signs in with a Google consumer account: never a delegation target (4.3 rule 9). */
  googleLogin?: boolean;
  /** "Can be delegated to" (Hub, 5.4): other agents may give it tasks with agent_delegate. */
  delegatable?: boolean;
  /** Why the switch cannot be turned on (Google sign-in). */
  delegationLocked?: string;
  /** A "process (JSON)" agent (5.5): one command per message, no harness tools, approvals or writes. Shown as Limited. */
  limited?: string;
  /** Process agents the user added in the app (process-agents.json): they can be edited and removed there. */
  editable?: boolean;
  /** What the user set with agents.setRuntime (external agents): the program to start and its environment variables. Shown to the desktop only, never to a device or the CLI. */
  runtime?: AgentRuntimeSettings;
  /** A remote A2A agent (kind "remote"): where it runs and what its card says. Removed with agents.removeA2a. */
  remote?: RemoteAgentInfo;
  /** An agent preset made from a discipline profile (Builder → Disciplines): the profile id. */
  discipline?: string;
}

/** What the UI shows about a remote (A2A) agent. */
export interface RemoteAgentInfo {
  /** The JSON-RPC endpoint every request goes to. */
  url: string;
  host: string;
  /** this-pc, lan (office network) or cloud. */
  where: "this-pc" | "lan" | "cloud";
  cardUrl: string;
  streaming: boolean;
  skills: { id: string; name: string; description: string }[];
  /** "none", "bearer" or "apiKey"; with a key, whether it is set (never the key). */
  auth: "none" | "bearer" | "apiKey";
  keySet: boolean;
  /** Where the key comes from: typed this session, the OS keychain or an environment variable. */
  keyFrom?: "session" | "keychain" | "env";
  keyRef: string;
}

export interface AgentCheck {
  program?: string;
  /** First line of `<program> --version`. */
  version?: string;
  error?: string;
}

/** The agent a chat uses when chat.send names none. */
export const NATIVE_AGENT_ID = "native";
