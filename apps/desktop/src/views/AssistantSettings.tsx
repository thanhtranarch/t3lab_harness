/**
 * Settings → Assistant (roadmap/ab-bim-assistant.md AB.9, card BA15): the user's switch, how long
 * mail and chat text is kept, and per source what the assistant read for the current project, with
 * "Delete what was read". Everything stays on this PC; the IT policy can turn the assistant or a
 * source off (docs/it-deployment.md).
 */
import type { AssistantBrief, AssistantBriefSettings, AssistantSettings as Settings, AssistantSourceRow, AssistantWeekSettings } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { sourceFamilyName } from "./TaskCard";

type Loaded = Settings & { policyOff: boolean; policyCloudOff: boolean };

export interface AssistantSettingsPanelProps {
  settings: Loaded;
  sources: AssistantSourceRow[] | null;
  projectName?: string;
  busy?: boolean;
  error?: string | undefined;
  onSave(patch: Partial<Settings>): void;
  onForget(family: string): void;
}

/** Pure props, so tests render it without a Core. */
export function AssistantSettingsPanel({ settings: s, sources, projectName, busy, error, onSave, onForget }: AssistantSettingsPanelProps) {
  const t = useT();
  const lang = useLang();
  const [days, setDays] = useState(String(s.retentionDays));
  const [confirm, setConfirm] = useState<string>();
  useEffect(() => setDays(String(s.retentionDays)), [s.retentionDays]);
  const on = s.enabled && !s.policyOff;
  return (
    <div className="asst-settings">
      <p className="t3-faint hint">{t("asst.lead")}</p>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.enabled")}</dt>
        <dd>
          <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("asst.enabled")} disabled={busy || s.policyOff} onClick={() => onSave({ enabled: !s.enabled })} />
          <p className="t3-faint hint">{t("asst.enabledHint")}</p>
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.retention")}</dt>
        <dd>
          <span className="guard-num">
            <input className="t3-input t3-data" type="number" min={7} max={3650} step={1} aria-label={t("asst.retention")} value={days} disabled={busy}
              onChange={(e) => setDays(e.target.value)}
              onBlur={() => { const n = Math.round(Number(days)); if (n >= 7 && n <= 3650 && n !== s.retentionDays) onSave({ retentionDays: n }); else setDays(String(s.retentionDays)); }} />
            <span className="t3-faint">{t("asst.days")}</span>
          </span>
          <p className="t3-faint hint">{t("asst.retentionHint")}</p>
        </dd>
      </div>
      <h3 className="t3-label asst-sources-title">{projectName ? t("asst.sourcesOf", { project: projectName }) : t("asst.sources")}</h3>
      {sources === null ? <p className="t3-muted hint">{t("asst.noProject")}</p> : sources.length === 0 ? <p className="t3-muted hint">{t("asst.nothingRead")}</p> : (
        <table className="t3-table asst-sources">
          <thead>
            <tr><th>{t("asst.source")}</th><th>{t("asst.items")}</th><th>{t("asst.lastRead")}</th><th><span className="sr-only">{t("asst.forget")}</span></th></tr>
          </thead>
          <tbody>
            {sources.map((r) => (
              <tr key={r.family}>
                <td>{sourceFamilyName(t, r.family)}{!r.allowed && <span className="t3-status t3-status--warn"> {t("asst.notAllowed")}</span>}</td>
                <td className="t3-data">{r.signals}</td>
                <td className="t3-data t3-faint">{r.lastRead ? formatDateTime(r.lastRead, lang) : ""}</td>
                <td>
                  {confirm === r.family ? (
                    <span className="aps-actions">
                      <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" disabled={busy} onClick={() => { setConfirm(undefined); onForget(r.family); }}>{t("asst.forgetConfirm", { count: r.signals })}</button>
                      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirm(undefined)}>{t("common.cancel")}</button>
                    </span>
                  ) : (
                    <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => setConfirm(r.family)}>{t("asst.forget")}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}

type BriefLoaded = { settings: AssistantBriefSettings; brief: AssistantBrief; phones: number; policyPushOff: boolean };
const DAY_KEYS: MessageKey[] = ["asst.daySun", "asst.dayMon", "asst.dayTue", "asst.dayWed", "asst.dayThu", "asst.dayFri", "asst.daySat"];

/** The morning brief, the weekly digest day, quiet hours and phone notifications (BA17, BA20, BA44). */
export function BriefSettingsPanel({ data, busy, onSave }: { data: BriefLoaded; busy?: boolean; onSave(patch: Partial<AssistantBriefSettings>): void }) {
  const t = useT();
  const s = data.settings;
  const time = (key: "time" | "quietStart" | "quietEnd", label: string) => (
    <input className="t3-input t3-data" type="time" aria-label={label} value={s[key]} disabled={busy} onChange={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) onSave({ [key]: e.target.value }); }} />
  );
  return (
    <div className="asst-brief">
      <h3 className="t3-label asst-sources-title">{t("asst.briefTitle")}</h3>
      <p className="t3-faint hint">{t("asst.briefLead", { count: data.brief.counts.needsYou })}</p>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.briefTime")}</dt>
        <dd>
          {time("time", t("asst.briefTime"))}
          <span className="asst-days" role="group" aria-label={t("asst.briefDays")}>
            {DAY_KEYS.map((k, d) => (
              <label key={d} className="asst-day">
                <input type="checkbox" checked={s.days.includes(d)} disabled={busy} onChange={(e) => onSave({ days: e.target.checked ? [...s.days, d] : s.days.filter((x) => x !== d) })} /> {t(k)}
              </label>
            ))}
          </span>
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.quiet")}</dt>
        <dd><span className="guard-num">{time("quietStart", t("asst.quietStart"))}<span className="t3-faint">{t("asst.quietTo")}</span>{time("quietEnd", t("asst.quietEnd"))}</span><p className="t3-faint hint">{t("asst.quietHint")}</p></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.digestDay")}</dt>
        <dd>
          <select aria-label={t("asst.digestDay")} value={s.digestDay} disabled={busy} onChange={(e) => onSave({ digestDay: Number(e.target.value) })}>
            {DAY_KEYS.map((k, d) => <option key={d} value={d}>{t(k)}</option>)}
          </select>
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.push")}</dt>
        <dd>
          <button type="button" className="t3-switch" role="switch" aria-checked={s.push && !data.policyPushOff} aria-label={t("asst.push")} disabled={busy || data.policyPushOff} onClick={() => onSave({ push: !s.push })} />
          <p className="t3-faint hint">{data.policyPushOff ? t("asst.pushPolicyOff") : t("asst.pushHint", { count: data.phones })}</p>
        </dd>
      </div>
    </div>
  );
}

/** The Monday plan and the Friday wrap: day, time, on or off (BA41). Drafts only. */
export function WeekSettingsPanel({ data, busy, onSave }: { data: AssistantWeekSettings; busy?: boolean; onSave(patch: Partial<AssistantWeekSettings>): void }) {
  const t = useT();
  const row = (k: "plan" | "wrap", label: string) => {
    const w = data[k];
    return (
      <div className="prov-row">
        <dt className="t3-label">{label}</dt>
        <dd>
          <span className="guard-num">
            <button type="button" className="t3-switch" role="switch" aria-checked={w.on} aria-label={label} disabled={busy} onClick={() => onSave({ [k]: { ...w, on: !w.on } })} />
            <select aria-label={t("asst.digestDay")} value={w.day} disabled={busy || !w.on} onChange={(e) => onSave({ [k]: { ...w, day: Number(e.target.value) } })}>
              {DAY_KEYS.map((dk, d) => <option key={d} value={d}>{t(dk)}</option>)}
            </select>
            <input className="t3-input t3-data" type="time" aria-label={t("asst.briefTime")} value={w.time} disabled={busy || !w.on} onChange={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) onSave({ [k]: { ...w, time: e.target.value } }); }} />
          </span>
        </dd>
      </div>
    );
  };
  return (
    <div className="asst-brief">
      {row("plan", t("asstTeam.planTime"))}
      {row("wrap", t("asstTeam.wrapTime"))}
      <p className="t3-faint hint">{t("asstTeam.weekHint")}</p>
    </div>
  );
}

export function AssistantSettingsSection() {
  const core = useCore();
  const app = useAppState();
  const policy = usePolicy();
  const t = useT();
  const [settings, setSettings] = useState<Loaded>();
  const [sources, setSources] = useState<AssistantSourceRow[] | null>(null);
  const [brief, setBrief] = useState<BriefLoaded>();
  const [week, setWeek] = useState<AssistantWeekSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const projectId = app.projectId;
  const load = useCallback(() => {
    core.call("assistant.settings.get", {}).then(setSettings, (e: Error) => setError(e.message));
    core.call("assistant.brief.get", {}).then(setBrief, () => {});
    core.call("assistant.week.set", {}).then(setWeek, () => {});
    if (projectId) core.call("assistant.sources", { projectId }).then(setSources, () => setSources([]));
    else setSources(null);
  }, [core, projectId]);
  useEffect(load, [load]);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      load();
    }
  };
  if (!settings) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-faint hint">{t("common.loading")}</p>;
  return (
    <>
      <PolicyNote state={policy} show={settings.policyOff}>{t("asst.policyOff")}</PolicyNote>
      <AssistantSettingsPanel
        settings={settings} sources={sources} {...(app.project?.name ? { projectName: app.project.name } : {})} busy={busy} error={error}
        onSave={(patch) => void run(() => core.call("assistant.settings.set", patch))}
        onForget={(family) => void run(() => (projectId ? core.call("assistant.sources.forget", { projectId, family }) : Promise.resolve()))}
      />
      {brief && <BriefSettingsPanel data={brief} busy={busy} onSave={(patch) => void run(() => core.call("assistant.brief.set", patch))} />}
      {week && <WeekSettingsPanel data={week} busy={busy} onSave={(patch) => void run(() => core.call("assistant.week.set", patch))} />}
    </>
  );
}
