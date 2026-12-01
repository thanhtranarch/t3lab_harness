import { useCallback, useEffect, useState } from "react";
import { PROXY_PASSWORD_MASK, proxyCredentials, proxyWithoutCredentials, type NetworkState, type NetworkTestResult, type ProxySettings, type ProxySource } from "@t3lab/protocol";
import { useCore } from "../core/useCore";
import { usePolicy } from "../core/policy";
import { useT, type MessageKey } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { Lead } from "./Sections";
import { FolderField } from "./FolderField";

/** The form's fields: the address without credentials, the user name and a new password (empty keeps the saved one). */
export interface ProxyForm {
  mode: "system" | "manual";
  address: string;
  user: string;
  password: string;
  noProxy: string;
  caFile: string;
  systemCa: boolean;
}

export function formFrom(s: NetworkState["settings"]): ProxyForm {
  const cred = s.url ? proxyCredentials(s.url) : undefined;
  return {
    mode: s.mode,
    address: s.url ? proxyWithoutCredentials(s.url) : "",
    user: cred?.username ?? "",
    password: "",
    noProxy: (s.noProxy ?? []).join("\n"),
    caFile: s.caFile ?? "",
    systemCa: !!s.systemCa,
  };
}

/**
 * The settings the Core takes. The password goes inside the address (the Core moves it to the
 * keychain); •••• asks the Core to keep the saved one.
 */
export function settingsFrom(f: ProxyForm, hasPassword: boolean): ProxySettings {
  const noProxy = f.noProxy.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const tls = { ...(f.caFile.trim() ? { caFile: f.caFile.trim() } : {}), ...(f.systemCa ? { systemCa: true } : {}) };
  if (f.mode === "system") return { mode: "system", ...tls };
  let url = f.address.trim();
  if (url && !/^[a-z]+:\/\//i.test(url)) url = `http://${url}`;
  if (url && f.user.trim()) {
    try {
      const u = new URL(url);
      u.username = f.user.trim();
      const pw = f.password || (hasPassword ? PROXY_PASSWORD_MASK : "");
      if (pw) u.password = pw;
      url = u.href.replace(/\/$/, "");
    } catch {
      // The Core says what is wrong with the address.
    }
  }
  return { mode: "manual", url, ...(noProxy.length ? { noProxy } : {}), ...tls };
}

const SOURCE: Record<ProxySource, MessageKey> = {
  policy: "net.sourcePolicy",
  user: "net.sourceUser",
  env: "net.sourceEnv",
  windows: "net.sourceWindows",
  none: "net.sourceNone",
};

/**
 * Settings → Network (docs/architecture.md 10.4): the system proxy (default) or a manual one with
 * a no-proxy list, and a root certificate file for TLS inspection. Applied at once to model
 * providers, Autodesk, downloads, programs started afterwards and the updater. The IT policy's
 * `proxy` field decides it when set.
 */
export function NetworkSettings() {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const [state, setState] = useState<NetworkState>();
  const [form, setForm] = useState<ProxyForm>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [testUrl, setTestUrl] = useState("https://api.anthropic.com");
  const [test, setTest] = useState<NetworkTestResult | "running">();

  const load = useCallback(() => {
    core.call("network.get", {}).then((s) => {
      setState(s);
      setForm(formFrom(s.settings));
    }, (e: Error) => setError(e.message));
  }, [core]);
  // Again when the IT policy changes (its proxy may come or go).
  useEffect(load, [load, policy]);

  if (!state || !form) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-muted">{t("common.loading")}</p>;
  const managed = state.managed;
  const set = (patch: Partial<ProxyForm>) => {
    setSaved(false);
    setForm({ ...form, ...patch });
  };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const s = await core.call("network.set", { settings: settingsFrom(form, !!state.settings.hasPassword) });
      setState(s);
      setForm(formFrom(s.settings));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const runTest = async () => {
    setTest("running");
    setTest(await core.call("network.test", { url: testUrl.trim() }).catch((e: Error) => ({ ok: false, via: "direct" as const, error: e.message, latencyMs: 0 })));
  };
  const eff = state.effective;

  return (
    <section className="net-settings" aria-labelledby="net-title">
      <h2 className="t3-title section" id="net-title">{t("net.title")}</h2>
      <Lead text={t("net.lead")} />
      <PolicyNote state={policy} show={managed}>{t("net.managed")}</PolicyNote>

      <div className="perm-modes" role="radiogroup" aria-label={t("net.mode")}>
        {(["system", "manual"] as const).map((m) => (
          <label key={m} className="perm-mode" aria-disabled={managed}>
            <input type="radio" name="net-mode" checked={form.mode === m} disabled={managed} onChange={() => set({ mode: m })} />
            <span>
              <span className="perm-mode-name">{t(m === "system" ? "net.system" : "net.manual")}</span>
              <span className="t3-muted">{t(m === "system" ? "net.systemHint" : "net.manualHint")}</span>
            </span>
          </label>
        ))}
      </div>

      {form.mode === "manual" && (
        <div className="net-form">
          <label className="t3-field">
            <span className="t3-label">{t("net.address")}</span>
            <input className="t3-input t3-data" value={form.address} disabled={managed} placeholder="http://proxy.example.com:8080" onChange={(e) => set({ address: e.target.value })} />
          </label>
          <div className="net-row">
            <label className="t3-field">
              <span className="t3-label">{t("net.user")}</span>
              <input className="t3-input" value={form.user} disabled={managed} autoComplete="off" onChange={(e) => set({ user: e.target.value })} />
            </label>
            <label className="t3-field">
              <span className="t3-label">{t("net.password")}</span>
              <input className="t3-input" type="password" value={form.password} disabled={managed || !form.user.trim()} autoComplete="new-password"
                placeholder={state.settings.hasPassword ? t("net.passwordSaved") : ""} onChange={(e) => set({ password: e.target.value })} />
            </label>
          </div>
          <p className="t3-faint hint">{t("net.passwordHint")}</p>
          <label className="t3-field">
            <span className="t3-label">{t("net.noProxy")}</span>
            <textarea className="t3-textarea t3-data" rows={3} value={form.noProxy} disabled={managed} placeholder={"*.corp.example\nfiles.office.lan"} onChange={(e) => set({ noProxy: e.target.value })} />
          </label>
          <p className="t3-faint hint">{t("net.noProxyHint")}</p>
        </div>
      )}

      <h3 className="t3-title section">{t("net.tlsTitle")}</h3>
      <p className="t3-muted">{t("net.tlsLead")}</p>
      <div className="net-form">
        <label className="t3-field">
          <span className="t3-label">{t("net.caFile")}</span>
          <FolderField kind="file" filters={[{ name: "PEM", extensions: ["pem", "crt", "cer"] }]} value={form.caFile} disabled={managed} placeholder="C:\\ProgramData\\Company\\root-ca.pem" onChange={(caFile) => set({ caFile })} />
        </label>
        <div className="guard-switch">
          <button type="button" className="t3-switch" role="switch" aria-checked={form.systemCa} aria-label={t("net.systemCa")} disabled={managed} onClick={() => set({ systemCa: !form.systemCa })} />
          <span>{t("net.systemCa")}</span>
        </div>
      </div>

      {!managed && (
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void save()}>{t("common.save")}</button>
          {saved && <span className="t3-status t3-status--ok" role="status">{t("net.saved")}</span>}
        </div>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}

      <h3 className="t3-title section">{t("net.inUse")}</h3>
      <table className="t3-table">
        <tbody>
          <tr>
            <td>{t("net.proxy")}</td>
            <td className="t3-data">{eff.proxy ?? t("net.direct")}</td>
            <td className="t3-muted">{t(SOURCE[eff.source])}</td>
          </tr>
          {eff.proxy && (
            <tr>
              <td>{t("net.noProxyShort")}</td>
              <td className="t3-data" colSpan={2}>{["localhost", "127.0.0.1", "::1", ...eff.noProxy].join(", ")}</td>
            </tr>
          )}
          <tr>
            <td>{t("net.certificates")}</td>
            <td colSpan={2}>
              {eff.caFile && !eff.caError ? t("net.caLoaded", { count: eff.caCount ?? 0, file: eff.caFile }) : t("net.caDefault")}
              {eff.systemCa ? ` ${t("net.caSystem")}` : ""}
            </td>
          </tr>
        </tbody>
      </table>
      {eff.caError && <p className="hint warn" role="alert">{eff.caError}</p>}
      {eff.pac && <p className="hint warn">{t("net.pac", { pac: eff.pac })}</p>}
      <p className="t3-faint hint">{t("net.restartNote")}</p>

      <h3 className="t3-title section">{t("net.testTitle")}</h3>
      <div className="net-row">
        <input className="t3-input t3-data" aria-label={t("net.testUrl")} value={testUrl} onChange={(e) => setTestUrl(e.target.value)} />
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={test === "running" || !/^https?:\/\//i.test(testUrl.trim())} onClick={() => void runTest()}>{t("net.test")}</button>
      </div>
      <p className="t3-faint hint">{t("net.testHint")}</p>
      {test && test !== "running" && (
        <p className={test.ok ? "hint" : "hint err"} role="status">
          {test.ok
            ? t("net.testOk", { status: test.status ?? 0, via: t(test.via === "proxy" ? "net.viaProxy" : "net.viaDirect"), ms: test.latencyMs })
            : t("net.testFailed", { via: t(test.via === "proxy" ? "net.viaProxy" : "net.viaDirect"), error: test.error ?? "" })}
        </p>
      )}
    </section>
  );
}
