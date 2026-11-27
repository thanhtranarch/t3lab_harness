import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_UI_SETTINGS, UiSettingsSchema, type UiSettings } from "@t3lab/protocol";

/**
 * UI settings for the user (12.2, "Vietnamese UI"): the UI language and the language the native
 * agent answers in. In ui.json in the data folder; memory only in tests.
 */
export class UiSettingsStore {
  private data: UiSettings = { ...DEFAULT_UI_SETTINGS };

  constructor(private readonly file?: string) {
    if (!file) return;
    try {
      const saved = UiSettingsSchema.partial().safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (saved.success) this.data = { ...DEFAULT_UI_SETTINGS, ...saved.data };
    } catch {
      // first start
    }
  }

  get(): UiSettings {
    return { ...this.data };
  }

  set(patch: Partial<UiSettings>): UiSettings {
    this.data = UiSettingsSchema.parse({ ...this.data, ...patch });
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 1));
    }
    return this.get();
  }
}
