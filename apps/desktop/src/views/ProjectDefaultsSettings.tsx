import type { AgentPreset, DisciplineProfile, UiSettings } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Dot } from "./Dots";

export type DefaultsPatch = { defaultDiscipline?: string; defaultAgentPreset?: string };

export interface ProjectDefaultsViewProps {
  /** undefined while loading. */
  ui?: Pick<UiSettings, "defaultDiscipline" | "defaultAgentPreset">;
  disciplines?: Pick<DisciplineProfile, "id" | "code" | "name">[];
  presets?: Pick<AgentPreset, "id" | "name">[];
  error?: string;
  onChange?: (patch: DefaultsPatch) => void;
}

/**
 * Settings → General → "Project defaults" (F03): the user's own default discipline and agent preset,
 * the "Your setting" layer under a project file. An empty choice clears it.
 */
export function ProjectDefaultsView({ ui, disciplines, presets, error, onChange }: ProjectDefaultsViewProps) {
  const t = useT();
  const discipline = ui?.defaultDiscipline ?? "";
  const preset = ui?.defaultAgentPreset ?? "";
  return (
    <div className="lang-settings">
      <p className="t3-faint hint">{t("projectDefaults.lead")}</p>
      <label className="t3-field tool-rows-field">
        <span className="t3-label">{t("projectFile.discipline")}</span>
        <select className="t3-select" disabled={!ui} value={discipline} onChange={(e) => onChange?.({ defaultDiscipline: e.target.value })}>
          <option value="">{t("projectFile.notSet")}</option>
          {(disciplines ?? []).map((x) => <option key={x.id} value={x.id}>{x.code}<Dot />{x.name}</option>)}
          {discipline && !disciplines?.some((x) => x.id === discipline) && <option value={discipline}>{discipline}</option>}
        </select>
        <span className="t3-faint hint">{t("projectDefaults.disciplineHint")}</span>
      </label>
      <label className="t3-field tool-rows-field">
        <span className="t3-label">{t("projectFile.agentPreset")}</span>
        <select className="t3-select" disabled={!ui} value={preset} onChange={(e) => onChange?.({ defaultAgentPreset: e.target.value })}>
          <option value="">{t("projectFile.notSet")}</option>
          {(presets ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          {preset && !presets?.some((x) => x.id === preset) && <option value={preset}>{preset}</option>}
        </select>
        <span className="t3-faint hint">{t("projectDefaults.presetHint")}</span>
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}

export function ProjectDefaultsSettings() {
  const core = useCore();
  const [ui, setUi] = useState<UiSettings>();
  const [disciplines, setDisciplines] = useState<DisciplineProfile[]>();
  const [presets, setPresets] = useState<AgentPreset[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    void core.call("ui.settings", {}).then((u) => live && setUi(u), (e: Error) => live && setError(e.message));
    void core.call("disciplines.list", {}).then((l) => live && setDisciplines(l), () => {});
    void core.call("agentPresets.list", {}).then((l) => live && setPresets(l), () => {});
    return () => { live = false; };
  }, [core]);

  const save = async (patch: DefaultsPatch) => {
    setError(undefined);
    try {
      setUi(await core.call("ui.setSettings", { settings: patch }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return <ProjectDefaultsView {...(ui ? { ui } : {})} {...(disciplines ? { disciplines } : {})} {...(presets ? { presets } : {})} {...(error ? { error } : {})} onChange={(p) => void save(p)} />;
}
