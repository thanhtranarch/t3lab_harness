import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@vscode/codicons/dist/codicon.css";
import "../../../design/design-system/tokens.css";
import "../../../design/design-system/components.css";
import "./app.css";
import { StrictMode, Suspense, lazy, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./views/StartupError";
import { getLang, loadLanguage, useT } from "./i18n";
import { isWebClient, registerServiceWorker, watchInstallPrompt } from "./remote/pwa";

// Served by the Core to a phone or a browser: the web app for paired devices (9.7).
const web = isWebClient();
const clientApp = web
  ? import("./remote/RemoteApp").then(({ RemoteApp }) => ({ default: RemoteApp }))
  : import("./App").then(({ App }) => ({ default: App }));
void clientApp.catch(() => {}); // React reports the import error once the language has loaded.
const ClientApp = lazy(() => clientApp);
if (web) {
  watchInstallPrompt();
  void registerServiceWorker();
}

declare global {
  interface Window {
    /** The start-up watchdog of public/boot.js. */
    __t3Boot?: { mounted(): void };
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
void loadLanguage(getLang()).then(() => {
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
