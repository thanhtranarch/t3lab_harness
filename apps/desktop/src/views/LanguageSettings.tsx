import type { AgentLanguage, UiLanguage, UiSettings } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { setLanguagePref, useLanguagePref, useT } from "../i18n";
import { Info } from "./Sections";

/**
 * Settings → Language (screen 18, "Language (EN / VI)"). The UI language applies without a reload
 * once its catalogue is ready. The agent's answer language is a separate setting.
 */
export function LanguageSettings() {
  const t = useT();
  const core = useCore();
  const pref = useLanguagePref();
  const [ui, setUi] = useState<UiSettings>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    core.call("ui.settings", {}).then(setUi, (e: Error) => setError(e.message));
  }, [core]);

  const save = async (patch: Partial<UiSettings>) => {
    setError(undefined);
    try {
      if (patch.language && !(await setLanguagePref(patch.language))) return;
      setUi(await core.call("ui.setSettings", { settings: patch }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const languages: { id: UiLanguage; label: string }[] = [
    { id: "en", label: "English" },
    { id: "vi", label: "Tiếng Việt" },
    { id: "system", label: t("language.system") },
  ];
  const answers: { id: AgentLanguage; label: string }[] = [
    { id: "same", label: t("language.answerSame") },
    { id: "vi", label: t("language.answerVi") },
    { id: "en", label: t("language.answerEn") },
  ];

  return (
    <div className="lang-settings">
      <fieldset className="lang-group">
        <legend className="t3-label">{t("language.uiLabel")}</legend>
        <div className="lang-options" role="radiogroup" aria-label={t("language.uiLabel")}>
          {languages.map((l) => (
            <label key={l.id} className="lang-option">
              <input type="radio" name="ui-language" checked={pref === l.id} onChange={() => void save({ language: l.id })} />
              <span lang={l.id === "vi" ? "vi" : l.id === "en" ? "en" : undefined}>{l.label}</span>
            </label>
          ))}
          <Info text={t("language.uiHint")} />
        </div>
      </fieldset>
      <fieldset className="lang-group">
        <legend className="t3-label">{t("language.answerLabel")}</legend>
        <div className="lang-options" role="radiogroup" aria-label={t("language.answerLabel")}>
          {answers.map((a) => (
            <label key={a.id} className="lang-option">
              <input type="radio" name="agent-language" disabled={!ui} checked={ui?.agentLanguage === a.id} onChange={() => save({ agentLanguage: a.id })} />
              <span>{a.label}</span>
            </label>
          ))}
          <Info text={t("language.answerHint")} />
        </div>
      </fieldset>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
