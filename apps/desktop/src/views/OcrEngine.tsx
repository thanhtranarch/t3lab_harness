import type { OcrStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<OcrStatus["state"], [string, string]> = {
  unavailable: ["t3-status--err", "Not available"],
  "not-installed": ["t3-status--ring", "Not installed"],
  installing: ["t3-status--run", "Installing"],
  ready: ["t3-status--ok", "Installed"],
  running: ["t3-status--ok", "Running"],
};

/** OCR engine state; polls while an install runs. */
export function useOcrStatus(): { status: OcrStatus | undefined; install: () => Promise<void>; refresh: () => void } {
  const core = useCore();
  const [status, setStatus] = useState<OcrStatus>();
  const refresh = useCallback(() => void core.call("ocr.status", {}).then(setStatus).catch(() => {}), [core]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (status?.state !== "installing") return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [status?.state, refresh]);
  const install = useCallback(async () => {
    setStatus((s) => ({ ...(s ?? {}), state: "installing", detail: "Starting" }));
    setStatus(await core.call("ocr.install", {}));
  }, [core]);
  return { status, install, refresh };
}

/** Explains the OCR engine and installs it when the user asks (the only time it downloads). */
export function OcrEngine({ compact = false, ocr }: { compact?: boolean; ocr?: ReturnType<typeof useOcrStatus> }) {
  // A view that also acts on the status passes its own, so both see the same state.
  const own = useOcrStatus();
  const { status, install } = ocr ?? own;
  const [cls, label] = status ? STATE[status.state] : ["t3-status--ring", "Checking"];
  const canInstall = status?.state === "not-installed";
  return (
    <section className={compact ? "ocr-engine ocr-engine--compact" : "ocr-engine t3-card"} aria-label="OCR engine">
      <div className="ocr-head">
        <span className="t3-label">OCR engine</span>
        <span className={`t3-status ${cls}`}>{label}</span>
      </div>
      <p className="t3-muted hint">
        Reads the text of scanned sheets on this PC (RapidOCR, PP-OCRv6 models). Nothing leaves the PC. The first install downloads a private Python and the OCR packages, about 150 MB, and uses about 500 MB of disk in the data folder. No admin rights needed.
      </p>
      {status?.detail && status.state !== "ready" && status.state !== "running" && <p className="t3-faint hint">{status.detail}</p>}
      {status?.error && <p className="hint err" role="alert">{status.error}</p>}
      {status?.state === "installing" && status.log && status.log.length > 0 && <pre className="t3-data ocr-log">{status.log.slice(-6).join("\n")}</pre>}
      {canInstall && (
        <div>
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void install()}>Install OCR engine</button>
        </div>
      )}
    </section>
  );
}
