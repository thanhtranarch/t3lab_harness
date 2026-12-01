/**
 * Minimise / maximise / close for the app's own title bar. Shown only when the window has no
 * system title bar (Windows, see src-tauri/src/lib.rs); macOS, Linux and the browser demo keep
 * theirs and render nothing here.
 */
import { useEffect, useState } from "react";
import { inShell } from "../core/secrets";
import { useT } from "../i18n";

type AppWindow = Awaited<ReturnType<typeof load>>;

async function load() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export function WindowControls() {
  const t = useT();
  const [win, setWin] = useState<AppWindow>();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!inShell()) return;
    let off: (() => void) | undefined;
    let gone = false;
    void (async () => {
      const w = await load();
      if (gone || (await w.isDecorated())) return;
      setWin(w);
      setMaximized(await w.isMaximized());
      off = await w.onResized(async () => setMaximized(await w.isMaximized()));
      if (gone) off();
    })();
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  if (!win) return null;
  const maxLabel = maximized ? t("app.windowRestore") : t("app.windowMaximize");
  return (
    <div className="win-controls">
      <button className="win-btn" title={t("app.windowMinimize")} aria-label={t("app.windowMinimize")} onClick={() => void win.minimize()}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" /></svg>
      </button>
      <button className="win-btn" title={maxLabel} aria-label={maxLabel} onClick={() => void win.toggleMaximize()}>
        {maximized ? (
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" /></svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5h9v9h-9z" /></svg>
        )}
      </button>
      <button className="win-btn win-btn--close" title={t("app.windowClose")} aria-label={t("app.windowClose")} onClick={() => void win.close()}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
      </button>
    </div>
  );
}
