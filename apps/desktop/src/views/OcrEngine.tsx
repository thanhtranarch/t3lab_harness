import type { OcrStatus, WorkerExtra, WorkerExtraId } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { Lead } from "./Sections";

const STATE_KEY: Record<OcrStatus["state"], [string, MessageKey]> = {
  unavailable: ["t3-status--err", "ocr.unavailable"],
  "not-installed": ["t3-status--ring", "settings.notInstalled"],
  installing: ["t3-status--run", "ocr.installing"],
  ready: ["t3-status--ok", "settings.installed"],
  running: ["t3-status--ok", "common.running"],
};

const EXTRA_NOTE: Record<WorkerExtraId, MessageKey> = {
  formats: "ocr.noteFormats",
  umap: "ocr.noteUmap",
};

export const mb = (bytes?: number) => (bytes ? `${Math.max(1, Math.round(bytes / 1_000_000))} MB` : "");

/** Knowledge worker state; polls while an install runs. */
export function useOcrStatus(): { status: OcrStatus | undefined; install: (extras?: WorkerExtraId[]) => Promise<void>; refresh: () => void } {
  const core = useCore();
  const [status, setStatus] = useState<OcrStatus>();
  const refresh = useCallback(() => void core.call("ocr.status", {}).then(setStatus).catch(() => {}), [core]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (status?.state !== "installing") return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [status?.state, refresh]);
  const install = useCallback(
    async (extras?: WorkerExtraId[]) => {
      setStatus((s) => ({ ...(s ?? {}), state: "installing", detail: "Starting" }));
      setStatus(await core.call("ocr.install", extras ? { extras } : {}));
    },
    [core],
  );
  return { status, install, refresh };
}

/** One optional part: what it is, its size, and a switch (the click is the only time it downloads). */
export function WorkerExtraRow({ extra, busy, onToggle }: { extra: WorkerExtra; busy: boolean; onToggle: (on: boolean) => void }) {
  const t = useT();
  const size = [extra.download ? t("ocr.download", { size: mb(extra.download) }) : "", extra.diskMb ? t("ocr.onDisk", { n: extra.diskMb }) : ""].filter(Boolean).join(", ");
  return (
    <div className="worker-extra">
      <label className="kb-radio">
        <input type="checkbox" checked={extra.installed} disabled={busy} onChange={(e) => onToggle(e.target.checked)} aria-label={extra.label} />
        <span className="worker-extra-name">{extra.label}</span>
        {extra.installed ? <span className="t3-status t3-status--ok">{t("settings.installed")}</span> : <span className="t3-faint t3-data">{size}</span>}
      </label>
      <p className="t3-muted hint">{t(EXTRA_NOTE[extra.id])}</p>
    </div>
  );
}

/**
 * The knowledge worker (Python, installed by uv on the user's click): OCR, the built-in embedding
 * model, and optional parts the user turns on (CAD/IFC formats, UMAP), each with its size.
 */
export function OcrEngine({ compact = false, ocr }: { compact?: boolean; ocr?: ReturnType<typeof useOcrStatus> }) {
  const t = useT();
  // A view that also acts on the status passes its own, so both see the same state.
  const own = useOcrStatus();
  const { status, install } = ocr ?? own;
  const [cls, labelKey] = status ? STATE_KEY[status.state] : ["t3-status--ring", "ocr.checking" as MessageKey];
  const label = t(labelKey);
  const canInstall = status?.state === "not-installed";
  const installed = status?.state === "ready" || status?.state === "running";
  const extras = status?.extras ?? [];
  const toggle = (id: WorkerExtraId, on: boolean) => {
    const now = new Set(extras.filter((e) => e.installed).map((e) => e.id));
    if (on) now.add(id);
    else now.delete(id);
    void install([...now]);
  };
  return (
    <section className={compact ? "ocr-engine ocr-engine--compact" : "ocr-engine t3-card"} aria-label={t("ocr.worker")}>
      <div className="ocr-head">
        <span className="t3-label">{compact ? t("ocr.engine") : t("ocr.worker")}</span>
        <span className={`t3-status ${cls}`}>{label}</span>
      </div>
      <Lead hint text={t("ocr.lead")} />
      {status?.detail && status.state !== "ready" && status.state !== "running" && <p className="t3-faint hint">{status.detail}</p>}
      {status?.error && <p className="hint err" role="alert">{status.error}</p>}
      {status?.state === "installing" && status.log && status.log.length > 0 && <pre className="t3-data ocr-log">{status.log.slice(-6).join("\n")}</pre>}
      {canInstall && (
        <div>
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void install()}>{t("ocr.installWorker")}</button>
        </div>
      )}
      {!compact && extras.length > 0 && (
        <div className="worker-extras">
          <span className="t3-label">{t("ocr.optional")}</span>
          {!installed && status?.state !== "installing" && <p className="t3-faint hint">{t("ocr.alsoInstalls")}</p>}
          {extras.map((e) => (
            <WorkerExtraRow key={e.id} extra={e} busy={status?.state === "installing" || status?.state === "unavailable"} onToggle={(on) => toggle(e.id, on)} />
          ))}
        </div>
      )}
    </section>
  );
}
