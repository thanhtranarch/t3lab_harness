import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@vscode/codicons/dist/codicon.css";
import "../../../design/design-system/tokens.css";
import "../../../design/design-system/components.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { RemoteApp } from "./remote/RemoteApp";
import { isWebClient, registerServiceWorker, watchInstallPrompt } from "./remote/pwa";

// Served by the Core to a phone or a browser: the web app for paired devices (9.7).
const web = isWebClient();
if (web) {
  watchInstallPrompt();
  void registerServiceWorker();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {web ? <RemoteApp /> : <App />}
  </StrictMode>,
);
