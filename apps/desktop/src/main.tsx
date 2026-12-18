import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@vscode/codicons/dist/codicon.css";
import "../../../design/t3lab-designsystem/tokens.css";
import "../../../design/t3lab-designsystem/harness.css";
import "./app.css";
import "./remote/responsive.css";
import { StrictMode, Suspense, lazy, useEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./views/StartupError";
import { getLang, loadLanguage, loadStartupLanguage, useT } from "./i18n";
import { isWebClient, registerServiceWorker, watchInstallPrompt } from "./remote/pwa";
import { currentMiniChat } from "./core/miniWindow";
import { isWebShell } from "./webshell/pairing";

// The web build's demo (/demo, or the old ?demo=1): the desktop app on recorded sample data, with no Core behind it.
const demo =
  import.meta.env.VITE_DEMO === "1" &&
  (/^\/demo(\/|$)/.test(location.pathname) || new URLSearchParams(location.search).has("demo"));
// Served by the Core to a phone or a browser: the web app for paired devices (9.7).
const walkthrough = demo && /^\/demo(\/|$)/.test(location.pathname) && new URLSearchParams(location.search).has("walkthrough");
// The web shell (/app on the web, roadmap/ws-web-shell.md): the full app against the Core on this PC.
const webShell = !demo && isWebShell();
const web = !demo && !webShell && isWebClient();
// In the Shell, a chat's mini window (roadmap MW1) loads the same page: its window label names the chat.
const miniChat: Promise<string | undefined> = demo || web || webShell ? Promise.resolve(undefined) : currentMiniChat().catch(() => undefined);
const clientApp: Promise<{ default: ComponentType }> = walkthrough
  ? import("./demo/walkthrough").then(({ Walkthrough }) => ({ default: Walkthrough }))
  : demo
  ? import("./demo/start").then(({ App }) => ({ default: App }))
  : webShell
  ? import("./webshell/WebShellApp").then(({ WebShellApp }) => ({ default: WebShellApp }))
  : web
    ? import("./remote/RemoteApp").then(({ RemoteApp }) => ({ default: RemoteApp }))
    : miniChat.then((id) => id
      ? import("./mini/MiniApp").then(({ MiniApp }) => {
        // The mini window is see-through glass (src-tauri/src/mini.rs): the page has no backdrop of its own.
        document.documentElement.classList.add("mini-window");
        return { default: () => <MiniApp conversationId={id} /> };
      })
      : import("./App").then(({ App }) => ({ default: App })));
void clientApp.catch(() => {}); // React reports the import error once the language has loaded.
// Files dropped outside a drop target (the chat) must not open in the window: the desktop window
// leaves drag and drop to the page (tauri.conf.json dragDropEnabled: false).
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    if (!e.defaultPrevented && e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
}
const ClientApp = lazy(() => clientApp);
if (web || webShell) {
  watchInstallPrompt();
  void registerServiceWorker();
}

declare global {
  interface Window {
    /** The start-up watchdog of public/boot.js. */
    __t3Boot?: { mounted(): void; reloadForNewBuild?(text: string): boolean };
  }
}

/** Tells the watchdog that React rendered, so it stops waiting (public/boot.js). */
function Mounted() {
  useEffect(() => window.__t3Boot?.mounted(), []);
  return null;
}

function Starting() {
  const t = useT();
  return <div className="app"><main className="main-span t3-tile empty" role="status">{t("common.loading")}</main></div>;
}

// Download the selected app and its initial language in parallel.
// The desktop app starts on the namespaces its start-up reads; the rest loads at idle (i18n/index.ts).
// A mini window shows the phone's chat and the step rows, so it loads the whole language.
void miniChat.then((mini) => (demo || web || webShell || mini ? loadLanguage : loadStartupLanguage)(getLang())).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <Suspense fallback={<Starting />}>
          <Mounted />
          <ClientApp />
        </Suspense>
      </ErrorBoundary>
    </StrictMode>,
  );
});
