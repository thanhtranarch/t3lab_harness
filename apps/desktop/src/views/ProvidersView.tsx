import type { HealthResult, ModelInfo, ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const CRED: Record<ProviderAccount["credential"], string> = {
  env: "Key from the environment",
  keychain: "Key in Windows Credential Manager",
  local: "Runs on this PC, no key",
  none: "Built in, no key",
};

export function ProvidersView() {
  const core = useCore();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [health, setHealth] = useState<Record<string, HealthResult | "checking">>({});
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});

  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts).catch(() => setAccounts([]));
  }, [core]);

  const check = async (id: string) => {
    setHealth((h) => ({ ...h, [id]: "checking" }));
    const r = await core.call("provider.health", { accountId: id }).catch((e: Error) => ({ ok: false, detail: e.message }));
    setHealth((h) => ({ ...h, [id]: r }));
    if (r.ok) core.call("provider.models", { accountId: id }).then((m) => setModels((x) => ({ ...x, [id]: m }))).catch(() => {});
  };

  return (
    <main className="main-span t3-tile scroll-view">
      <h1 className="t3-display">Providers</h1>
      <p className="t3-muted lead">Each agent can use a different provider. Models are listed by the provider itself. To add a key in dev, set it in <span className="t3-data">.env</span>; the desktop app will store keys in Windows Credential Manager.</p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Provider</th>
            <th>Sign-in</th>
            <th>Status</th>
            <th className="n">Models</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            const h = health[a.id];
            return (
              <tr key={a.id}>
                <td>{a.label}</td>
                <td className="t3-muted">{CRED[a.credential]}</td>
                <td>
                  {h === undefined ? <span className="t3-status t3-status--ring">Not checked</span> : h === "checking" ? <span className="t3-status t3-status--run">Checking</span> : (
                    <span className={`t3-status ${h.ok ? "t3-status--ok" : "t3-status--err"}`}>{h.detail ?? (h.ok ? "Connected" : "Failed")}</span>
                  )}
                </td>
                <td className="n">{models[a.id]?.length ?? ""}</td>
                <td style={{ textAlign: "right" }}>
                  <button className="t3-btn t3-btn--sm" onClick={() => void check(a.id)} disabled={h === "checking"}>Check connection</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </main>
  );
}
