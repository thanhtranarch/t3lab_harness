import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { setWebEndpoint } from "../core/client";
import { setLanguagePref, useLang, useT } from "../i18n";
import { loadTheme, resolveTheme, saveTheme, applyTheme } from "../core/theme";
import { LogoMark } from "../views/Brand";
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
  return <div className="webshell-page"><Setup search={search} onPaired={() => lookNow.current?.()} /></div>;
}

function Waiting() {
  const t = useT();
  return <main className="main-span t3-tile empty" role="status">{t("common.loading")}</main>;
}

/**
 * Before the app can start: one button, "Use on desktop" ("Connect" when the app already runs), then the install in one bar. The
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

  const steps: InstallPhase[] = ["downloading", "install", "connect"];
  const stepLabel = { downloading: t("webshell.stepDownload"), install: t("webshell.stepInstall"), connect: t("webshell.stepConnect") } as Record<string, string>;
  const stepList = (at: number) => (
    <ol className="webshell-steps">
      {steps.map((s, i) => (
        <li key={s} className={at > i ? "done" : at === i ? "now" : undefined} aria-current={at === i ? "step" : undefined}>{stepLabel[s]}</li>
      ))}
    </ol>
  );

  if (shown === "idle") {
    const title = kind === "unpaired" ? t("webshell.unpairedTitle") : kind === "old" ? t("webshell.oldTitle") : t("webshell.title");
    const lead = kind === "unpaired" ? t("webshell.unpairedLead") : kind === "old" ? t("webshell.oldLead", { version: search?.kind === "old" ? search.version : "" }) : t("webshell.lead");
    return (
      <main className="t3-tile startup-error webshell-setup" aria-live="polite">
        <Preferences />
        <div className="startup-error-box">
          <LogoMark className="webshell-mark" />
          <h1 className="t3-display">{title}</h1>
          <p className="t3-muted">{lead}</p>
          <div className="startup-error-actions">
            {kind === "unpaired" ? (
              // The Shell opens this page again with the pairing link (t3lab://web, webshell.rs).
              <a className="t3-btn t3-btn--primary" href="t3lab://web" onClick={() => setPhase("connect")}>{t("webshell.connect")}</a>
            ) : (
              <button type="button" className="t3-btn t3-btn--primary" onClick={() => void start()}>{t("webshell.use")}</button>
            )}
          </div>
          {kind !== "unpaired" && stepList(-1)}
          {kind !== "unpaired" && download?.size ? <p className="t3-faint webshell-meta">{t("webshell.meta", { version: download.version, size: mb(download.size) })}</p> : null}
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
    : shown === "install" ? undefined
    : shown === "connect" ? t("webshell.connectLead")
    : failure === "none" ? t("webshell.noRelease") : t("webshell.failedLead");

  return (
    <main className="t3-tile startup-error webshell-setup" aria-live="polite">
      <Preferences />
      <div className="startup-error-box webshell-install">
        <LogoMark className="webshell-mark" />
        <h1 className="t3-title">{title}</h1>
        <div className="t3-meter webshell-meter" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        {stepList(steps.indexOf(shown))}
        {lead && <p className="t3-muted">{lead}</p>}
        {shown === "install" && <OpenSteps name={download?.name ?? ""} windows={desktopOs() === "windows"} />}
        {(shown === "install" || shown === "failed") && (
          <div className="startup-error-actions">
            {shown === "failed" && <button type="button" className="t3-btn t3-btn--primary" onClick={() => void start()}>{t("webshell.retry")}</button>}
            {shown === "install" && again && <DownloadAgain href={again} name={download?.name ?? ""} />}
            <a className="t3-btn" href="t3lab://web">{t("webshell.already")}</a>
          </div>
        )}
        {(shown === "install" || shown === "failed") && command && <InstallCommand command={command} />}
        {shown === "connect" && <a className="webshell-quiet" href="t3lab://web">{t("webshell.connectRetry")}</a>}
        {shown === "connect" && codePair}
      </div>
    </main>
  );
}

/** What is left to do once the file is saved, one line each. The second line is for Windows: the installer is not signed. */
export function OpenSteps({ name, windows }: { name: string; windows: boolean }) {
  const t = useT();
  return (
    <ol className="webshell-todo">
      <li>
        <span title={name}>{t.rich("webshell.todoOpen", { name: <b className="t3-data">{name}</b> })}</span>
      </li>
      {windows && <li><span>{t("webshell.todoKeep")}</span></li>}
      <li><span>{t("webshell.todoStarts")}</span></li>
    </ol>
  );
}

/** Language and light or dark, in the page's corner: the app's Settings are not there yet. */
function Preferences() {
  const t = useT();
  const lang = useLang();
  const [theme, setTheme] = useState(() => resolveTheme(loadTheme()));
  return (
    <div className="webshell-prefs">
      <div className="t3-seg" role="group" aria-label={t("language.title")}>
        {(["en", "vi"] as const).map((id) => (
          <button key={id} type="button" lang={id} aria-label={t(id === "en" ? "phone.english" : "phone.vietnamese")} aria-pressed={lang === id}
            // A language that cannot load keeps the one on screen.
            onClick={() => void setLanguagePref(id).catch(() => {})}>
            {t(id === "en" ? "phone.enShort" : "phone.viShort")}
          </button>
        ))}
      </div>
      <div className="t3-seg" role="group" aria-label={t("phone.appearance")}>
        {(["light", "dark"] as const).map((id) => (
          <button key={id} type="button" aria-label={t(id === "light" ? "app.themeLight" : "app.themeDark")} aria-pressed={theme === id}
            onClick={() => {
              saveTheme(id);
              applyTheme(id);
              setTheme(id);
            }}>
            <span className={`remote-theme-icon remote-theme-icon--${id}`} aria-hidden="true">{id === "light" ? "☀" : ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The way out when the file is not in the browser's downloads. The page saves it with a scripted
 * click after the download, which a browser may block or the user may cancel, and the page is never
 * told. This is a plain link the user clicks, so the browser downloads the file itself.
 */
export function DownloadAgain({ href, name }: { href: string; name: string }) {
  const t = useT();
  return <a className="t3-btn" href={href} download={name}>{t("webshell.again")}</a>;
}

/** The other way to install on Windows: one PowerShell command, folded until the user opens it. */
export function InstallCommand({ command }: { command: string }) {
  const t = useT();
  return (
    <details className="webshell-command">
      <summary>{t("webshell.commandTitle")}</summary>
      <p className="t3-muted">{t("webshell.commandLead")}</p>
      <code>{command}</code>
      <CopyButton text={command} label={t("webshell.commandCopy")} />
    </details>
  );
}
