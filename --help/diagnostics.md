# Diagnostics

**Settings → About and updates → Diagnostics** helps when the app does not start or shows an empty window. It also holds a safety check for artifacts.

## Logs and DevTools

- **Log folder:** the folder with the app's log files. **Open folder** opens it. If the app does not start or shows an empty window, these files say why. Send the log folder to T3Lab with a short note of what you did. The logs hold no keys and no chat text.
- **Allow DevTools (F12) in this app:** a switch. It takes effect at the next start of the app. When DevTools are on, press F12 or use **Open DevTools**. If the app was started with `T3_DEVTOOLS=1`, the panel says so.

Logs and DevTools belong to the desktop app. In a browser, use the browser's own DevTools.

For what the app sends over the network, see **Settings → Network** (the **Network calls** list).

## Artifact sandbox check

An artifact is an HTML page made in a chat (see [Artifacts](artifacts.md)). The **Artifact sandbox check** proves that such a page cannot reach T3Lab, your files or the network in this window.

1. Press **Run check**. The app shows a probe page and every known attack page in the artifact frame, one after the other, with scripts on. It takes about a minute and a half. **Stop** ends it early; the rows are then not complete.
2. Each row is **Blocked** (good), **Not blocked** or **No answer**. A row passes only when the frame reports the attack as blocked **and** the Core saw no request from it.
3. The checks include: reading the app window, localStorage and cookies, the app's Tauri commands, `prompt()`, the clipboard, `fetch` and WebSocket to the Core, loading an image from the Core, a 3-second busy loop (the app must keep responding), opening a window, navigating the app window, submitting a form to the Core, and the Core's canary count (must be 0).
4. The summary says "All N checks passed", or how many failed and gave no answer. **Copy results** copies the table.

Run it after an update of Windows or WebView2, and before a release. It needs the Core on this PC and does not run on a phone.

## Not tested here

Written from the code. The sandbox check was not run against real Windows and WebView2 versions for this page.
