/**
 * What the search in Settings looks through (roadmap FS09): per section, the catalogue namespaces
 * (or keys) its page reads. The setting names themselves come from the catalogue, so a new or
 * renamed setting is found without touching this file; only a new section needs a line.
 */
import { messagesIn } from "../i18n";

/** "ns" (all of it), "ns.key", or "ns.prefix*". */
export const SECTION_SOURCES: Readonly<Record<string, readonly string[]>> = {
  general: ["language", "projectDefaults", "projectFile", "guards", "ram", "price", "changeSetSettings", "settings.chat", "settings.toolRows*", "settings.runGuards", "settings.changeSets", "artifact.settingsTitle", "artifact.scripts*", "welcome.showAgain"],
  features: ["features"],
  permissions: ["perm", "autoApprove"],
  "desktop-control": ["desk"],
  learning: ["learn"],
  "local-model": ["lm"],
  network: ["net", "settings.networkCalls", "settings.prompts", "settings.modelList", "settings.servers", "settings.mcp", "settings.remoteAgents", "settings.userTools", "settings.updates", "settings.phones", "settings.web", "settings.embed", "settings.aps", "settings.teamSync", "settings.external"],
  devices: ["dev"],
  assistant: ["asst", "srcs"],
  team: ["team"],
  packs: ["kpacks"],
  audit: ["audit"],
  labs: ["labs"],
  about: ["upd", "lic", "diagnostics", "settings.data", "settings.dataFolder", "settings.coreVersion", "settings.cliAccess", "settings.mcpConfig"],
};

/** A name, not an explanation: short, one phrase, nothing to fill in. */
const isName = (s: string) => s.length <= 48 && !/[.!?…{]/.test(s);

export function settingNames(section: string): string[] {
  return [...new Set((SECTION_SOURCES[section] ?? []).flatMap(messagesIn).filter(isName))];
}
