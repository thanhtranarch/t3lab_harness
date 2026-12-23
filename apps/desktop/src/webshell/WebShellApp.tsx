import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { setWebEndpoint } from "../core/client";
import { useT } from "../i18n";
import { findCore, loadPairing, takePairingFromLink, type CoreSearch } from "./pairing";
import { downloadWithProgress, installCommand, mb, overallPercent, saveFile, siteDownloadUrl, type InstallPhase, type Progress } from "./install";
import { desktopOs, latestInstaller } from "./release";
import { CopyButton } from "../views/CopyButton";
import { WebShellNotices } from "./WebShellNotices";
import { CodePair } from "./CodePair";

/**
 * The web shell (roadmap/ws-web-shell.md): https://harness.t3lab.space/app. Until a Core on this PC
 * answers with this page's pairing, it shows how to get there ("Use on desktop": the install with
 * its progress, see Setup). Then it starts the full app against that
 * Core. The page looks again every few seconds, so installing or starting the app is enough.
 */
const App = lazy(() => import("../App").then(({ App }) => ({ default: App as ComponentType })));

const POLL_MS = 3000;

type Installer = NonNullable<Awaited<ReturnType<typeof latestInstaller>>>;

export function WebShellApp() {
  const [search, setSearch] = useState<CoreSearch>();
  const lookNow = useRef<() => void>();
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
    // Paired with a code (CodePair): look at once instead of at the next poll.
    lookNow.current = () => {
      if (timer) clearTimeout(timer);
      void look();
    };
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("hashchange", onHash);
      lookNow.current = undefined;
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
  return <div className="app"><Setup search={search} onPaired={() => lookNow.current?.()} /></div>;
}

function Waiting() {
  const t = useT();
  return <main className="main-span t3-tile empty" role="status">{t("common.loading")}</main>;
}

/**
 * Before the app can start: one button, "Use on desktop", then the install in one bar. The
 * installer downloads from this site with its progress shown; the user opens it once from the
 * browser's downloads (a web page cannot run it); when the app starts, its Core answers and the
 * Shell opens a pairing tab, and this page follows. With the app already running (unpaired), the
 * button connects at once.
 */
export function Setup({ search, onPaired }: { search: CoreSearch | undefined; onPaired?: () => void }) {
  const t = useT();
  const [download, setDownload] = useState<Installer | null>();
  const [phase, setPhase] = useState<InstallPhase>("idle");
  const [progress, setProgress] = useState<Progress>();
  const [failure, setFailure] = useState<"stopped" | "none">();
  // Where the browser can get the same file itself, for "Download it again".
  const [again, setAgain] = useState<string>();
  useEffect(() => {
    void latestInstaller().then((d) => setDownload(d ?? null));
  }, []);

  const kind = search?.kind ?? "looking";
  // The app answers on this PC: whatever the page was doing, what is left is to connect.
  const shown: InstallPhase = kind === "unpaired" && phase !== "idle" ? "connect" : phase;

  const start = async () => {
    setFailure(undefined);
    // Look again when the first look found nothing (offline, GitHub's rate limit, no release yet).
    const d = download ?? (await latestInstaller()) ?? null;
    setDownload(d);
    if (!d) {
      setFailure("none");
      setPhase("failed");
      return;
    }
    setProgress(undefined);
    setPhase("downloading");
    const local = siteDownloadUrl(d.url);
    try {
      if (!local) throw new Error("not a release file");
      const blob = await downloadWithProgress(local, setProgress, d.size ? { sizeHint: d.size } : {});
      saveFile(blob, d.name);
      setAgain(local);
    } catch {
      // This site could not stream it (offline, or a build without the /download route): the
      // browser downloads it straight from GitHub instead, in this tab, without the bar.
      setAgain(d.url);
      window.location.assign(d.url);
    }
    setPhase("install");
  };

  // The Core answers but this page is not paired: it can also connect with a code shown on this PC.
  const codePair = search?.kind === "unpaired" && search.codePair ? <CodePair port={search.port} onPaired={onPaired} /> : null;

  // Windows only: the unsigned installer gets a warning when a browser downloads it.
  const command = desktopOs() === "windows" ? installCommand(download?.version) : undefined;

  if (shown === "idle") {
    const title = kind === "unpaired" ? t("webshell.unpairedTitle") : kind === "old" ? t("webshell.oldTitle") : t("webshell.title");
    const lead = kind === "unpaired" ? t("webshell.unpairedLead") : kind === "old" ? t("webshell.oldLead", { version: search?.kind === "old" ? search.version : "" }) : t("webshell.lead");
    return (
      <main className="main-span t3-tile startup-error webshell-setup" aria-live="polite">
        <div className="startup-error-box">
          <h1 className="t3-title">{title}</h1>
          <p className="t3-muted">{lead}</p>
          <div className="startup-error-actions">
            {kind === "unpaired" ? (
              // The Shell opens this page again with the pairing link (t3lab://web, webshell.rs).
              <a className="t3-btn t3-btn--primary" href="t3lab://web" onClick={() => setPhase("connect")}>{t("webshell.use")}</a>
            ) : (
              <button type="button" className="t3-btn t3-btn--primary" onClick={() => void start()}>{t("webshell.use")}</button>
            )}
          </div>
          {kind !== "unpaired" && command && <InstallCommand command={command} />}
          {codePair}
        </div>
      </main>
    );
  }

  const pct = overallPercent(shown, progress);
  const version = download?.version ?? "";
  const title =
    shown === "downloading" ? t("webshell.downloadingTitle", { version })
    : shown === "install" ? t("webshell.installTitle")
    : shown === "connect" ? t("webshell.connectTitle")
    : t("webshell.failedTitle");
  const lead =
    shown === "downloading" ? (progress?.total ? t("webshell.downloadingSize", { got: mb(progress.got), total: mb(progress.total) }) : t("common.loading"))
    : shown === "install" ? t("webshell.installLead", { name: download?.name ?? "" })
    : shown === "connect" ? t("webshell.connectLead")
    : failure === "none" ? t("webshell.noRelease") : t("webshell.failedLead");
  const steps: InstallPhase[] = ["downloading", "install", "connect"];
  const at = steps.indexOf(shown);
  const stepLabel = { downloading: t("webshell.stepDownload"), install: t("webshell.stepInstall"), connect: t("webshell.stepConnect") } as Record<string, string>;

  return (
    <main className="main-span t3-tile startup-error webshell-setup" aria-live="polite">
      <div className="startup-error-box webshell-install">
        <h1 className="t3-title">{title}</h1>
        <div className="t3-meter webshell-meter" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <ol className="webshell-steps">
          {steps.map((s, i) => (
            <li key={s} className={at > i ? "done" : at === i ? "now" : undefined} aria-current={at === i ? "step" : undefined}>{stepLabel[s]}</li>
          ))}
        </ol>
        <p className="t3-muted">{lead}</p>
        {shown === "failed" && (
          <div className="startup-error-actions">
            <button type="button" className="t3-btn t3-btn--primary" onClick={() => void start()}>{t("webshell.retry")}</button>
          </div>
        )}
        {shown === "install" && again && <DownloadAgain href={again} name={download?.name ?? ""} />}
        {(shown === "install" || shown === "failed") && command && <InstallCommand command={command} held={shown === "install"} />}
        {(shown === "install" || shown === "failed") && <a className="webshell-quiet" href="t3lab://web">{t("webshell.already")}</a>}
        {shown === "connect" && <a className="webshell-quiet" href="t3lab://web">{t("webshell.connectRetry")}</a>}
        {shown === "connect" && codePair}
      </div>
    </main>
  );
}

/**
 * The way out when the file is not in the browser's downloads. The page saves it with a scripted
 * click after the download, which a browser may block or the user may cancel, and the page is never
 * told. This is a plain link the user clicks, so the browser downloads the file itself.
 */
export function DownloadAgain({ href, name }: { href: string; name: string }) {
  const t = useT();
  return <a className="webshell-quiet" href={href} download={name}>{t("webshell.again")}</a>;
}

/**
 * The other way to install on Windows: one PowerShell command. Folded on the start screen (one
 * button there); open once the file was downloaded (`held`), with how to keep a file Edge holds back.
 */
export function InstallCommand({ command, held = false }: { command: string; held?: boolean }) {
  const t = useT();
  return (
    <details className="webshell-command" open={held}>
      <summary>{t("webshell.commandTitle")}</summary>
      {held && <p className="t3-muted">{t("webshell.keepHint")}</p>}
      <p className="t3-muted">{t("webshell.commandLead")}</p>
      <code>{command}</code>
      <CopyButton text={command} label={t("webshell.commandCopy")} />
    </details>
  );
}
