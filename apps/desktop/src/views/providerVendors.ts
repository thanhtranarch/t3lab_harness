import type { CloudProviderKind, KeyProviderKind, McpClientId } from "@t3lab/protocol";

/**
 * The Providers list is grouped by vendor: under Claude its API key, the Claude Desktop app and
 * Claude Code; under OpenAI its key, Codex and Azure OpenAI; and so on. Model servers on this PC
 * or the network are "Local"; apps of no vendor here, and T3Lab's own Agent CLI, are "Other apps".
 */
export type VendorId = "claude" | "openai" | "google" | "deepseek" | "amazon" | "local" | "other";
export const VENDOR_ORDER: readonly VendorId[] = ["claude", "openai", "google", "deepseek", "amazon", "local", "other"];

/** What an entry is, shown beside its name. */
export type EntryKind = "api" | "desktop" | "cli" | "editor" | "cloud" | "server";

export const KEY_VENDOR: Record<KeyProviderKind, VendorId> = { anthropic: "claude", openai: "openai", gemini: "google", deepseek: "deepseek" };
export const CLOUD_VENDOR: Record<CloudProviderKind, VendorId> = { azure: "openai", vertex: "google", bedrock: "amazon" };

export const APP_VENDOR: Record<McpClientId, { vendor: VendorId; kind: EntryKind }> = {
  "claude-desktop": { vendor: "claude", kind: "desktop" },
  "claude-code": { vendor: "claude", kind: "cli" },
  codex: { vendor: "openai", kind: "cli" },
  "gemini-cli": { vendor: "google", kind: "cli" },
  antigravity: { vendor: "google", kind: "editor" },
  "amazon-q": { vendor: "amazon", kind: "cli" },
  "lm-studio": { vendor: "local", kind: "desktop" },
  cursor: { vendor: "other", kind: "editor" },
  vscode: { vendor: "other", kind: "editor" },
  cline: { vendor: "other", kind: "editor" },
  windsurf: { vendor: "other", kind: "editor" },
  kiro: { vendor: "other", kind: "editor" },
  "copilot-cli": { vendor: "other", kind: "cli" },
  opencode: { vendor: "other", kind: "cli" },
};

export const KIND_ICON: Record<EntryKind, string> = { api: "key", desktop: "device-desktop", cli: "terminal", editor: "code", cloud: "cloud", server: "server" };

/** Within a vendor: the API key first, then its apps, then its cloud platforms and servers. */
export const KIND_ORDER: Record<EntryKind, number> = { api: 0, desktop: 1, cli: 2, editor: 3, cloud: 4, server: 5 };
