import type { LocalModelState } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import type { CoreClient } from "../core/client";
import { t } from "../i18n";

/** Percent of the packs that download or wait now; undefined when none (Q.4.2: "Local model: 62 %"). */
export function chipPercent(s: Pick<LocalModelState, "packs"> | undefined): number | undefined {
  const active = s?.packs.filter((p) => p.state === "downloading" || p.state === "queued") ?? [];
  if (!active.length) return undefined;
  const size = active.reduce((n, p) => n + p.size, 0);
  return size ? Math.min(99, Math.floor((active.reduce((n, p) => n + p.done, 0) / size) * 100)) : 0;
}

/**
 * The small progress chip in the rail while a model pack downloads (LM03). It reads the state every 5 s
 * while a pack downloads, else every minute; a click opens Settings → Local model. Hidden when none runs.
 */
export function LocalPackChip({ client, onOpen }: { client: CoreClient | null; onOpen: () => void }) {
  const [pct, setPct] = useState<number>();
  useEffect(() => {
    if (!client) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      client.call("localModel.state", {}).then(
        (s) => { if (!stop) { const p = chipPercent(s); setPct(p); timer = setTimeout(read, p === undefined ? 60_000 : 5_000); } },
        () => { if (!stop) timer = setTimeout(read, 60_000); },
      );
    };
    read();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [client]);
  if (pct === undefined) return null;
  const label = t("lm.chip", { pct });
  return (
    <button type="button" className="rail-btn rail-pack t3-data" title={label} onClick={onOpen}>
      <span aria-hidden="true">{pct}%</span>
      <span className="sr-only">{label}</span>
    </button>
  );
}
