/*
 * Start-up watchdog of the T3Lab Harness window. A classic script, loaded before the app bundle
 * (index.html), so it works even when the bundle fails to load or throws before React mounts.
 *
 * - Every error before the app has mounted goes to the Shell's log (shell.log, through the
 *   `ui_log` command) and replaces the empty window with a short error screen.
 * - If the app has not mounted after 20 seconds, the same screen says so.
 * - main.tsx calls window.__t3Boot.mounted() once React has rendered; from then on React's own
 *   error boundary and screens take over, and this script only forwards errors to the log.
 * It uses no inline code and no styles from the bundle (they may be what failed to load).
 */
(function () {
  "use strict";
  // Light or dark before the first paint (the same rule as src/core/theme.ts), so the window
  // does not flash the wrong theme while the bundle loads.
  try {
    var pref = window.localStorage.getItem("t3.theme");
    // The product site shows the demo in dark frames (src/demo/walkthrough.tsx): no white flash in them.
    var dark = /[?&]walkthrough=/.test(window.location.search) || pref === "dark" || (pref !== "light" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  } catch (e) {
    /* storage blocked: tokens.css falls back to the dark theme */
  }
  var MOUNT_TIMEOUT_MS = 20000;
  var errors = [];
  var mounted = false;
  var shown = false;

  var vi = (function () {
    try {
      var saved = window.localStorage.getItem("t3lab.language");
      if (saved === "vi") return true;
      if (saved === "en") return false;
    } catch (e) {}
    var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    return typeof langs[0] === "string" && langs[0].toLowerCase().indexOf("vi") === 0;
  })();

  var TEXT = vi
    ? {
        failed: "Cửa sổ ứng dụng không khởi động được",
        timeout: "Cửa sổ ứng dụng chưa tải xong sau 20 giây",
        lead: "Chi tiết đã được ghi vào nhật ký. Thử tải lại; nếu vẫn lỗi, gửi thư mục nhật ký cho T3Lab.",
        logs: "Nhật ký: %LOCALAPPDATA%\\T3Lab\\Harness\\logs\\shell.log",
        reload: "Tải lại cửa sổ",
        openLogs: "Mở thư mục nhật ký",
        devtools: "Mở DevTools",
        none: "Không có lỗi JavaScript nào được ghi lại.",
        updating: "Đang tải phiên bản mới…",
      }
    : {
        failed: "The app window could not start",
        timeout: "The app window has not finished loading after 20 seconds",
        lead: "The details are in the log. Reload the window; if it fails again, send the log folder to T3Lab.",
        logs: "Log: %LOCALAPPDATA%\\T3Lab\\Harness\\logs\\shell.log",
        reload: "Reload window",
        openLogs: "Open log folder",
        devtools: "Open DevTools",
        none: "No JavaScript error was recorded.",
        updating: "Loading the new version…",
      };

  var shell = window.__TAURI_INTERNALS__;
  function invoke(cmd, args) {
    try {
      if (shell && typeof shell.invoke === "function") return Promise.resolve(shell.invoke(cmd, args || {})).catch(function () {});
    } catch (e) {}
    return Promise.resolve();
  }
  function log(level, message) {
    invoke("ui_log", { level: level, message: String(message).slice(0, 4000) });
  }

  function describe(err) {
    if (!err) return "unknown error";
    if (err instanceof Error) return err.name + ": " + err.message + (err.stack ? "\n" + err.stack : "");
    try {
      return typeof err === "string" ? err : JSON.stringify(err);
    } catch (e) {
      return String(err);
    }
  }

  function style(el, props) {
    for (var k in props) el.style.setProperty(k, props[k]);
    return el;
  }

  function button(label, primary, onClick) {
    var b = style(document.createElement("button"), {
      height: "32px",
      padding: "0 14px",
      "border-radius": "var(--t3-r-sm, 6px)",
      border: primary ? "1px solid transparent" : "1px solid var(--t3-line-strong, #38383F)",
      background: primary ? "var(--t3-btn-primary-bg, #F4F4F5)" : "var(--t3-surface-2, #1F1F23)",
      color: primary ? "var(--t3-btn-primary-fg, #0A0A0A)" : "var(--t3-text, #ECECEF)",
      font: "inherit",
      cursor: "pointer",
    });
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  function show(title) {
    if (mounted) return;
    var root = document.getElementById("root") || document.body;
    if (!shown) {
      shown = true;
      log("error", "boot screen shown: " + title);
    }
    root.textContent = "";
    var box = style(document.createElement("section"), {
      "max-width": "720px",
      margin: "12vh auto 0",
      padding: "24px",
      "border-radius": "var(--t3-r-lg, 12px)",
      background: "var(--t3-surface-1, #141416)",
      color: "var(--t3-text, #ECECEF)",
      "font-family": "var(--t3-font-ui, 'Segoe UI', system-ui, sans-serif)",
      "font-size": "14px",
      "line-height": "1.5",
    });
    box.setAttribute("role", "alert");
    var h = style(document.createElement("h1"), { "font-size": "20px", margin: "0 0 8px", "font-weight": "600" });
    h.textContent = title;
    var p = style(document.createElement("p"), { margin: "0 0 4px", color: "var(--t3-text-2, #A1A1AA)" });
    p.textContent = TEXT.lead;
    var where = style(document.createElement("p"), { margin: "0 0 16px", color: "var(--t3-text-3, #8B8B95)", "font-family": "var(--t3-font-data, Consolas, monospace)", "font-size": "12px" });
    where.textContent = TEXT.logs;
    var pre = style(document.createElement("pre"), {
      margin: "0 0 16px",
      padding: "12px",
      "max-height": "40vh",
      overflow: "auto",
      "white-space": "pre-wrap",
      "border-radius": "6px",
      background: "var(--t3-canvas, #0A0A0A)",
      color: "var(--t3-error, #F0503F)",
      "font-family": "var(--t3-font-data, Consolas, monospace)",
      "font-size": "12px",
    });
    pre.textContent = errors.length ? errors.join("\n\n") : TEXT.none;
    var actions = style(document.createElement("div"), { display: "flex", gap: "8px", "flex-wrap": "wrap" });
    actions.appendChild(button(TEXT.reload, true, function () { location.reload(); }));
    if (shell) {
      actions.appendChild(button(TEXT.openLogs, false, function () { invoke("diag_open_logs"); }));
      actions.appendChild(button(TEXT.devtools, false, function () { invoke("diag_open_devtools"); }));
    }
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(where);
    box.appendChild(pre);
    box.appendChild(actions);
    root.appendChild(box);
  }

  // A build that went live after this page loaded (the web app, harness.t3lab.space): the old
  // build's files are gone from the server, so loading one of them fails. For a minute or two
  // after a deploy Cloudflare can still serve the old page, so reload a few times, further apart
  // each time (about two minutes in all), then show the error screen. The tries are counted in
  // sessionStorage; a page that loads fine for 3 minutes starts again from the first try.
  var STALE_BUILD = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|could not load \S*\/assets\//;
  var STALE_KEY = "t3.staleBuildReload";
  var STALE_DELAYS_MS = [500, 3000, 8000, 15000, 30000, 60000];
  var staleWaiting = false;
  function reloadForNewBuild(text) {
    if (!STALE_BUILD.test(String(text))) return false;
    if (staleWaiting) return true;
    var tries = 0;
    try {
      var last = JSON.parse(window.sessionStorage.getItem(STALE_KEY) || "null");
      if (last && Date.now() - last.t < 180000) tries = last.n;
      if (tries >= STALE_DELAYS_MS.length) return false;
      window.sessionStorage.setItem(STALE_KEY, JSON.stringify({ n: tries + 1, t: Date.now() }));
    } catch (e) {
      return false;
    }
    staleWaiting = true;
    log("info", "boot: a file of the old build is gone; reload " + (tries + 1) + " in " + STALE_DELAYS_MS[tries] + " ms (" + String(text).slice(0, 300) + ")");
    if (!mounted) {
      var root = document.getElementById("root") || document.body;
      root.textContent = "";
      var note = style(document.createElement("p"), {
        margin: "40vh auto 0",
        "text-align": "center",
        color: "var(--t3-text-2, #A1A1AA)",
        "font-family": "var(--t3-font-ui, 'Segoe UI', system-ui, sans-serif)",
        "font-size": "14px",
      });
      note.setAttribute("role", "status");
      note.textContent = TEXT.updating;
      root.appendChild(note);
    }
    setTimeout(function () { location.reload(); }, STALE_DELAYS_MS[tries]);
    return true;
  }

  var MAX_AFTER_MOUNT = 50;
  var afterMount = 0;
  function record(text) {
    // After mount React shows its own screens; keep forwarding, but never flood the log.
    if (mounted && ++afterMount > MAX_AFTER_MOUNT) return;
    if (reloadForNewBuild(text)) return;
    errors.push(text);
    log("error", (mounted ? "" : "before mount: ") + text);
    if (!mounted) show(TEXT.failed);
  }

  window.addEventListener(
    "error",
    function (e) {
      // A script or stylesheet that failed to load fires on the element, not on window.
      var t = e.target;
      if (t && t !== window && (t.src || t.href)) record("could not load " + (t.src || t.href));
      else record(describe(e.error || e.message) + (e.filename ? " (" + e.filename + ":" + e.lineno + ")" : ""));
    },
    true,
  );
  window.addEventListener("unhandledrejection", function (e) {
    record("unhandled rejection: " + describe(e.reason));
  });
  document.addEventListener("securitypolicyviolation", function (e) {
    record("blocked by the Content Security Policy: " + e.violatedDirective + " " + (e.blockedURI || "inline"));
  });

  log("info", "boot: page loaded (" + location.href + ")");
  var timer = setTimeout(function () {
    if (!mounted) show(TEXT.timeout);
  }, MOUNT_TIMEOUT_MS);

  window.__t3Boot = {
    mounted: function () {
      if (mounted) return;
      mounted = true;
      clearTimeout(timer);
      log("info", "boot: app mounted");
    },
    errors: errors,
    reloadForNewBuild: reloadForNewBuild,
  };
})();
