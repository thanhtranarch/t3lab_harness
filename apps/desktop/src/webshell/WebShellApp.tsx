import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { setWebEndpoint } from "../core/client";
import { useT } from "../i18n";
import { findCore, loadPairing, takePairingFromLink, type CoreSearch } from "./pairing";
import { latestInstaller, RELEASES_PAGE } from "./release";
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

/** Before the app can start: one line on what is missing and the click that fixes it. The page keeps looking for the Core. */
export function Setup({ search }: { search: CoreSearch | undefined }) {
  const t = useT();
  const [download, setDownload] = useState<{ url: string; name: string; version: string }>();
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
        <div className="startup-error-actions">
          {kind !== "unpaired" && (
            <a className="t3-btn t3-btn--primary" href={download?.url ?? RELEASES_PAGE} {...(download ? { download: download.name } : { target: "_blank", rel: "noopener" })}>
              {download ? t("webshell.download", { version: download.version }) : t("webshell.releases")}
            </a>
          )}
          {/* The Shell opens this page again with the pairing link (t3lab://web, webshell.rs). */}
          <a className={kind === "unpaired" ? "t3-btn t3-btn--primary" : "t3-btn"} href="t3lab://web">{t("webshell.connect")}</a>
        </div>
      </div>
    </main>
  );
}
