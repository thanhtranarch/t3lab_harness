import { useState } from "react";
import { saveArtifactScripts, useArtifactScripts } from "../core/artifactPrefs";
import { useT } from "../i18n";
import { Lead } from "./Sections";

/**
 * Settings → Artifacts: "Run scripts in HTML artifacts" (decision QA7). Off by default. Turning it
 * on first shows the warning that such a page can send data out, and asks again.
 */
export function ArtifactSettings({ initialAsk = false }: { initialAsk?: boolean }) {
  const t = useT();
  const on = useArtifactScripts();
  const [asking, setAsking] = useState(initialAsk);

  const toggle = () => {
    if (on) {
      saveArtifactScripts(false);
      setAsking(false);
    } else setAsking(true);
  };

  return (
    <>
      <Lead text={t("artifact.scriptsLead")} />
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("artifact.scriptsSwitch")} onClick={toggle} />
        <span>{on ? t("artifact.scriptsOn") : t("artifact.scriptsOff")}</span>
      </div>
      {(asking || on) && (
        <div className="art-scripts-warn" role={asking ? "alertdialog" : undefined} aria-label={asking ? t("artifact.scriptsSwitch") : undefined}>
          <p className="hint warn">{t("artifact.scriptsWarn")}</p>
          {asking && !on && (
            <div className="art-scripts-warn__actions">
              <button
                type="button"
                className="t3-btn t3-btn--sm"
                onClick={() => {
                  saveArtifactScripts(true);
                  setAsking(false);
                }}
              >
                {t("artifact.scriptsConfirm")}
              </button>
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => setAsking(false)}>{t("common.cancel")}</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
