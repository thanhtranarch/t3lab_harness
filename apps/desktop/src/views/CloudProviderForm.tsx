import { useEffect, useState } from "react";
import { CLOUD_PROVIDER_KINDS, CLOUD_PROVIDER_SECRETS, CloudProviderSettingsSchema, cloudCredentialName, type CloudProviderKind, type CloudProviderConnection } from "@t3lab/protocol";
import { useCore } from "../core/useCore";
import { keychain, type Keychain } from "../core/secrets";
import { shellDiag } from "../core/shell";
import { useT, type MessageKey } from "../i18n";

const PROVIDERS = {
  bedrock: { name: "cloud.bedrock", settings: { region: "cloud.region" }, secrets: { accessKey: "cloud.accessKey", secretKey: "cloud.secretKey", sessionToken: "cloud.sessionToken" } },
  vertex: { name: "cloud.vertex", settings: { project: "cloud.project", location: "cloud.location", serviceAccount: "cloud.serviceAccount" }, secrets: { privateKey: "cloud.privateKey" } },
  azure: { name: "cloud.azure", settings: { tenant: "cloud.tenant", client: "cloud.client", subscription: "cloud.subscription", resourceGroup: "cloud.resourceGroup", resource: "cloud.resource" }, secrets: { clientSecret: "cloud.clientSecret" } },
} as const;

// Windows Credential Manager stores each part as UTF-16. Use no more than 2,000 bytes per part.
const PART_LENGTH = 1000;
async function saveSecret(vault: Keychain, names: readonly string[], value: string) {
  for (const [index, name] of names.entries()) {
    const part = value.slice(index * PART_LENGTH, (index + 1) * PART_LENGTH);
    if (part) await vault.set(name, part);
    else await vault.remove(name);
  }
}

/**
 * `only` fixes the provider (the detail pane of one cloud row): no choice list, the form is open
 * with the saved settings. Without it, the list is there ("+ Add" → cloud account).
 */
export function CloudProviderForm({ only }: { only?: CloudProviderKind } = {}) {
  const t = useT();
  const core = useCore();
  const [kind, setKind] = useState<CloudProviderKind | undefined>(only);
  const [saved, setSaved] = useState<CloudProviderConnection[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const [restart, setRestart] = useState(false);
  const [removing, setRemoving] = useState(false);
  const shell = shellDiag();
  const vault = keychain();

  useEffect(() => {
    void core.call("provider.cloudSettings", {}).then((list) => {
      setSaved(list);
      if (only) fill(list, only);
    }, () => setError(true));
  }, [core]); // eslint-disable-line react-hooks/exhaustive-deps

  const fill = (list: CloudProviderConnection[], next: CloudProviderKind | undefined) => {
    setKind(next);
    const connection = list.find((entry) => entry.kind === next);
    const fields = Object.entries(connection ?? {}).filter((entry): entry is [string, string] =>
      entry[0] !== "kind" && entry[0] !== "credentialRef" && typeof entry[1] === "string");
    setSettings(Object.fromEntries(fields));
    setCredentials({});
    setError(false);
    setRemoving(false);
  };
  const open = (next: CloudProviderKind | undefined) => fill(saved, only ?? next);
  if (!vault || !shell) return <p className="t3-muted hint">{t("cloud.dev")}</p>;

  const provider = kind ? PROVIDERS[kind] : undefined;
  const names = kind ? CLOUD_PROVIDER_SECRETS[kind] as Record<string, readonly string[]> : {};
  const parsed = CloudProviderSettingsSchema.safeParse({ ...settings, kind });
  const ready = parsed.success && Object.entries(names).every(([key, keys]) => {
    const value = credentials[key]?.trim() ?? "";
    return (key === "sessionToken" || value.length > 0) && value.length <= keys.length * PART_LENGTH;
  });

  const save = async () => {
    if (!ready || !parsed.success) return;
    setPending(true);
    setError(false);
    try {
      const latest = await core.call("provider.cloudSettings", {});
      const previous = latest.find((entry) => entry.kind === kind);
      const credentialRef = crypto.randomUUID().replaceAll("-", "").toUpperCase();
      // A save publishes its own immutable set after the whole set has reached the vault.
      const staged = Object.entries(names).map(([key, keys]) => ({
        value: credentials[key]?.trim() ?? "",
        names: keys.map((name) => cloudCredentialName(name, credentialRef)),
      }));
      try {
        for (const secret of staged) await saveSecret(vault, secret.names, secret.value);
      } catch (err) {
        // Nothing was published, so these staged keys cannot be in use.
        for (const secret of staged) {
          for (const name of secret.names) await vault.remove(name).catch(() => {});
        }
        throw err;
      }
      await core.call("provider.saveCloudSettings", { settings: parsed.data, credentialRef });
      if (previous?.credentialRef) {
        for (const name of Object.values(names).flat()) await vault.remove(cloudCredentialName(name, previous.credentialRef)).catch(() => {});
      }
      setSaved((entries) => [...entries.filter((p) => p.kind !== kind), { ...parsed.data, credentialRef }]);
      if (only) { setCredentials({}); setRemoving(false); } else open(undefined);
      setRestart(true);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  };

  const remove = async () => {
    if (!kind) return;
    setPending(true);
    setError(false);
    try {
      const latest = await core.call("provider.cloudSettings", {});
      const removed = latest.find((entry) => entry.kind === kind)?.credentialRef;
      await core.call("provider.removeCloudSettings", { kind });
      if (removed) {
        for (const name of Object.values(names).flat()) await vault.remove(cloudCredentialName(name, removed)).catch(() => {});
      }
      setSaved((previous) => previous.filter((p) => p.kind !== kind));
      fill([], only);
      setRestart(true);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  };

  const restartCore = async () => {
    setPending(true);
    setError(false);
    try {
      await shell.restartCore();
      location.reload();
    } catch {
      setError(true);
      setPending(false);
    }
  };

  return (
    <div className="add-server">
      {restart && <p className="t3-muted hint">
        {t("cloud.restartHint")} <button className="t3-btn t3-btn--sm" onClick={() => void restartCore()} disabled={pending}>{t("cloud.restart")}</button>
      </p>}
      {!only && <label className="t3-field">
        <span className="t3-label">{t("cloud.configure")}</span>
        <select className="t3-select" value={kind ?? ""} onChange={(e) => open(CLOUD_PROVIDER_KINDS.find((value) => value === e.target.value))} disabled={pending}>
          <option value="">{t("cloud.choose")}</option>
          {CLOUD_PROVIDER_KINDS.map((value) => <option key={value} value={value}>{t(PROVIDERS[value].name)}</option>)}
        </select>
      </label>}
      {provider && <form className="server-form t3-card" onSubmit={(e) => { e.preventDefault(); if (ready) void save(); else setError(true); }}>
        <p className="t3-muted hint">{t("cloud.storage")}</p>
        {Object.entries(provider.settings).map(([key, label]) => <label key={key} className="t3-field">
          <span className="t3-label">{t(label as MessageKey)}</span>
          <input className="t3-input t3-data" required spellCheck={false} value={settings[key] ?? ""} disabled={pending}
            onChange={(e) => setSettings((values) => ({ ...values, [key]: e.target.value }))} />
        </label>)}
        {Object.entries(provider.secrets).map(([key, label]) => <label key={key} className="t3-field">
          <span className="t3-label">{t(label as MessageKey)}</span>
          <input className="t3-input" type="password" autoComplete="off" required={key !== "sessionToken"} disabled={pending}
            maxLength={(names[key]?.length ?? 1) * PART_LENGTH} value={credentials[key] ?? ""}
            onChange={(e) => setCredentials((values) => ({ ...values, [key]: e.target.value }))} />
        </label>)}
        {kind === "vertex" && <p className="t3-muted hint">{t("cloud.pemHint")}</p>}
        <div className="row-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" type="submit" disabled={pending}>{t("common.save")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" type="button" disabled={pending} onClick={() => open(undefined)}>{t("common.cancel")}</button>
          {saved.some((entry) => entry.kind === kind) && <button className="t3-btn t3-btn--sm" type="button" disabled={pending}
            onClick={() => removing ? void remove() : setRemoving(true)}>{t(removing ? "cloud.confirmRemove" : "common.remove")}</button>}
        </div>
      </form>}
      {error && <p className="hint err" role="alert">{t("cloud.saveError")}</p>}
    </div>
  );
}
