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
  /** Programs with the same name that are not this agent (VS Code's `copilot` stand-in): found, they still count as not installed. */
  standIns?: RegExp;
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
      notice: [
        planNotice("Codex CLI", "OpenAI (ChatGPT plan or API key)"),
        // learn.chatgpt.com/docs/app-server, "Authentication" (read 2026-12-02): codex-acp starts the app-server.
        "For commercial or hosted use, sign Codex in with an OpenAI API key, not your ChatGPT plan: OpenAI says that ChatGPT sign-in through the Codex app-server, which this connection uses, has never been permitted for commercial or hosted services.",
      ].join("\n\n"),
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
  // More ACP agents (v1). Each command was checked against the vendor's own docs on 2026-11-27
  // (sources in docs/architecture.md 5.5). All are off until the user turns them on.
  {
    config: { id: "gemini-cli", name: "Your Gemini CLI", vendor: "Google", command: "gemini", args: ["--acp"], env: {}, enabled: false, description: "Runs your installed Gemini CLI in its ACP mode (gemini --acp). Use it with a Gemini API key." },
    meta: {
      source: "known",
      install: "Install Gemini CLI (npm install -g @google/gemini-cli) and set GEMINI_API_KEY for it. Do not use a Google account sign-in through this app.",
      notice: planNotice("Gemini CLI", "Gemini API key"),
    },
  },
  {
    config: { id: "opencode", name: "Your OpenCode", vendor: "OpenCode", command: "opencode", args: ["acp"], env: {}, enabled: false, description: "Runs your installed OpenCode as an ACP agent (opencode acp), with the providers you set up in OpenCode." },
    meta: { source: "known", install: "Install OpenCode (npm install -g opencode-ai) and sign in to a provider with opencode auth login.", notice: planNotice("OpenCode", "provider (the one you set up in OpenCode)") },
  },
  {
    config: { id: "goose", name: "Your goose", vendor: "Block", command: "goose", args: ["acp"], env: {}, enabled: false, description: "Runs your installed goose CLI as an ACP agent (goose acp), with the provider you set up in goose." },
    meta: { source: "known", install: "Install the goose CLI (see goose-docs.ai) and set up a provider with goose configure.", notice: planNotice("goose", "provider (the one you set up in goose)") },
  },
  {
    config: { id: "qwen-code", name: "Your Qwen Code", vendor: "Qwen", command: "qwen", args: ["--acp"], env: {}, enabled: false, description: "Runs your installed Qwen Code in its ACP mode (qwen --acp)." },
    meta: { source: "known", install: "Install Qwen Code (npm install -g @qwen-code/qwen-code) and sign in once by running qwen.", notice: planNotice("Qwen Code", "Qwen (sign-in or API key)") },
  },
  {
    config: { id: "copilot", name: "Your GitHub Copilot CLI", vendor: "GitHub", command: "copilot", args: ["--acp"], env: {}, enabled: false, description: "Runs your installed GitHub Copilot CLI as an ACP server (copilot --acp), with your Copilot plan." },
    // VS Code puts a `copilot` on PATH (bin\copilot-shim) that only says the Copilot CLI is not installed.
    meta: { source: "known", standIns: /[\\/]copilot-shim[\\/]/i, install: "Install the Copilot CLI (npm install -g @github/copilot) and sign in once by running copilot.", notice: planNotice("GitHub Copilot CLI", "GitHub Copilot plan") },
  },
  {
    config: { id: "mistral-vibe", name: "Your Mistral Vibe", vendor: "Mistral AI", command: "vibe-acp", args: [], env: {}, enabled: false, description: "Runs your installed Mistral Vibe through its ACP program (vibe-acp)." },
    meta: { source: "known", cli: "vibe", install: "Install Mistral Vibe (uv tool install mistral-vibe) and run vibe once to sign in or add your key.", notice: planNotice("Mistral Vibe", "Mistral (account or API key)") },
  },
  {
    config: { id: "auggie", name: "Your Auggie", vendor: "Augment Code", command: "auggie", args: ["--acp"], env: {}, enabled: false, description: "Runs your installed Auggie CLI in its ACP mode (auggie --acp), with your Augment plan." },
    meta: { source: "known", install: "Install Auggie (npm install -g @augmentcode/auggie) and sign in with auggie login.", notice: planNotice("Auggie CLI", "Augment Code plan") },
  },
];

/** Agents signed in with a Google consumer account (Gemini CLI, Antigravity): their terms forbid third-party software. */
export const isGoogleConsumerAgent = (c: { id: string; name: string; command: string }) => /gemini|antigravity/i.test(`${c.id} ${c.name} ${c.command}`);

export const GOOGLE_WARNING =
  "Google's terms for Gemini CLI and Antigravity say that using their sign-in through third-party software is a violation that can end in account suspension. Use a Gemini API key instead where you can. If you turn this on anyway: you type every prompt yourself; T3Lab Harness never gives it work from other agents, pipelines or automation.";
