import { RAM_GUARD_MARGIN_MAX_MB, RAM_GUARD_MARGIN_MIN_MB, type RamGuardAction, type RamGuardState } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { shellHardware } from "../core/shell";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ramGuardNoteText } from "../i18n/labels";

const gb = (mb: number) => Math.round((mb / 1024) * 10) / 10;

/** Settings → Run guards → RAM guard next to Revit (LM06): the margin, what to do when a model does not fit, and the latest notes. */
export function RamGuardSettings() {
  const t = useT();
  const core = useCore();
  const [state, setState] = useState<RamGuardState>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("ramguard.get", {}).then(setState, (e: Error) => setError(e.message));
  }, [core]);
  if (!state) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-faint hint">{t("guards.loading")}</p>;
  const s = state.settings;
  const save = (patch: Partial<typeof s>) =>
    core.call("ramguard.set", patch).then(
      (next) => {
        setState(next);
        setError(undefined);
        // The Shell's watcher takes the new thresholds at once.
        void shellHardware()?.watchStart({ minFreeRamMb: next.settings.marginMb, revitGrowthMb: next.settings.revitGrowthMb }).catch(() => {});
      },
      (e: Error) => setError(e.message),
    );
  const mb = (key: "marginMb" | "revitGrowthMb", label: string) => (
    <input className="t3-input t3-data" type="number" min={RAM_GUARD_MARGIN_MIN_MB} max={RAM_GUARD_MARGIN_MAX_MB} step={256} aria-label={label} value={s[key]} disabled={!s.enabled}
      onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= RAM_GUARD_MARGIN_MIN_MB && n <= RAM_GUARD_MARGIN_MAX_MB) void save({ [key]: n }); }} />
  );
  const snap = state.snapshot;
  return (
    <div className="ramguard">
      <p className="t3-faint hint">{t("ram.lead")}</p>
      <div className="prov-row">
        <dt className="t3-label">{t("ram.enabled")}</dt>
        <dd><button type="button" className="t3-switch" role="switch" aria-checked={s.enabled} aria-label={t("ram.enabled")} onClick={() => void save({ enabled: !s.enabled })} /></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("ram.margin")}</dt>
        <dd><span className="guard-num">{mb("marginMb", t("ram.margin"))}<span className="t3-faint">MB</span></span><p className="t3-faint hint">{t("ram.marginHint", { gb: gb(s.marginMb) })}</p></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("ram.growth")}</dt>
        <dd><span className="guard-num">{mb("revitGrowthMb", t("ram.growth"))}<span className="t3-faint">MB</span></span><p className="t3-faint hint">{t("ram.growthHint")}</p></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("ram.action")}</dt>
        <dd>
          <select aria-label={t("ram.action")} value={s.action} disabled={!s.enabled} onChange={(e) => void save({ action: e.target.value as RamGuardAction })}>
            <option value="switch">{t("ram.actionSwitch")}</option>
            <option value="refuse">{t("ram.actionRefuse")}</option>
          </select>
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("ram.unload")}</dt>
        <dd><button type="button" className="t3-switch" role="switch" aria-checked={s.unloadOnPressure} aria-label={t("ram.unload")} disabled={!s.enabled} onClick={() => void save({ unloadOnPressure: !s.unloadOnPressure })} /><p className="t3-faint hint">{t("ram.unloadHint")}</p></dd>
      </div>
      <p className="t3-faint hint">
        {snap ? t("ram.now", { free: gb(snap.freeRamBytes / 1024 ** 2), total: gb(snap.totalRamBytes / 1024 ** 2), revit: snap.revitWorkingSetBytes === null ? t("ram.revitOff") : `${gb(snap.revitWorkingSetBytes / 1024 ** 2)} GB` }) : t("ram.noReport")}
      </p>
      {state.recent.length > 0 && <ul className="hint">{[...state.recent].reverse().slice(0, 5).map((n) => <li key={n.at + n.kind + n.model}>{ramGuardNoteText(n)}</li>)}</ul>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
