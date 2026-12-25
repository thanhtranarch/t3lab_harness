import { useEffect, useRef, useState } from "react";
import { shellSetup, type SetupCheckRow, type SetupFix, type ShellSetup } from "../core/shell";
import { loadWholeLanguage, useT, type MessageKey } from "../i18n";

/**
 * "Check set-up" (roadmap/o-rust-perf.md O20): what the Shell found (src-tauri/src/setup_check.rs),
 * with one Fix for each failed check. It needs no Core. A restarted Core has a new token, so the
 * window reloads when the dialog closes after one.
 */
const NAME: Record<SetupCheckRow["id"], MessageKey> = {
  core: "setupCheck.core",
  port: "setupCheck.port",
  pairing: "setupCheck.pairing",
  login: "setupCheck.login",
  node: "setupCheck.node",
  disk: "setupCheck.disk",
};

const FIX: Record<SetupFix, MessageKey> = {
  restartCore: "setupCheck.restartCore",
  pairAgain: "setupCheck.pairAgain",
  loginStart: "setupCheck.loginStart",
  unblockNode: "setupCheck.unblockNode",
  getInstaller: "setupCheck.getInstaller",
  freeSpace: "setupCheck.freeSpace",
};

const STATE: Record<SetupCheckRow["state"], { cls: string; key: MessageKey }> = {
  ok: { cls: "t3-status t3-status--ok", key: "setupCheck.ok" },
  fail: { cls: "t3-status t3-status--err", key: "setupCheck.fail" },
  skip: { cls: "t3-faint", key: "setupCheck.skip" },
};

export const restartsCore = (fix: SetupFix) => fix === "restartCore" || fix === "unblockNode";

export function SetupCheckTable({ rows, busy, onFix }: { rows: readonly SetupCheckRow[]; busy: boolean; onFix: (fix: SetupFix) => void }) {
  const t = useT();
  return (
    <table className="t3-table">
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>{t(NAME[r.id])}</td>
            <td><span className={STATE[r.state].cls}>{t(STATE[r.state].key)}</span></td>
            <td className="t3-data">{r.detail}</td>
            <td className="row-actions">
              {r.fix && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onFix(r.fix!)}>{t(FIX[r.fix])}</button>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SetupCheckDialog({ onClose, shell = shellSetup() }: { onClose: () => void; shell?: ShellSetup | undefined }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<SetupCheckRow[]>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const restarted = useRef(false);

  const run = (f: () => Promise<SetupCheckRow[]>) => {
    setBusy(true);
    setError(undefined);
    f().then(setRows, (e: unknown) => setError(String(e))).finally(() => setBusy(false));
  };
  useEffect(() => {
    // With the Core down the rest of the language may not be loaded yet.
    void loadWholeLanguage().catch(() => {});
    dialog.current?.showModal();
    if (shell) run(shell.check);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fix = (f: SetupFix) => {
    if (!shell) return;
    if (restartsCore(f)) restarted.current = true;
    run(() => shell.fix(f));
  };
  const close = () => {
    if (restarted.current) location.reload();
    else onClose();
  };

  return (
    <dialog ref={dialog} className="proj-dialog" aria-labelledby="setup-check-title" onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
      <div className="proj-dialog-form">
        <div className="proj-dialog-head">
          <h2 id="setup-check-title" className="t3-title">{t("setupCheck.title")}</h2>
          <button type="button" className="t3-icon-btn" aria-label={t("common.close")} onClick={close} disabled={busy}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        <div className="proj-dialog-body">
          {rows && <SetupCheckTable rows={rows} busy={busy} onFix={fix} />}
          {busy && <p className="t3-muted" role="status">{t("common.loading")}</p>}
          {error && <p className="hint err" role="alert">{error}</p>}
        </div>
        <div className="proj-dialog-foot">
          <span className="grow" />
          <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !shell} onClick={() => shell && run(shell.check)}>{t("setupCheck.again")}</button>
        </div>
      </div>
    </dialog>
  );
}
