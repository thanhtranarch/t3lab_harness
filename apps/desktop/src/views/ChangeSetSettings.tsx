import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/** Settings → Change sets (docs/architecture.md 5.8): stage the assistant's file writes for review. */
export function ChangeSetSettings() {
  const t = useT();
  const core = useCore();
  const [on, setOn] = useState<boolean>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    core.call("changeset.settings", {}).then((s) => setOn(s.stageWrites), (e: Error) => setError(e.message));
  }, [core]);

  const toggle = (v: boolean) => {
    setError(undefined);
    core.call("changeset.setSettings", { settings: { stageWrites: v } }).then((s) => setOn(s.stageWrites), (e: Error) => setError(e.message));
  };

  return (
    <>
      <p className="t3-muted lead">
        {t("changeSetSettings.lead")}
      </p>
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={!!on} aria-label={t("changeSetSettings.switchLabel")} disabled={on === undefined} onClick={() => toggle(!on)} />
        <span>{on === undefined ? "…" : on ? t("changeSetSettings.on") : t("changeSetSettings.off")}</span>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );
}
