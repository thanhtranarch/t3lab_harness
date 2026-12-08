import { z } from "zod";

/**
 * UI settings kept by the Core for the user (docs/architecture.md 12.2, "Vietnamese UI").
 *
 * - `language`: the desktop UI's language. "system" follows the OS / browser. A paired phone keeps
 *   its own choice in its browser, so device tokens need no new method.
 * - `agentLanguage`: what the native agent answers in. Separate from the UI language: "same" adds
 *   nothing (the model answers in the language of the message); "vi" / "en" add one line to the
 *   harness instructions.
 * - `welcomeDone`: the welcome screen (first run) was closed with Start. An install from before the
 *   welcome screen counts as done when it has chats already (the Core decides on first read).
 */
export const UI_LANGUAGES = ["system", "en", "vi"] as const;
export const AGENT_LANGUAGES = ["same", "vi", "en"] as const;

export const UiSettingsSchema = z.object({
  language: z.enum(UI_LANGUAGES),
  agentLanguage: z.enum(AGENT_LANGUAGES),
  welcomeDone: z.boolean(),
  /** The user's own default discipline id and agent preset id; a project file overrides them (F03). */
  defaultDiscipline: z.string().max(24).optional(),
  defaultAgentPreset: z.string().max(100).optional(),
});
export type UiSettings = z.infer<typeof UiSettingsSchema>;
export type UiLanguage = UiSettings["language"];
export type AgentLanguage = UiSettings["agentLanguage"];

export const DEFAULT_UI_SETTINGS: UiSettings = { language: "system", agentLanguage: "same", welcomeDone: false };

/** The line added to the native agent's harness instructions; none for "same". */
export function agentLanguageInstruction(l: AgentLanguage): string | undefined {
  if (l === "vi") return "Answer in Vietnamese. Keep technical terms, element names, parameter names, file names and code in their original form.";
  if (l === "en") return "Answer in English, whatever language the message is in.";
  return undefined;
}
