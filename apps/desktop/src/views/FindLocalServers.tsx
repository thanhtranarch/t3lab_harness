import type { FoundServer, LocalServerKind, LocalServerScan, ProviderAccount } from "@t3lab/protocol";
import { useState } from "react";
import type { CoreClient } from "../core/client";
import { useT } from "../i18n";
import { Info } from "./Sections";

export const KIND_NAME: Record<LocalServerKind, string> = {
  ollama: "Ollama",
  "lm-studio": "LM Studio",
  "llama.cpp": "llama.cpp",
  vllm: "vLLM",
  "openai-compatible": "",
  "built-in": "T3Lab built-in",
};

const GB = 1024 ** 3;
const gb = (bytes: number) => (bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1);

/** The server's name, or "Server at port N" when it does not say which. */
function useServerName() {
  const t = useT();
  return (s: Pick<FoundServer, "kind" | "port">) => KIND_NAME[s.kind] || t("find.serverAtPort", { port: s.port });
}

/** What one scan found: each server with its models, installed or loaded, context and VRAM. */
export function FoundServerList({ scan, adding, onAdd, onOpen }: { scan: LocalServerScan; adding?: number | undefined; onAdd: (s: FoundServer) => void; onOpen: (accountId: string) => void }) {
  const t = useT();
  const name = useServerName();
  if (!scan.servers.length) {
    return (
      <div className="find-none">
        <p>{t("find.none")}</p>
        <p className="t3-faint hint">{t("find.checked", { list: scan.checked.map((c) => `${KIND_NAME[c.kind]} :${c.port}`).join(", ") })}</p>
      </div>
    );
  }
  return (
    <ul className="find-list" aria-label={t("find.results")}>
      {scan.servers.map((s) => {
        const loaded = s.models.filter((m) => m.loaded);
        const vram = loaded.reduce((n, m) => n + (m.vramBytes ?? 0), 0);
        return (
          <li key={s.port} className="find-server t3-card">
            <div className="find-head">
              <b>{name(s)}</b>
              <span className="t3-data t3-faint">127.0.0.1:{s.port}</span>
              {s.version && <span className="t3-tag">{s.version}</span>}
              <span className="find-action">
                {s.accountId ? (
                  <>
                    <span className="t3-status t3-status--ok">{t("find.connected")}</span>
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpen(s.accountId!)}>{t("find.open")}</button>
                  </>
                ) : (
                  <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onAdd(s)} disabled={adding !== undefined}>
                    {adding === s.port ? t("find.adding") : t("find.add")}
                  </button>
                )}
              </span>
            </div>
            <p className="t3-muted hint">
              {t("find.counts", { installed: s.models.length, loaded: loaded.length })}
              {vram > 0 && <> {t("find.vramTotal", { gb: gb(vram) })}</>}
            </p>
            {s.models.length > 0 && (
              <table className="t3-table find-models">
                <thead>
                  <tr>
                    <th>{t("find.model")}</th>
                    <th>{t("find.state")}</th>
                    <th>{t("find.context")}</th>
                    <th>{t("find.memory")}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.models.map((m) => (
                    <tr key={m.id}>
                      <td className="t3-data">{m.id}</td>
                      <td>{m.loaded ? <span className="t3-tag">{t("find.loaded")}</span> : <span className="t3-faint">{t(s.kind === "ollama" || s.kind === "lm-studio" ? "find.installed" : "find.listed")}</span>}</td>
                      <td className="t3-data">{m.contextLength ? t("find.tokens", { count: m.contextLength }) : "—"}</td>
                      <td className="t3-data">
                        {m.vramBytes ? t("find.vram", { gb: gb(m.vramBytes) }) : m.sizeBytes ? t("find.onDisk", { gb: gb(m.sizeBytes) }) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Connections → Providers → + Add → Find local servers (owner's yes of 2026-12-11 to question 28).
 * Nothing is looked at until the user presses Find; then the Core asks 127.0.0.1 only.
 */
export function FindLocalServers({ core, onAdded, onOpen }: { core: CoreClient; onAdded: (a: ProviderAccount) => void; onOpen: (accountId: string) => void }) {
  const t = useT();
  const name = useServerName();
  const [scan, setScan] = useState<LocalServerScan>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<number>();
  const [error, setError] = useState<string>();

  const find = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setScan(await core.call("provider.findLocalServers", {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const add = async (s: FoundServer) => {
    setAdding(s.port);
    setError(undefined);
    try {
      const a = await core.call("provider.addServer", { label: t("find.label", { name: name(s) }), baseUrl: s.baseUrl });
      setScan((x) => (x ? { ...x, servers: x.servers.map((y) => (y.port === s.port ? { ...y, accountId: a.id } : y)) } : x));
      onAdded(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(undefined);
    }
  };

  return (
    <div className="server-form t3-card find-servers">
      <Info text={t("find.lead")} />
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void find()} disabled={busy}>
          {busy ? t("find.finding") : scan ? t("find.again") : t("find.find")}
        </button>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      {scan && <FoundServerList scan={scan} adding={adding} onAdd={(s) => void add(s)} onOpen={onOpen} />}
    </div>
  );
}

