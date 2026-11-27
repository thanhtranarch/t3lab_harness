/**
 * Pre-filled entries for agents we know (docs/architecture.md 4.3 B and 5.5). They
 * are ordinary "Local ACP command" entries: no code per vendor. Every one is OFF until
 * the user turns it on and accepts its notice. We only start the user's own, installed
 * and signed-in programs; we never install them, start a login, or read their tokens.
 * Vendor names appear only in plain text ("your Codex"), never as our product names.
 */
import type { AcpAgentConfig } from "./config.js";

export interface AgentMeta {
  source: "known" | "config";
  /** The vendor's own CLI, for the passive `--version` check (falls back to the ACP program). */
  cli?: string;
  install?: string;
  notice?: string;
  warning?: string;
}

const planNotice = (who: string, vendor: string) =>
  `This runs your own installed ${who}. It uses your own ${vendor} sign-in and plan: your plan's limits and terms apply. T3Lab Harness starts the program only when you send a message, never reads or stores its login, and never runs it unattended.`;

export const KNOWN_AGENTS: { config: AcpAgentConfig; meta: AgentMeta }[] = [
  {
    config: { id: "codex", name: "Your Codex", vendor: "OpenAI", command: "codex-acp", args: [], env: {}, enabled: false, description: "Runs your installed Codex CLI through its ACP adapter, with your own ChatGPT plan or OpenAI key." },
    meta: {
      source: "known",
      cli: "codex",
      install: "Install the Codex CLI and sign in with it (codex login), then the ACP adapter: npm install -g @agentclientprotocol/codex-acp",
      notice: planNotice("Codex CLI", "OpenAI (ChatGPT plan or API key)"),
    },
  },
  {
    config: { id: "claude-code", name: "Your Claude Code", vendor: "Anthropic", command: "claude-agent-acp", args: [], env: {}, enabled: false, description: "Runs your installed Claude Code through its ACP adapter, with your own Claude plan or Anthropic key." },
    meta: {
      source: "known",
      cli: "claude",
      install: "Install Claude Code and sign in with it, then the ACP adapter: npm install -g @agentclientprotocol/claude-agent-acp",
      notice: [
        planNotice("Claude Code", "Claude (plan or API key)"),
        "Anthropic's conditions for running Claude Code inside another product: you accept Anthropic's Commercial Terms, Claude Code stays unmodified, and the usage is your own.",
        "Open question (not settled yet): this adapter is built on the Claude Agent SDK, and the SDK's page says SDK-based products must use API keys unless Anthropic approves. With an Anthropic API key in the adapter's environment this question does not arise; the built-in Assistant with an Anthropic key is the safe path.",
      ].join("\n\n"),
    },
  },
];

/** Agents signed in with a Google consumer account (Gemini CLI, Antigravity): their terms forbid third-party software. */
export const isGoogleConsumerAgent = (c: { id: string; name: string; command: string }) => /gemini|antigravity/i.test(`${c.id} ${c.name} ${c.command}`);

export const GOOGLE_WARNING =
  "Google's terms for Gemini CLI and Antigravity say that using their sign-in through third-party software is a violation that can end in account suspension. Use a Gemini API key instead where you can. If you turn this on anyway: you type every prompt yourself; T3Lab Harness never gives it work from other agents, pipelines or automation.";
