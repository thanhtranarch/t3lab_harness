import { useState } from "react";
import { saveArtifactScripts, useArtifactScripts } from "../core/artifactPrefs";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/**
 * Settings → Artifacts: "Run scripts in HTML artifacts" (decision QA7). Off by default. Turning it
 * on first shows the warning that such a page can send data out, and asks again.
 */
export function ArtifactSettings({ initialAsk = false }: { initialAsk?: boolean }) {
  const t = useT();
  const core = useCore();
  const on = useArtifactScripts();
  const [error, setError] = useState<string>();
  const save = (next: boolean) => {
    setError(undefined);
    void saveArtifactScripts(core, next).catch((e: Error) => setError(e.message));
  };
  const [asking, setAsking] = useState(initialAsk);

  const toggle = () => {
    if (on) {
      save(false);
      setAsking(false);
    } else setAsking(true);
  };

  return (
    <>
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
                  save(true);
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
