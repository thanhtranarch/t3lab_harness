import { setLabs, useLabs } from "../core/labs";
import { useT, type MessageKey } from "../i18n";
import { Lead } from "./Sections";

const SHOWN: MessageKey[] = ["labs.a2a", "labs.group", "labs.router", "labs.vectorMap"];

/** Settings → Labs (roadmap B.4.3): one per-PC switch for the screens that do not serve BIM work. */
export function LabsSettings() {
  const t = useT();
  const on = useLabs();
  return (
    <>
      <Lead text={t("labs.lead")} />
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("labs.switchLabel")} onClick={() => setLabs(!on)} />
        <span>{on ? t("labs.on") : t("labs.off")}</span>
      </div>
      <h3 className="t3-label subsection">{t("labs.shows")}</h3>
      <ul className="labs-list t3-muted">
        {SHOWN.map((k) => <li key={k}>{t(k)}</li>)}
      </ul>
      <p className="t3-faint hint">{t("labs.hint")}</p>
    </>
  );
}
