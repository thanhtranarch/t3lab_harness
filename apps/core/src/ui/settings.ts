import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_UI_SETTINGS, UiSettingsSchema, type UiSettings } from "@t3lab/protocol";

type Stored = Omit<UiSettings, "welcomeDone"> & { welcomeDone?: boolean };

/**
 * UI settings for the user (12.2, "Vietnamese UI"): the UI language, the language the native
 * agent answers in, and whether the welcome screen was closed. In ui.json in the data folder;
 * memory only in tests.
 *
 * `hasChats` answers for an install from before the welcome screen: when ui.json does not say
 * whether the welcome screen was closed, an install that has chats counts as set up.
 */
export class UiSettingsStore {
  private data: Stored = { language: DEFAULT_UI_SETTINGS.language, agentLanguage: DEFAULT_UI_SETTINGS.agentLanguage };

  constructor(private readonly file?: string, private readonly hasChats?: () => boolean) {
    if (!file) return;
    try {
      const saved = UiSettingsSchema.partial().safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (saved.success) this.data = { ...this.data, ...saved.data };
    } catch {
      // first start
    }
  }

  get(): UiSettings {
    if (this.data.welcomeDone === undefined) this.data.welcomeDone = this.hasChats?.() ?? DEFAULT_UI_SETTINGS.welcomeDone;
    return { ...this.data, welcomeDone: this.data.welcomeDone };
  }

  set(patch: Partial<UiSettings>): UiSettings {
    const next: Record<string, unknown> = { ...this.get(), ...patch };
    // An empty default clears it (JSON cannot carry "undefined").
    for (const k of ["defaultDiscipline", "defaultAgentPreset"]) if (next[k] === "") delete next[k];
    this.data = UiSettingsSchema.parse(next);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 1));
    }
    return this.get();
  }
}
