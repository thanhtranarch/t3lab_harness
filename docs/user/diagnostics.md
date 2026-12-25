# Diagnostics

**Settings → About and updates → Diagnostics** helps when the app does not start or shows an empty window. It also holds a safety check for artifacts.

## Check set-up

**Check set-up** looks at six things on this PC and works even when the Core does not start:

| Check | Failed means | The button |
|---|---|---|
| Core | It is not running or does not answer | **Restart Core** |
| Port | The Core is on a port the web app does not look on | **Restart Core**, or **Pair again** when the usual ports are taken |
| Web pairing | The Core's web id is not the saved one | **Restart Core** |
| Start at sign-in | T3Lab is not registered to start when you sign in | **Turn on** |
| Node runtime | `node.exe` of the app is missing or Windows does not run it | **Unblock**, or **Get installer** |
| Free disk | Less than 1 GB free on the disk with the app's data | **Free up space** opens the system's storage page |

A row says **Not checked** when it does not apply (for example, pairing and start at sign-in when the app opens in its own window) or the Core is still starting; press **Check again**.

Open it from:

- the T3Lab icon in the tray: **Check set-up**;
- the screen **The Core did not start**: **Check set-up**;
- **Settings → About and updates → Diagnostics**;
- the page harness.t3lab.space/app when it does not connect: **Still not connecting? Check set-up**.

It does not see a start-up entry that was turned off in Task Manager, nor an old pairing saved in the browser: for that one, choose **Open T3Lab Harness** in the tray, which pairs the page again.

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

Written from the code. **Check set-up** was not tried on a Windows PC. The sandbox check was not run against real Windows and WebView2 versions for this page.
