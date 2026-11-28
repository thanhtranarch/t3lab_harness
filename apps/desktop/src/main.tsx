import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@vscode/codicons/dist/codicon.css";
import "../../../design/design-system/tokens.css";
import "../../../design/design-system/components.css";
import "./app.css";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./views/StartupError";
import { RemoteApp } from "./remote/RemoteApp";
import { isWebClient, registerServiceWorker, watchInstallPrompt } from "./remote/pwa";

// Served by the Core to a phone or a browser: the web app for paired devices (9.7).
const web = isWebClient();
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <Mounted />
      {web ? <RemoteApp /> : <App />}
    </ErrorBoundary>
  </StrictMode>,
);
