/**
 * The AI vendors' own logos for Connections → Providers and apps (the owner, 2026-12-18: "dùng
 * logo của nhà sản xuất AI"). Static SVG files in src/assets/vendor-logos (MIT, see its LICENSE.md),
 * served as bundled files, never as markup or data URLs (E.5.1). Mono logos take the text colour.
 */
const urls = import.meta.glob<string>("../assets/vendor-logos/*.svg", { eager: true, query: "?url", import: "default" });

export const VENDOR_LOGO_IDS = ["claude", "claudecode", "openai", "codex", "gemini", "geminicli", "antigravity", "vertexai", "deepseek", "azure", "bedrock", "aws", "ollama", "lmstudio", "cursor", "githubcopilot", "cline", "windsurf", "kiro", "opencode"] as const;
export type VendorLogoId = (typeof VENDOR_LOGO_IDS)[number];

/** Logos drawn in one colour (the text colour), the others keep their own colours. */
const MONO: ReadonlySet<VendorLogoId> = new Set<VendorLogoId>(["openai", "aws", "ollama", "lmstudio", "cursor", "githubcopilot", "cline", "windsurf", "opencode"]);

export function vendorLogo(id: VendorLogoId): { url: string; mono: boolean } {
  return { url: urls[`../assets/vendor-logos/${id}.svg`] ?? "", mono: MONO.has(id) };
}
