/**
 * Settings → Assistant (roadmap/ab-bim-assistant.md AB.9, card BA15): the user's switch, how long
 * mail and chat text is kept, and per source what the assistant read for the current project, with
 * "Delete what was read". Everything stays on this PC; the IT policy can turn the assistant or a
 * source off (docs/it-deployment.md).
 */
import { useFeatures } from "../core/features";
import type { AssistantBrief, AssistantBriefSettings, AssistantSettings as Settings, AssistantRegisterMap, AssistantSourceRow, AssistantTaskSources, AssistantWeekSettings } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { sourceFamilyName } from "./TaskCard";
import { Info } from "./Sections";
import { ChooseProject, GoTo, Missing } from "./Fixes";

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
      <div className="prov-row">
        <dt className="t3-label">{t("asst.enabled")}</dt>
        <dd>
          <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("asst.enabled")} disabled={busy || s.policyOff} onClick={() => onSave({ enabled: !s.enabled })} />
          <Info text={t("asst.enabledHint")} />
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
          <Info text={t("asst.retentionHint")} />
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("asst.cloud")}</dt>
        <dd>
          <button type="button" className="t3-switch" role="switch" aria-checked={s.cloud && !s.policyCloudOff} aria-label={t("asst.cloud")} disabled={busy || s.policyCloudOff} onClick={() => onSave({ cloud: !s.cloud })} />
          <p className="t3-faint hint">{s.policyCloudOff ? t("asst.cloudPolicyOff") : t("asst.cloudHint")}</p>
        </dd>
      </div>
      <h3 className="t3-label asst-sources-title">{projectName ? t("asst.sourcesOf", { project: projectName }) : t("asst.sources")}</h3>
      {sources === null ? <Missing text={t("asst.noProject")}><ChooseProject /></Missing> : sources.length === 0 ? <p className="t3-muted hint">{t("asst.nothingRead")}</p> : (
        <table className="t3-table asst-sources">
          <thead>
            <tr><th>{t("asst.source")}</th><th>{t("asst.items")}</th><th>{t("asst.lastRead")}</th><th><span className="sr-only">{t("asst.forget")}</span></th></tr>
          </thead>
          <tbody>
            {sources.map((r) => (
              <tr key={r.family}>
                <td>{sourceFamilyName(t, r.family)}{!r.allowed && <span className="t3-status t3-status--warn"> {t("asst.notAllowed")}</span>}{r.off && <> <span className="t3-status t3-status--warn">{t("asst.sourceOff")}</span> <GoTo view="settings" section="features">{t("features.openPage")}</GoTo></>}</td>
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
        <dt className="t3-label">{t("asst.quiet")}<Info text={t("asst.quietHint")} /></dt>
        <dd><span className="guard-num">{time("quietStart", t("asst.quietStart"))}<span className="t3-faint">{t("asst.quietTo")}</span>{time("quietEnd", t("asst.quietEnd"))}</span></dd>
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
  const row = (k: "plan" | "wrap", label: string, info?: ReactNode) => {
    const w = data[k];
    return (
      <div className="prov-row">
        <dt className="t3-label">{label}{info}</dt>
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
      {row("plan", t("asstTeam.planTime"), <Info text={t("asstTeam.weekHint")} />)}
      {row("wrap", t("asstTeam.wrapTime"))}
    </div>
  );
}

/** Task sources of the open project (BA22, BA24, BA25): MCP servers, Autodesk Docs folders, a register. Read-only towards them. */
export function TaskSourcesPanel({ data, busy, result, onMcp, onAccAdd, onAccRemove, onRegister, onRead }: {
  data: AssistantTaskSources;
  busy?: boolean;
  result?: string;
  onMcp(serverId: string, on: boolean): void;
  onAccAdd(link: string): void;
  onAccRemove(folderId: string): void;
  onRegister(map: AssistantRegisterMap | null): void;
  onRead(): void;
}) {
  const t = useT();
  const [link, setLink] = useState("");
  const [file, setFile] = useState(data.register?.file ?? "");
  const [cols, setCols] = useState(data.register?.columns ?? {});
  const colKeys = ["title", "due", "critical", "zone", "owner", "id", "status"] as const;
  return (
    <div className="asst-brief">
      <h3 className="t3-label asst-sources-title">{t("srcs.title")}<Info text={t("srcs.lead")} /></h3>
      <div className="prov-row">
        <dt className="t3-label">{t("srcs.mcp")}</dt>
        <dd>
          {data.mcp.length === 0 ? <Missing text={t("srcs.noMcp")}><GoTo view="connections" section="servers">{t("fix.addServer")}</GoTo></Missing> : (
            <ul className="asst-src-list">
              {data.mcp.map((m) => (
                <li key={m.serverId}>
                  <button type="button" className="t3-switch" role="switch" aria-checked={m.on} aria-label={m.label} disabled={busy || !m.listTool} onClick={() => onMcp(m.serverId, !m.on)} />
                  <span>{m.label}</span> {m.note ? <span className="t3-faint hint">{m.note}</span> : <span className="t3-faint t3-data">{m.listTool}</span>}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("srcs.acc")}</dt>
        <dd>
          {!data.accSignedIn && <p className="t3-faint hint">{t("srcs.accSignIn")}</p>}
          <ul className="asst-src-list">
            {data.acc.map((f) => <li key={f.folderId}><span>{f.label}</span> <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onAccRemove(f.folderId)}>{t("helpers.remove")}</button></li>)}
          </ul>
          <form className="today-inline" onSubmit={(e) => { e.preventDefault(); if (link.trim()) { onAccAdd(link.trim()); setLink(""); } }}>
            <input className="t3-input" value={link} aria-label={t("srcs.accLink")} placeholder={t("srcs.accLink")} onChange={(e) => setLink(e.target.value)} />
            <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !link.trim()}>{t("srcs.add")}</button>
          </form>
        </dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("srcs.register")}</dt>
        <dd>
          <form className="asst-register" onSubmit={(e) => { e.preventDefault(); onRegister(file.trim() ? { file: file.trim(), columns: Object.fromEntries(Object.entries(cols).filter(([, v]) => v)) } : null); }}>
            <input className="t3-input" value={file} aria-label={t("srcs.registerFile")} placeholder={t("srcs.registerFilePh")} onChange={(e) => setFile(e.target.value)} />
            <span className="asst-register-cols">
              {colKeys.map((k) => (
                <input key={k} className="t3-input" value={cols[k] ?? ""} aria-label={t("srcs.column", { name: k })} placeholder={k} onChange={(e) => setCols((c) => ({ ...c, [k]: e.target.value }))} />
              ))}
            </span>
            <button type="submit" className="t3-btn t3-btn--sm" disabled={busy}>{t("srcs.save")}</button><Info text={t("srcs.registerHint")} />
          </form>
        </dd>
      </div>
      <div className="today-add-row">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onRead}>{t("srcs.readNow")}</button>
        {result && <span className="hint" role="status">{result}</span>}
      </div>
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
  const [srcs, setSrcs] = useState<AssistantTaskSources>();
  const [readResult, setReadResult] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const projectId = app.projectId;
  const load = useCallback(() => {
    core.call("assistant.settings.get", {}).then(setSettings, (e: Error) => setError(e.message));
    // Refused while the assistant is off: then the brief and the week have no place here.
    core.call("assistant.brief.get", {}).then(setBrief, () => setBrief(undefined));
    core.call("assistant.week.set", {}).then(setWeek, () => setWeek(undefined));
    if (projectId) core.call("assistant.sources", { projectId }).then(setSources, () => setSources([]));
    if (projectId) core.call("assistant.taskSources.get", { projectId }).then(setSrcs, () => setSrcs(undefined));
    else setSources(null);
  }, [core, projectId]);
  // Also when the switch changed on the Features page: this page stays mounted.
  const switches = useFeatures().rows?.filter((r) => r.id.startsWith("assistant")).map((r) => (r.on ? "1" : "0")).join("");
  useEffect(load, [load, switches]);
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
      {srcs && projectId && (
        <TaskSourcesPanel
          data={srcs} busy={busy} {...(readResult ? { result: readResult } : {})}
          onMcp={(serverId, on) => void run(() => core.call("assistant.taskSources.set", { projectId, mcp: { serverId, on } }))}
          onAccAdd={(link) => void run(() => core.call("assistant.taskSources.set", { projectId, accAdd: link }))}
          onAccRemove={(folderId) => void run(() => core.call("assistant.taskSources.set", { projectId, accRemove: folderId }))}
          onRegister={(register) => void run(() => core.call("assistant.taskSources.set", { projectId, register }))}
          onRead={() => void run(async () => {
            const r = await core.call("assistant.taskSources.read", { projectId });
            setReadResult([t("srcs.readResult", { count: r.signals }), ...r.notes].join(" "));
          })}
        />
      )}
      {week && <WeekSettingsPanel data={week} busy={busy} onSave={(patch) => void run(() => core.call("assistant.week.set", patch))} />}
    </>
  );
}
