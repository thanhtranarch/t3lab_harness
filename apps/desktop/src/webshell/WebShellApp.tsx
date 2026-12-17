import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { WEB_SHELL_ORIGIN } from "@t3lab/protocol";
import { setWebEndpoint } from "../core/client";
import { useT } from "../i18n";
import { installPrompt, isStandalone, onInstallPrompt, promptInstall } from "../remote/pwa";
import { findCore, loadPairing, takePairingFromLink, type CoreSearch } from "./pairing";
import { desktopOs, latestInstaller, RELEASES_PAGE } from "./release";
import { WebShellNotices } from "./WebShellNotices";

/**
 * The web shell (roadmap/ws-web-shell.md): https://harness.t3lab.space/app. Until a Core on this PC
 * answers with this page's pairing, it shows how to get there ("Use on desktop": download and
 * install the app, which runs the Core; then Connect). Then it starts the full app against that
 * Core. The page looks again every few seconds, so installing or starting the app is enough.
 */
const App = lazy(() => import("../App").then(({ App }) => ({ default: App as ComponentType })));

const POLL_MS = 3000;

export function WebShellApp() {
  const [search, setSearch] = useState<CoreSearch>();
  useEffect(() => {
    takePairingFromLink();
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const r = await findCore(loadPairing());
      if (stop) return;
      setSearch(r);
      if (r.kind !== "ready") timer = setTimeout(() => void look(), POLL_MS);
    };
    void look();
    // A pairing link opened in this tab again (the Shell's "Open"): take it at once.
    const onHash = () => {
      if (takePairingFromLink()) void look();
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  if (search?.kind === "ready") {
    setWebEndpoint({ port: search.port, token: search.token });
    return (
      <>
        <Suspense fallback={<Waiting />}>
          <App />
        </Suspense>
        <WebShellNotices coreVersion={search.version} />
      </>
    );
  }
  return <div className="app"><Setup search={search} /></div>;
}

function Waiting() {
  const t = useT();
  return <main className="main-span t3-tile empty" role="status">{t("common.loading")}</main>;
}

/** The steps before the app can start: what is missing on this PC and the one click that fixes it. */
export function Setup({ search }: { search: CoreSearch | undefined }) {
  const t = useT();
  const [canInstall, setCanInstall] = useState(() => !!installPrompt());
  const [download, setDownload] = useState<{ url: string; name: string; version: string }>();
  const [os] = useState(() => desktopOs());
  useEffect(() => onInstallPrompt(() => setCanInstall(!!installPrompt())), []);
  useEffect(() => {
    void latestInstaller().then((d) => d && setDownload(d));
  }, []);

  const kind = search?.kind ?? "looking";
  const title = kind === "unpaired" ? t("webshell.unpairedTitle") : kind === "old" ? t("webshell.oldTitle") : t("webshell.title");
  const lead = kind === "unpaired" ? t("webshell.unpairedLead") : kind === "old" ? t("webshell.oldLead", { version: search?.kind === "old" ? search.version : "" }) : t("webshell.lead");

  return (
    <main className="main-span t3-tile startup-error webshell-setup" aria-live="polite">
      <div className="startup-error-box">
        <h1 className="t3-title">{title}</h1>
        <p className="t3-muted">{lead}</p>
        {kind === "unpaired" ? (
          <div className="startup-error-actions">
            {/* The Shell opens this page again with the pairing link (t3lab://web, webshell.rs). */}
            <a className="t3-btn t3-btn--primary" href="t3lab://web">{t("webshell.connect")}</a>
          </div>
        ) : (
          <>
            <ol className="webshell-steps">
              <li>{t(os === "mac" ? "webshell.step1Mac" : os === "linux" ? "webshell.step1Linux" : "webshell.step1")}</li>
              <li>{t(os === "mac" ? "webshell.step2Mac" : "webshell.step2")}</li>
              <li>{t(os === "mac" ? "webshell.step3Mac" : os === "linux" ? "webshell.step3Linux" : "webshell.step3")}</li>
            </ol>
            <div className="startup-error-actions">
              <a className="t3-btn t3-btn--primary" href={download?.url ?? RELEASES_PAGE} {...(download ? { download: download.name } : { target: "_blank", rel: "noopener" })}>
                {download ? t("webshell.download", { version: download.version }) : t("webshell.releases")}
              </a>
              <a className="t3-btn" href="t3lab://web">{t("webshell.connect")}</a>
            </div>
          </>
        )}
        {canInstall && !(typeof window !== "undefined" && isStandalone()) && (
          <p className="hint">
            <button className="t3-btn t3-btn--sm" onClick={() => void promptInstall()}>{t("webshell.install")}</button>{" "}
            <span className="t3-faint">{t("webshell.installHint")}</span>
          </p>
        )}
        <p className="t3-faint hint" role="status">{kind === "looking" ? t("webshell.looking") : t("webshell.watching")}</p>
        <p className="t3-faint hint">{t("webshell.private", { origin: WEB_SHELL_ORIGIN })}</p>
      </div>
    </main>
  );
}
