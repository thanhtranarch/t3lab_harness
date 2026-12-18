/**
 * Settings → Local model (roadmap/q-local-model.md, LM03, LM05, LM17): the free model on this PC.
 * Packs come from a pack list (the newest release or an imported file), models from the server's own
 * list: there is no model id in this file. Nothing downloads without a click here or in the first run.
 */
import { isLocalWhere, type LocalModelChoice, type LocalModelSettings as Settings, type LocalModelState, type LocalPackView, type LocalProbe, type ProviderAccount } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient } from "../core/client";
import { shellHardware } from "../core/shell";
import { useCore } from "../core/useCore";
import { useActiveInterval } from "../core/viewActive";
import { useT, t as tr } from "../i18n";
import { FolderField } from "./FolderField";
import { chipPercent } from "./LocalPackChip";
import { ModelSlotsPanel } from "./ModelSlotsPanel";

const GB = 1024 ** 3;
export const fmtSize = (n: number) => (n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

/** The Shell's probe, cut to what the Core uses; undefined in a browser (the Core then reads its own memory). */
export async function localProbe(): Promise<LocalProbe | undefined> {
  const hw = shellHardware();
  if (!hw) return undefined;
  try {
    const p = await hw.probe();
    return {
      totalRamBytes: p.totalRamBytes,
      freeRamBytes: p.freeRamBytes,
      gpus: p.gpus.map((g) => ({ name: g.name.slice(0, 300), dedicatedVramBytes: g.dedicatedVramBytes, integrated: g.integrated })),
      freeDiskBytes: p.freeDiskBytes,
      meteredNetwork: p.meteredNetwork,
    };
  } catch {
    return undefined;
  }
}

/** True while something downloads or waits: the view then reads the state every 2 s. */
export function localBusy(s: LocalModelState | undefined): boolean {
  return !!s && (s.packs.some((p) => p.state === "downloading" || p.state === "queued") || s.pulls.some((p) => p.state === "pulling"));
}


/** The local-model state, read again every 2 s while something downloads. */
export function useLocalModel(core: CoreClient | undefined, initial?: LocalModelState) {
  const [state, setState] = useState<LocalModelState | undefined>(initial);
  const [error, setError] = useState<string>();
  const probe = useRef<LocalProbe | undefined>();
  const refresh = useCallback(async () => {
    if (!core) return;
    try {
      setState(await core.call("localModel.state", probe.current ? { probe: probe.current } : {}));
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [core]);
  useEffect(() => {
    void localProbe().then((p) => {
      probe.current = p;
      void refresh();
    });
  }, [refresh]);
  // Only while something downloads, and only while the view is on screen.
  useActiveInterval(() => void refresh(), 2000, localBusy(state));
  /** Runs a call that returns the new state, and shows its error. */
  const act = useCallback(async (call: () => Promise<LocalModelState | { state: LocalModelState }>) => {
    try {
      const r = await call();
      setState("state" in r && !("settings" in r) ? r.state : (r as LocalModelState));
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  return { state, error, setError, refresh, act };
}

export function packStateText(p: LocalPackView): string {
  if (p.state === "installed") return tr("lm.stInstalled");
  if (p.state === "downloading") return tr("lm.stDownloading", { pct: p.size ? Math.floor((p.done / p.size) * 100) : 0 });
  if (p.state === "queued") return tr("lm.stQueued");
  if (p.state === "paused") return tr("lm.stPaused", { pct: p.size ? Math.floor((p.done / p.size) * 100) : 0 });
  if (p.state === "partial") return tr("lm.stPartial", { pct: p.size ? Math.floor((p.done / p.size) * 100) : 0 });
  return tr("lm.stNotInstalled");
}

function PackRow({ p, policyOk, onInstall, onPause, onRemove }: { p: LocalPackView; policyOk: boolean; onInstall: () => void; onPause: () => void; onRemove: () => void }) {
  const t = useT();
  const pct = p.size ? Math.floor((p.done / p.size) * 100) : 0;
  const can = policyOk && p.allowed;
  return (
    <li className="lm-pack t3-card">
      <div className="lm-pack-head">
        <strong>{p.title}</strong>
        <span className="t3-faint t3-data">{fmtSize(p.size)}</span>
        <span className="t3-faint">{t(`lm.stage_${p.stage}`)}</span>
      </div>
      <p className="t3-faint hint">
        {t("lm.packMeta", { license: p.license.name, ram: p.minRamGb })}
        {p.fits === false && <>, <span className="err">{t("lm.notFit")}</span></>}
        {!p.allowed && <>, {t("lm.notAllowed")}</>}
      </p>
      <p className="hint" aria-live="polite">{packStateText(p)}{p.error ? `. ${p.error}` : ""}</p>
      {(p.state === "downloading" || p.state === "paused" || p.state === "partial") && <progress className="lm-progress" max={100} value={pct} aria-label={t("lm.progressOf", { title: p.title })} />}
      <div className="welcome-actions">
        {(p.state === "not-installed" || p.state === "partial" || p.state === "paused") && (
          <button type="button" className="t3-btn t3-btn--sm" disabled={!can} onClick={onInstall}>{p.state === "not-installed" ? t("lm.install") : t("lm.resume")}</button>
        )}
        {(p.state === "downloading" || p.state === "queued") && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onPause}>{t("lm.pause")}</button>}
        {(p.state === "installed" || p.state === "partial" || p.state === "paused") && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onRemove}>{t("common.remove")}</button>}
      </div>
    </li>
  );
}

/** Settings → Local model. */
export function LocalModelSettings({ initial }: { initial?: LocalModelState } = {}) {
  const t = useT();
  const core = useCore();
  const { state, error, setError, act, refresh } = useLocalModel(core, initial);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [importPath, setImportPath] = useState("");
  const [importNote, setImportNote] = useState<string>();
  const [pullAccount, setPullAccount] = useState("");
  const [pullModel, setPullModel] = useState("");
  const [ctx, setCtx] = useState("16384");
  const [note, setNote] = useState<string>();
  useEffect(() => {
    core.call("providers.list", {}).then((a) => setAccounts(a), () => {});
  }, [core]);
  const ollamas = accounts.filter((a) => a.kind === "ollama" && isLocalWhere(a.where));
  const locals = accounts.filter((a) => (a.kind === "ollama" || a.id === "builtin") && isLocalWhere(a.where));
  useEffect(() => {
    if (!pullAccount && ollamas[0]) setPullAccount(ollamas[0].id);
  }, [ollamas, pullAccount]);
  if (!state) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-faint hint">{t("common.loading")}</p>;
  const s = state.settings;
  const save = (patch: Partial<Settings>) => act(() => core.call("localModel.setSettings", patch));
  const num = (key: "keepLoadedChatMinutes" | "keepLoadedMinutes" | "maxKBps" | "slowFirstTokenSec", max: number) => (
    <input className="t3-input t3-data lm-num" type="number" min={0} max={max} aria-label={t(`lm.${key}`)} value={s[key]}
      onChange={(e) => { const n = Math.round(Number(e.target.value)); if (Number.isFinite(n) && n >= 0 && n <= max) void save({ [key]: n }); }} />
  );
  const policyOk = state.policy.allowed;
  const advice = state.advice;
  const doImport = async (path: string) => {
    setImportNote(undefined);
    try {
      const r = await core.call("localModel.importPacks", { path });
      await act(async () => r.state);
      setImportNote(r.imported.length
        ? t("lm.imported", { list: r.imported.join(", ") }) + (r.skipped.length ? ` ${t("lm.skipped", { list: r.skipped.map((x) => `${x.id} (${x.reason})`).join("; ") })}` : "")
        : t("lm.importedNone", { list: r.skipped.map((x) => `${x.id} (${x.reason})`).join("; ") || "—" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const warm = async (accountId: string, model: string) => {
    setNote(undefined);
    try {
      const w = await core.call("localModel.warm", { accountId, model });
      setNote(w.alreadyLoaded ? t("lm.warmAlready", { model, min: w.keepMinutes }) : t("lm.warmDone", { model, sec: Math.round(w.ms / 100) / 10, min: w.keepMinutes }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="local-model">
      <p className="t3-faint hint">{t("lm.lead")}</p>
      {!policyOk && <p className="hint" role="note">{t("lm.policyOff")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}

      <div className="prov-row">
        <dt className="t3-label">{t("lm.choice")}</dt>
        <dd>
          <select aria-label={t("lm.choice")} value={s.choice ?? ""} onChange={(e) => void save({ choice: e.target.value as LocalModelChoice })}>
            {!s.choice && <option value="">{t("lm.choiceUnset")}</option>}
            <option value="local">{t("lm.choiceLocal")}</option>
            <option value="cloud">{t("lm.choiceCloud")}</option>
            <option value="both">{t("lm.choiceBoth")}</option>
          </select>
        </dd>
      </div>

      <div className="prov-row">
        <dt className="t3-label">{t("lm.thisPc")}</dt>
        <dd>
          {advice ? (
            <p className="hint">
              {t("lm.adviceLine", { tier: advice.tierTitle, ram: advice.totalRamGb, free: advice.freeRamGb })}
              {advice.advised ? ` ${t("lm.advised", { name: advice.advised.name, size: advice.advised.sizeGb })}` : ` ${t("lm.adviceNone")}`}
              {advice.cloudAdvised && ` ${t("lm.cloudAdvised")}`}
            </p>
          ) : <p className="t3-faint hint">{t("lm.adviceUnknown")}</p>}
          <p className="t3-faint hint">{t(state.builtin.state === "not-installed" ? "lm.builtin_notInstalled" : `lm.builtin_${state.builtin.state}`)}{state.builtin.error ? `. ${state.builtin.error}` : ""}</p>
        </dd>
      </div>

      <h3 className="t3-title lm-sub">{t("lm.packs")}</h3>
      <p className="t3-faint hint">
        {state.manifest.source === "none" ? t("lm.listNone") : t("lm.listFrom", { source: t(state.manifest.source === "release" ? "lm.srcRelease" : "lm.srcFile"), at: state.manifest.at ? new Date(state.manifest.at).toLocaleString() : "—" })}
        {state.manifest.error && <>, <span className="err">{state.manifest.error}</span></>}
      </p>
      <div className="welcome-actions">
        <button type="button" className="t3-btn t3-btn--sm" disabled={!policyOk || state.policy.source === "share"} title={state.policy.source === "share" ? t("lm.shareOnly") : undefined}
          onClick={() => void act(() => core.call("localModel.refreshManifest", {}))}>{t("lm.checkPacks")}</button>
      </div>
      {state.packs.length > 0 && (
        <ul className="lm-packs">
          {state.packs.map((p) => (
            <PackRow key={p.id} p={p} policyOk={policyOk && state.policy.source !== "share"}
              onInstall={() => void act(() => core.call("localModel.installPack", { packId: p.id }))}
              onPause={() => void act(() => core.call("localModel.pausePack", { packId: p.id }))}
              onRemove={() => void act(() => core.call("localModel.removePack", { packId: p.id }))} />
          ))}
        </ul>
      )}

      <div className="prov-row">
        <dt className="t3-label">{t("lm.import")}</dt>
        <dd>
          <p className="t3-faint hint">{t("lm.importHint")}</p>
          <FolderField value={importPath} onChange={setImportPath} aria-label={t("lm.import")} disabled={!policyOk} />
          <div className="welcome-actions">
            <button type="button" className="t3-btn t3-btn--sm" disabled={!policyOk || !importPath.trim()} onClick={() => void doImport(importPath.trim())}>{t("lm.importBtn")}</button>
            {state.shareFolder && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!policyOk} onClick={() => void doImport(state.shareFolder!)}>{t("lm.importShare")}</button>
            )}
          </div>
          {importNote && <p className="hint" role="status">{importNote}</p>}
        </dd>
      </div>

      <h3 className="t3-title lm-sub">{t("lm.loading")}</h3>
      <div className="prov-row">
        <dt className="t3-label">{t("lm.warmOnOpen")}</dt>
        <dd><button type="button" className="t3-switch" role="switch" aria-checked={s.warmOnOpen} aria-label={t("lm.warmOnOpen")} onClick={() => void save({ warmOnOpen: !s.warmOnOpen })} /><p className="t3-faint hint">{t("lm.warmHint")}</p></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("lm.keepLoadedChatMinutes")}</dt>
        <dd><span className="guard-num">{num("keepLoadedChatMinutes", 24 * 60)}<span className="t3-faint">{t("lm.min")}</span></span></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("lm.keepLoadedMinutes")}</dt>
        <dd><span className="guard-num">{num("keepLoadedMinutes", 24 * 60)}<span className="t3-faint">{t("lm.min")}</span></span></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("lm.maxKBps")}</dt>
        <dd><span className="guard-num">{num("maxKBps", 10_000_000)}<span className="t3-faint">KB/s</span></span><p className="t3-faint hint">{t("lm.maxKBpsHint")}</p></dd>
      </div>
      <div className="prov-row">
        <dt className="t3-label">{t("lm.slowFirstTokenSec")}</dt>
        <dd><span className="guard-num">{num("slowFirstTokenSec", 3600)}<span className="t3-faint">s</span></span><p className="t3-faint hint">{t("lm.slowHint")}</p></dd>
      </div>
      {locals.length > 0 && <LoadNow accounts={locals} onWarm={warm} />}
      {locals.length > 0 && (
        <div className="prov-row">
          <dt className="t3-label">{t("auto.localFirst")}</dt>
          <dd>
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => {
              setNote(undefined);
              core.call("autoModel.localFirst", {}).then((s) => setNote(t("auto.localFirstDone", { count: s.assistant.models.length })), (e: Error) => setError(e.message));
            }}>{t("lm.useLocalFirst")}</button>
            <p className="t3-faint hint">{t("auto.localFirstHint")}</p>
          </dd>
        </div>
      )}
      {note && <p className="hint" role="status">{note}</p>}

      <h3 className="t3-title lm-sub">{t("lm.slots")}</h3>
      <ModelSlotsPanel accounts={accounts} />

      {ollamas.length > 0 && (
        <>
          <h3 className="t3-title lm-sub">{t("lm.ollama")}</h3>
          <p className="t3-faint hint">{t("lm.ollamaLead")}</p>
          <div className="prov-row">
            <dt className="t3-label">{t("lm.ollamaModel")}</dt>
            <dd>
              {ollamas.length > 1 && (
                <select aria-label={t("common.provider")} value={pullAccount} onChange={(e) => setPullAccount(e.target.value)}>
                  {ollamas.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              )}
              <input className="t3-input t3-data" aria-label={t("lm.ollamaModel")} placeholder={advice?.advised?.tag ?? t("lm.ollamaPlaceholder")} value={pullModel} onChange={(e) => setPullModel(e.target.value)} />
              <div className="welcome-actions">
                <button type="button" className="t3-btn t3-btn--sm" disabled={!pullAccount || !(pullModel.trim() || advice?.advised?.tag)}
                  onClick={() => void act(() => core.call("localModel.ollamaPull", { accountId: pullAccount, model: pullModel.trim() || advice!.advised!.tag }))}>{t("lm.pull")}</button>
                <input className="t3-input t3-data lm-num" type="number" min={2048} step={1024} aria-label={t("lm.context")} value={ctx} onChange={(e) => setCtx(e.target.value)} />
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!pullAccount || !pullModel.trim() || !(Number(ctx) >= 2048)}
                  onClick={() => {
                    setNote(undefined);
                    core.call("localModel.ollamaContext", { accountId: pullAccount, model: pullModel.trim(), contextTokens: Math.round(Number(ctx)) }).then(
                      (r) => { setNote(t(r.created ? "lm.ctxMade" : "lm.ctxThere", { model: r.model, ctx: r.contextTokens })); void refresh(); },
                      (e: Error) => setError(e.message),
                    );
                  }}>{t("lm.makeContext")}</button>
              </div>
              <p className="t3-faint hint">{t("lm.contextHint", { ctx: advice?.advised?.contextTokens ?? 16384 })}</p>
            </dd>
          </div>
          {state.pulls.length > 0 && (
            <ul className="lm-pulls">
              {state.pulls.map((p) => (
                <li key={`${p.accountId}/${p.model}`} className="hint">
                  <span className="t3-data">{p.model}</span>: {t(`lm.pull_${p.state}`)}
                  {p.state === "pulling" && p.total ? ` ${Math.floor(((p.completed ?? 0) / p.total) * 100)} %` : ""}
                  {p.error ? `. ${p.error}` : ""}
                  {p.state === "pulling" && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void act(() => core.call("localModel.ollamaPullStop", { accountId: p.accountId, model: p.model }))}>{t("common.stop")}</button>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** "Load now" for a model of a local account (the models come from the server's list). */
function LoadNow({ accounts, onWarm }: { accounts: ProviderAccount[]; onWarm: (accountId: string, model: string) => Promise<void> }) {
  const t = useT();
  const core = useCore();
  const [accountId, setAccountId] = useState(accounts[0]!.id);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  useEffect(() => {
    setModels([]);
    core.call("provider.models", { accountId }).then((m) => { setModels(m.map((x) => x.id)); setModel(m[0]?.id ?? ""); }, () => {});
  }, [core, accountId]);
  return (
    <div className="prov-row">
      <dt className="t3-label">{t("lm.loadNow")}</dt>
      <dd>
        <select aria-label={t("common.provider")} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <select aria-label={t("common.model")} value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
          {models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <button type="button" className="t3-btn t3-btn--sm" disabled={!model} onClick={() => void onWarm(accountId, model)}>{t("lm.loadNowBtn")}</button>
      </dd>
    </div>
  );
}

/**
 * First run, step "AI" (Q.4.2): Local / Cloud / Both. Local and Both start the Starter packs at once and ask
 * once about the background packs (QLM10). Cloud only records the choice: the cloud ways stay below it.
 */
export function LocalModelChoice({ onCloud, initial }: { onCloud?: () => void; initial?: LocalModelState }) {
  const t = useT();
  const core = useCore();
  const { state, error, act } = useLocalModel(core, initial);
  const [asked, setAsked] = useState(false);
  if (!state) return error ? <p className="hint err" role="alert">{error}</p> : null;
  if (!state.policy.allowed) return null;
  const s = state.settings;
  const starter = state.packs.filter((p) => p.stage === "starter" && p.allowed && p.fits !== false);
  const standard = state.packs.filter((p) => p.stage === "background" && p.allowed && p.fits !== false);
  const size = starter.reduce((n, p) => n + p.size, 0);
  const pct = chipPercent(state);
  const canDownload = state.policy.source !== "share";
  const choose = async (choice: LocalModelChoice) => {
    await act(() => core.call("localModel.setSettings", { choice }));
    if (choice === "cloud") return onCloud?.();
    let list = starter;
    if (!list.length && canDownload) {
      const next = await core.call("localModel.refreshManifest", {}).catch(() => undefined);
      if (next) await act(async () => next);
      list = (next?.packs ?? []).filter((p) => p.stage === "starter" && p.allowed && p.fits !== false);
    }
    if (!canDownload) return;
    for (const p of list) if (p.state !== "installed") await act(() => core.call("localModel.installPack", { packId: p.id }));
    setAsked(true);
  };
  const background = async (yes: boolean) => {
    await act(() => core.call("localModel.setSettings", { backgroundPacks: yes ? "yes" : "no" }));
    if (yes) for (const p of standard) if (p.state !== "installed") await act(() => core.call("localModel.installPack", { packId: p.id }));
  };
  const advice = state.advice;
  return (
    <section className="lm-choice t3-card" aria-label={t("lm.firstTitle")}>
      <h3 className="t3-title">{t("lm.firstTitle")}</h3>
      <p className="t3-faint hint">
        {advice?.advised ? t("lm.firstAdvice", { name: advice.advised.name, tier: advice.tierTitle }) : t("lm.firstLead")}
        {size > 0 && ` ${t("lm.firstSize", { size: fmtSize(size) })}`}
      </p>
      <div className="welcome-actions" role="radiogroup" aria-label={t("lm.choice")}>
        {(["local", "both", "cloud"] as const).map((c) => (
          <button key={c} type="button" role="radio" aria-checked={s.choice === c} className={`t3-btn t3-btn--sm${s.choice === c ? " t3-btn--primary" : ""}`} onClick={() => void choose(c)}>
            {t(c === "local" ? "lm.choiceLocal" : c === "cloud" ? "lm.choiceCloud" : "lm.choiceBoth")}
          </button>
        ))}
      </div>
      {!canDownload && s.choice && s.choice !== "cloud" && <p className="hint">{t("lm.firstShare")}</p>}
      {pct !== undefined && <p className="hint" aria-live="polite">{t("lm.chip", { pct })}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      {(asked || s.choice === "local" || s.choice === "both") && canDownload && !s.backgroundPacks && standard.length > 0 && (
        <div className="lm-ask">
          <p className="hint">{t("lm.askBackground", { size: fmtSize(standard.reduce((n, p) => n + p.size, 0)) })}</p>
          <div className="welcome-actions">
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => void background(true)}>{t("lm.askYes")}</button>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void background(false)}>{t("lm.askNo")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
