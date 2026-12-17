import { useEffect, useState } from "react";
import { getWebClient } from "../core/client";
import { useT } from "../i18n";
import { latestInstaller, newer } from "./release";

/**
 * Update notices of the web shell (roadmap/ws-web-shell.md):
 * - the page: a new build is on the web (version.json differs from this page's build). Reload.
 * - the Core: a newer release is on GitHub. "Update now" asks the Shell to install it.
 * Checked at start and every 30 minutes (the page) or 6 hours (the Core).
 */
const PAGE_EVERY_MS = 30 * 60 * 1000;
const CORE_EVERY_MS = 6 * 60 * 60 * 1000;

export async function pageBuildChanged(current: string, f: (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "json">> = (u, i) => fetch(u, i)): Promise<boolean> {
  if (!current) return false;
  try {
    const res = await f("/version.json", { cache: "no-store" });
    if (!res.ok) return false;
    const v = (await res.json()) as { build?: unknown };
    return typeof v.build === "string" && v.build !== current;
  } catch {
    return false;
  }
}

export function WebShellNotices({ coreVersion }: { coreVersion: string }) {
  const t = useT();
  const [page, setPage] = useState(false);
  const [coreNew, setCoreNew] = useState<string>();
  const [hidden, setHidden] = useState(false);
  const [note, setNote] = useState<string>();

  useEffect(() => {
    const build = import.meta.env.VITE_BUILD_ID ?? "";
    const check = () => void pageBuildChanged(build).then((c) => c && setPage(true));
    const id = setInterval(check, PAGE_EVERY_MS);
    check();
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const check = () => void latestInstaller().then((d) => d && newer(d.version, coreVersion) && setCoreNew(d.version));
    const id = setInterval(check, CORE_EVERY_MS);
    check();
    return () => clearInterval(id);
  }, [coreVersion]);

  if (hidden || (!page && !coreNew)) return null;
  const updateCore = async () => {
    const core = getWebClient();
    if (!core) return;
    try {
      const r = await core.call("shell.updateNow", {});
      setNote(r.sent ? t("webshell.coreUpdating") : t("webshell.coreNoShell"));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="webshell-notice t3-tile" role="status">
      {page && (
        <p>
          {t("webshell.pageNew")}{" "}
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => location.reload()}>{t("webshell.reload")}</button>
        </p>
      )}
      {coreNew && (
        <p>
          {t("webshell.coreNew", { version: coreNew, current: coreVersion })}{" "}
          <button className="t3-btn t3-btn--sm" onClick={() => void updateCore()}>{t("webshell.updateNow")}</button>
        </p>
      )}
      {note && <p className="t3-faint">{note}</p>}
      <button className="t3-btn t3-btn--ghost t3-btn--sm webshell-notice-close" aria-label={t("common.close")} onClick={() => setHidden(true)}>
        <i className="codicon codicon-close" />
      </button>
    </div>
  );
}
