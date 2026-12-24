import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { setWebEndpoint } from "../core/client";
import { setLanguagePref, useLang, useT } from "../i18n";
import { loadTheme, resolveTheme, saveTheme, applyTheme } from "../core/theme";
import { LogoMark } from "../views/Brand";
import { siteInstaller, type InstallerLookup } from "../core/releaseIndex";
import { PAIRING_KEY, takePairingFromLink, type CoreSearch } from "./pairing";
import { installCommand, macInstallCommand, mb, overallPercent, prepareInstaller, type InstallPhase, type Progress, type ReadyInstaller } from "./install";
import { desktopOs, type DesktopOs } from "./release";
import { watchCore, type CoreWatch, type WatchState } from "./coreWatch";
import { browserKind, type BrowserKind, type LoopbackPermission } from "./loopback";
import { CopyButton } from "../views/CopyButton";
import { WebShellNotices } from "./WebShellNotices";
import { CodePair } from "./CodePair";

/**
 * The web shell (roadmap/ws-web-shell.md): https://harness.t3lab.space/app. Until a Core on this PC
 * answers with this page's pairing, it shows how to get there ("Use on desktop": the install with
 * its progress, see Setup). Then it starts the full app against that
 * Core. The page looks again every few seconds, so installing or starting the app is enough; it does
 * not look before a click while the browser would ask for permission (coreWatch.ts).
 */
const App = lazy(() => import("../App").then(({ App }) => ({ default: App as ComponentType })));

export function WebShellApp() {
  const [state, setState] = useState<WatchState>({ looking: false });
  const watch = useRef<CoreWatch>();
  useEffect(() => {
    takePairingFromLink();
    const w = watchCore(setState);
    watch.current = w;
    // A pairing link opened in this tab again (the Shell's "Open"): take it at once.
    const onHash = () => {
      if (takePairingFromLink()) w.lookNow();
    };
    // The Shell opened its pairing tab: this tab has the pairing too.
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAIRING_KEY && e.newValue) w.lookNow();
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("storage", onStorage);
    return () => {
      w.stop();
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("storage", onStorage);
      watch.current = undefined;
    };
  }, []);

  const { search, permission, looking } = state;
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
  return (
    <div className="webshell-page">
      {permission === "denied" ? <Blocked /> : (
        <Setup search={search} permission={permission} looking={looking} onAsk={() => watch.current?.ask()} onPaired={() => watch.current?.lookNow()} />
      )}
    </div>
  );
}

function Waiting() {
  const t = useT();
  return <main className="main-span t3-tile empty" role="status">{t("common.loading")}</main>;
}

/**
 * The browser refuses this site access to 127.0.0.1 (OC01): installing again would not help. How to
 * allow it, for this browser (all three when it is another one), and the app's own window, which
 * needs no permission. The page goes on by itself when the user allows it.
 */
export function Blocked({ browser = browserKind() }: { browser?: BrowserKind }) {
  const t = useT();
  const how = { chrome: t("webshell.blockedChrome"), edge: t("webshell.blockedEdge"), firefox: t("webshell.blockedFirefox") };
  const shown = browser ? [browser] : (["chrome", "edge", "firefox"] as const);
  return (
    <main className="t3-tile startup-error webshell-setup" aria-live="polite">
      <Preferences />
      <div className="startup-error-box">
        <LogoMark className="webshell-mark" />
        <h1 className="t3-display">{t("webshell.blockedTitle")}</h1>
        <p className="t3-muted">{t("webshell.blockedLead")}</p>
        {shown.map((b) => <p key={b}>{how[b]}</p>)}
        <div className="startup-error-actions">
          <a className="t3-btn t3-btn--primary" href="t3lab://open">{t("webshell.openWindow")}</a>
          <button type="button" className="t3-btn" onClick={() => window.location.reload()}>{t("webshell.reload")}</button>
        </div>
      </div>
    </main>
  );
}

/**
 * Before the app can start: one button, "Use on desktop" ("Connect" when the app already runs), then the install in one bar. The
 * installer downloads from this site with its progress shown; the user saves it with a click and opens it once from the
 * browser's downloads (a web page cannot run it); when the app starts, its Core answers and the
 * Shell opens a pairing tab, and this page follows. With the app already running (unpaired), the
 * button connects at once.
 */
export function Setup({ search, permission = "granted", looking = false, onAsk, onPaired, os = desktopOs(), browser = browserKind(), lookup: known }: {
  search: CoreSearch | undefined;
  /** The browser's permission to reach this PC; anything but "granted" means it may still ask. */
  permission?: LoopbackPermission;
  looking?: boolean;
  /** The user clicked: the page may look for T3Lab on this PC now. */
  onAsk?: () => void;
  onPaired?: () => void;
  os?: DesktopOs;
  browser?: BrowserKind;
  /** The release list's answer, when the caller has it already. */
  lookup?: InstallerLookup;
}) {
  const t = useT();
  const [lookup, setLookup] = useState<InstallerLookup | undefined>(known);
  const [phase, setPhase] = useState<InstallPhase>("idle");
  const [progress, setProgress] = useState<Progress>();
  const [failure, setFailure] = useState<"none" | "unreachable">();
  const [file, setFile] = useState<ReadyInstaller>();
  /** Connect was clicked before anything was found. */
  const [tried, setTried] = useState(false);
  const transfer = useRef<AbortController>();
  useEffect(() => {
    if (!known) void siteInstaller(os).then(setLookup);
  }, [known, os]);
  useEffect(() => () => transfer.current?.abort(), []);
  useEffect(() => () => {
    if (file?.fetched) URL.revokeObjectURL(file.href);
  }, [file]);

  const download = lookup?.kind === "found" ? lookup.installer : undefined;
  const kind = search?.kind ?? "looking";
  // The app answers on this PC: whatever the page was doing, what is left is to connect.
  const shown: InstallPhase = kind === "unpaired" && phase !== "idle" ? "connect" : phase;
  useEffect(() => {
    if (kind === "unpaired") transfer.current?.abort();
  }, [kind]);

  const start = async () => {
    setFailure(undefined);
    onAsk?.();
    // Look again when the first look found nothing (offline, no release yet).
    const found = lookup?.kind === "found" ? lookup : await siteInstaller(os);
    setLookup(found);
    if (found.kind !== "found") {
      setFailure(found.kind);
      setPhase("failed");
      return;
    }
    setProgress(undefined);
    setPhase("downloading");
    const ctl = new AbortController();
    transfer.current = ctl;
    try {
      setFile(await prepareInstaller(found.installer, setProgress, { signal: ctl.signal }));
      setPhase("save");
    } catch {
      setPhase("idle"); // stopped: T3Lab answered on this PC, or the page is closing
    }
  };

  const connect = () => {
    setTried(true);
    onAsk?.();
  };

  // The Core answers but this page is not paired: it can also connect with a code shown on this PC.
  const codePair = search?.kind === "unpaired" && search.codePair ? <CodePair port={search.port} onPaired={onPaired} /> : null;

  // The unsigned installer gets a warning when a browser downloads it. Edge always holds it, so there the block is open.
  const command = os === "windows" ? installCommand(download?.version) : os === "mac" ? macInstallCommand(download?.version) : undefined;
  const commandBlock = command && <InstallCommand command={command} mac={os === "mac"} open={os === "windows" && browser === "edge"} />;
  const allowHint = permission !== "granted" && <p className="t3-muted">{t("webshell.allowHint")}</p>;

  // The Shell on this PC opens "Check set-up" (t3lab://check, setup_check.rs): it needs no Core.
  const checkSetup = <a className="webshell-quiet" href="t3lab://check">{t("webshell.checkSetup")}</a>;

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
    // No .dmg in any release: say so before the click (OC05).
    const noMac = os === "mac" && lookup?.kind === "none" && kind !== "unpaired";
    // Not looked yet, or the question was closed without an answer: only a click may look.
    const canAsk = permission !== "granted" && (kind === "looking" || (kind === "none" && permission === "prompt"));
    const title = noMac ? t("webshell.macNoneTitle") : kind === "unpaired" ? t("webshell.unpairedTitle") : kind === "old" ? t("webshell.oldTitle") : t("webshell.title");
    const lead = noMac ? t("webshell.macNoneLead") : kind === "unpaired" ? t("webshell.unpairedLead") : kind === "old" ? t("webshell.oldLead", { version: search?.kind === "old" ? search.version : "" }) : t("webshell.lead");
    return (
      <main className="t3-tile startup-error webshell-setup" aria-live="polite">
        <Preferences />
        <div className="startup-error-box">
          <LogoMark className="webshell-mark" />
          <h1 className="t3-display">{title}</h1>
          <p className="t3-muted">{lead}</p>
          {os === "mac" && <p className="t3-muted">{t("webshell.macBrowser")}</p>}
          <div className="startup-error-actions">
            {kind === "unpaired" ? (
              // The Shell opens this page again with the pairing link (t3lab://web, webshell.rs).
              <a className="t3-btn t3-btn--primary" href="t3lab://web" onClick={() => setPhase("connect")}>{t("webshell.connect")}</a>
            ) : !noMac && (
              <button type="button" className="t3-btn t3-btn--primary" disabled={os === "mac" && !lookup} onClick={() => void start()}>{t("webshell.use")}</button>
            )}
            {canAsk && <button type="button" className="t3-btn" disabled={looking} onClick={connect}>{t("webshell.connect")}</button>}
          </div>
          {canAsk && allowHint}
          {tried && !looking && kind === "none" && (
            <p className="t3-muted" role="status">{t("webshell.noAnswer")} <a className="webshell-quiet" href="t3lab://web">{t("webshell.already")}</a> {checkSetup}</p>
          )}
          {kind !== "unpaired" && !noMac && stepList(-1)}
          {kind !== "unpaired" && download?.size ? <p className="t3-faint webshell-meta">{t("webshell.meta", { version: download.version, size: mb(download.size) })}</p> : null}
          {kind !== "unpaired" && commandBlock}
          {codePair}
          {kind === "unpaired" && checkSetup}
        </div>
      </main>
    );
  }

  const pct = overallPercent(shown, progress);
  const version = download?.version ?? "";
  const title =
    shown === "downloading" ? t("webshell.downloadingTitle", { version })
    : shown === "save" ? t("webshell.saveTitle")
    : shown === "install" ? t("webshell.installTitle")
    : shown === "connect" ? t("webshell.connectTitle")
    : t("webshell.failedTitle");
  const lead =
    shown === "downloading" ? (progress?.total ? t("webshell.downloadingSize", { got: mb(progress.got), total: mb(progress.total) }) : t("common.loading"))
    : shown === "save" ? (file?.fetched ? undefined : t("webshell.saveGithubLead"))
    : shown === "install" ? undefined
    : shown === "connect" ? t("webshell.connectLead")
    : failure === "none" ? t("webshell.noRelease") : t("webshell.unreachable");

  return (
    <main className="t3-tile startup-error webshell-setup" aria-live="polite">
      <Preferences />
      <div className="startup-error-box webshell-install">
        <LogoMark className="webshell-mark" />
        <h1 className="t3-title">{title}</h1>
        <div className="t3-meter webshell-meter" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        {stepList(shown === "save" ? 0 : steps.indexOf(shown))}
        {lead && <p className="t3-muted">{lead}</p>}
        {shown !== "failed" && allowHint}
        {shown === "save" && file && <SaveInstaller file={file} name={download?.name ?? ""} onSaved={() => setPhase("install")} />}
        {shown === "install" && <OpenSteps name={download?.name ?? ""} windows={os === "windows"} edge={browser === "edge"} />}
        {(shown === "install" || shown === "failed") && (
          <div className="startup-error-actions">
            {shown === "failed" && <button type="button" className="t3-btn t3-btn--primary" onClick={() => void start()}>{t("webshell.retry")}</button>}
            {shown === "install" && file && <DownloadAgain href={file.again} name={download?.name ?? ""} />}
            <a className="t3-btn" href="t3lab://web">{t("webshell.already")}</a>
          </div>
        )}
        {(shown === "install" || shown === "failed") && commandBlock}
        {shown === "connect" && <a className="webshell-quiet" href="t3lab://web">{t("webshell.connectRetry")}</a>}
        {shown === "connect" && checkSetup}
        {shown === "connect" && codePair}
      </div>
    </main>
  );
}

/**
 * The user's own click saves the file. A click the page makes itself after a long download is no
 * user gesture any more, and the browser may drop the file (OC03).
 */
export function SaveInstaller({ file, name, onSaved }: { file: ReadyInstaller; name: string; onSaved: () => void }) {
  const t = useT();
  return (
    <div className="startup-error-actions">
      {/* The next screen waits until the browser has taken the link. */}
      <a className="t3-btn t3-btn--primary" href={file.href} download={name} onClick={() => setTimeout(onSaved, 0)}>{t(file.fetched ? "webshell.save" : "webshell.saveGithub")}</a>
    </div>
  );
}

/** What is left to do once the file is saved, one line each. On Windows two warnings come first: the installer is not signed. */
export function OpenSteps({ name, windows, edge = false }: { name: string; windows: boolean; edge?: boolean }) {
  const t = useT();
  return (
    <ol className="webshell-todo">
      {windows && edge && <li><span>{t("webshell.todoEdge")}</span></li>}
      <li>
        <span title={name}>{t.rich("webshell.todoOpen", { name: <b className="t3-data">{name}</b> })}</span>
      </li>
      {windows && !edge && <li><span>{t("webshell.todoKeep")}</span></li>}
      {windows && <li><span>{t("webshell.todoWindows")}</span></li>}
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

/** The way out when the file is not in the browser's downloads: a plain link, so the browser downloads the file itself. */
export function DownloadAgain({ href, name }: { href: string; name: string }) {
  const t = useT();
  return <a className="t3-btn" href={href} download={name}>{t("webshell.again")}</a>;
}

/** The other way to install: one command (PowerShell, or Terminal on a Mac), folded until the user opens it, except on Edge. */
export function InstallCommand({ command, mac = false, open = false }: { command: string; mac?: boolean; open?: boolean }) {
  const t = useT();
  return (
    <details className="webshell-command" open={open}>
      <summary>{t("webshell.commandTitle")}</summary>
      <p className="t3-muted">{t(mac ? "webshell.commandLeadMac" : "webshell.commandLead")}</p>
      <code>{command}</code>
      <CopyButton text={command} label={t("webshell.commandCopy")} />
    </details>
  );
}
