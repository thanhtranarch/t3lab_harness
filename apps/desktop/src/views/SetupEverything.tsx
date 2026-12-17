import type { HostAddinId } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { everythingFinished, runSetupEverything, type EverythingId, type EverythingItem, type EverythingState } from "./setupAll";

const NAME: Record<EverythingId, MessageKey> = {
  revit: "welcome.allRevit",
  autocad: "welcome.allAutocad",
  worker: "welcome.allWorker",
  model: "welcome.allModel",
};
const DOT: Record<EverythingState, string> = { waiting: "ring", working: "run", done: "ok", skipped: "ring", failed: "err" };
const STATE: Record<EverythingState, MessageKey> = {
  waiting: "welcome.allWaiting",
  working: "welcome.allWorking",
  done: "welcome.allDone",
  skipped: "welcome.allSkipped",
  failed: "welcome.allFailed",
};

/**
 * Set up everything (V06): one button that installs the add-ins, the file reader and the search model
 * on this PC, then a row per part. AI keys stay a separate step: they are personal and go to the keychain.
 */
export function SetupEverything({ onFinished }: { onFinished?: () => void }) {
  const t = useT();
  const core = useCore();
  const [items, setItems] = useState<EverythingItem[]>();
  const [running, setRunning] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const run = async () => {
    setRunning(true);
    await runSetupEverything(
      {
        hostStatus: () => core.call("hostAddins.status", { probe: false }),
        hostInstall: (id: HostAddinId) => core.call("hostAddins.install", { id }),
        ocrStatus: () => core.call("ocr.status", {}),
        ocrInstall: () => core.call("ocr.install", {}),
        modelStatus: () => core.call("knowledge.localModel", {}),
        modelInstall: () => core.call("knowledge.installLocalModel", {}),
      },
      (next) => live.current && setItems(next),
      {
        stopped: () => !live.current,
        text: {
          restart: (app) => t("welcome.appsRestart", { app }),
          installFailed: t("welcome.appsInstallFailed"),
          notAllowed: t("welcome.allNotAllowed"),
          needsWorker: t("welcome.allNeedsWorker"),
          timedOut: t("welcome.allTimedOut"),
        },
      },
    );
    if (!live.current) return;
    setRunning(false);
    onFinished?.();
  };

  const finished = !!items && everythingFinished(items);
  return (
    <section className="setup-all" aria-label={t("welcome.allTitle")}>
      <span className="t3-label">{t("welcome.allTitle")}</span>
      <p className="t3-faint hint">{t("welcome.allLead")}</p>
      {items && (
        <ul className="setup-all-list" aria-live="polite">
          {items.map((i) => (
            <li key={i.id} data-state={i.state}>
              <span className={`t3-status t3-status--${DOT[i.state]}`} aria-hidden="true" />
              <span className="setup-all-name">{t(NAME[i.id])}</span>
              <span className="setup-all-state t3-faint">
                {i.state === "working" && i.percent !== undefined ? t("welcome.allPercent", { percent: i.percent }) : t(STATE[i.state])}
              </span>
              {i.detail && <span className={`setup-all-detail hint${i.state === "failed" ? " err" : " t3-faint"}`}>{i.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {!finished && (
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={running} title={t("welcome.allButtonTitle")} onClick={() => void run()}>
          {running ? t("welcome.allRunning") : items ? t("welcome.allAgain") : t("welcome.allButton")}
        </button>
      )}
      <p className="t3-faint hint">{t("welcome.allKeys")}</p>
    </section>
  );
}
