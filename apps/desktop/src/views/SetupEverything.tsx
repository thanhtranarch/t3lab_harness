import type { HostAddinId } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { KIND_NAME } from "./FindLocalServers";
import { Info } from "./Sections";
import { everythingFinished, runSetupEverything, type EverythingId, type EverythingItem, type EverythingState } from "./setupAll";

const NAME: Record<EverythingId, MessageKey> = {
  servers: "welcome.allServers",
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
 * Set up everything (V06, UX02): one button that adds the model servers of this PC and installs the add-ins, the file reader and the search model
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
        findServers: () => core.call("provider.findLocalServers", {}),
        addServer: (s) => core.call("provider.addServer", { label: t("find.label", { name: KIND_NAME[s.kind] || t("find.serverAtPort", { port: s.port }) }), baseUrl: s.baseUrl }),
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
          noServer: t("welcome.allNoServer"),
          servers: (count) => t("welcome.allServersFound", { count }),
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
      <span className="t3-label">{t("welcome.allTitle")}<Info text={t("welcome.allLead")} more={t("welcome.allKeys")} /></span>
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
    </section>
  );
}
