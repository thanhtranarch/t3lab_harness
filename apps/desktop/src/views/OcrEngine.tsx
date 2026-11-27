import type { OcrStatus, WorkerExtra, WorkerExtraId } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<OcrStatus["state"], [string, string]> = {
  unavailable: ["t3-status--err", "Not available"],
  "not-installed": ["t3-status--ring", "Not installed"],
  installing: ["t3-status--run", "Installing"],
  ready: ["t3-status--ok", "Installed"],
  running: ["t3-status--ok", "Running"],
};

const EXTRA_NOTE: Record<WorkerExtraId, string> = {
  formats: "DXF drawings (ezdxf, MIT), IFC models (ifcopenshell, LGPL-3.0, run as a separate process) and tables in PDFs with a text layer (pdfplumber, MIT): as knowledge sources and as the dxf.inspect, ifc.inspect, ifc.query and tables.extract tools. DWG is not read: export DXF.",
  umap: "UMAP for the vector map in Knowledge (umap-learn, BSD). PCA works without it. Brings numba and scikit-learn; the first map takes a few seconds longer while numba compiles.",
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
  const size = [extra.download ? `${mb(extra.download)} download` : "", extra.diskMb ? `about ${extra.diskMb} MB on disk` : ""].filter(Boolean).join(", ");
  return (
    <div className="worker-extra">
      <label className="kb-radio">
        <input type="checkbox" checked={extra.installed} disabled={busy} onChange={(e) => onToggle(e.target.checked)} aria-label={extra.label} />
        <span className="worker-extra-name">{extra.label}</span>
        {extra.installed ? <span className="t3-status t3-status--ok">Installed</span> : <span className="t3-faint t3-data">{size}</span>}
      </label>
      <p className="t3-muted hint">{EXTRA_NOTE[extra.id]}</p>
    </div>
  );
}

/**
 * The knowledge worker (Python, installed by uv on the user's click): OCR, the built-in embedding
 * model, and optional parts the user turns on (CAD/IFC formats, UMAP), each with its size.
 */
export function OcrEngine({ compact = false, ocr }: { compact?: boolean; ocr?: ReturnType<typeof useOcrStatus> }) {
  // A view that also acts on the status passes its own, so both see the same state.
  const own = useOcrStatus();
  const { status, install } = ocr ?? own;
  const [cls, label] = status ? STATE[status.state] : ["t3-status--ring", "Checking"];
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
    <section className={compact ? "ocr-engine ocr-engine--compact" : "ocr-engine t3-card"} aria-label="Knowledge worker">
      <div className="ocr-head">
        <span className="t3-label">{compact ? "OCR engine" : "Knowledge worker"}</span>
        <span className={`t3-status ${cls}`}>{label}</span>
      </div>
      <p className="t3-muted hint">
        Reads the text of scanned sheets on this PC (RapidOCR, PP-OCRv6 models) and runs the built-in embedding model. Nothing leaves the PC. The first install downloads a private Python and the packages, about 150 MB, and uses about 500 MB of disk in the data folder. No admin rights needed.
      </p>
      {status?.detail && status.state !== "ready" && status.state !== "running" && <p className="t3-faint hint">{status.detail}</p>}
      {status?.error && <p className="hint err" role="alert">{status.error}</p>}
      {status?.state === "installing" && status.log && status.log.length > 0 && <pre className="t3-data ocr-log">{status.log.slice(-6).join("\n")}</pre>}
      {canInstall && (
        <div>
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void install()}>Install knowledge worker</button>
        </div>
      )}
      {!compact && extras.length > 0 && (
        <div className="worker-extras">
          <span className="t3-label">Optional parts</span>
          {!installed && status?.state !== "installing" && <p className="t3-faint hint">Turning one on installs the worker too.</p>}
          {extras.map((e) => (
            <WorkerExtraRow key={e.id} extra={e} busy={status?.state === "installing" || status?.state === "unavailable"} onToggle={(on) => toggle(e.id, on)} />
          ))}
        </div>
      )}
    </section>
  );
}
