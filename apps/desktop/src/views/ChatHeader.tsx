import type { ReactNode } from "react";
import type { ReplayState } from "../core/replay";
import { useT } from "../i18n";

/**
 * The chat's head row (CX02): the replay tag and picker, Export as Markdown and the mini window;
 * the team bar, the planner dock and the replay bar under it (`children`).
 */
export function ChatHeader({ replay, runs, canExport, canShrink, onReplay, onExport, onShrink, children }: {
  replay: ReplayState | null;
  /** Finished runs that can be replayed, oldest first. */
  runs: { runId: string; label: string }[];
  canExport: boolean;
  canShrink: boolean;
  onReplay(runId: string): void;
  onExport(): void;
  onShrink(): void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="chat-top">
      {(!!replay || runs.length > 0 || canExport) && (
        <div className="chat-head">
          {replay && <span className="t3-tag replay-tag">{t("live.replay")}</span>}
          <span className="grow" />
          {!replay && runs.length > 0 && (
            <select className="t3-select replay-pick" aria-label={t("chat.replayRun")} value="" onChange={(e) => { if (e.target.value) onReplay(e.target.value); }}>
              <option value="">{t("chat.replayPick")}</option>
              {[...runs].reverse().map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
            </select>
          )}
          {!replay && canExport && (
            <button className="t3-icon-btn" title={t("chat.exportMd")} aria-label={t("chat.exportMd")} onClick={onExport}>
              <i className="codicon codicon-markdown" aria-hidden="true" />
            </button>
          )}
          {!replay && canShrink && (
            <button className="t3-icon-btn" title={t("chat.shrink")} aria-label={t("chat.shrink")} onClick={onShrink}>
              <i className="codicon codicon-screen-normal" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
