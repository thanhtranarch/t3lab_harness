// "Use on desktop" (roadmap V07): the site's way into the desktop app.
//
// The app runs on the user's PC: AI keys stay in its keychain and projects stay on its disk. The site
// only hands over the installer (a per-user setup, no admin rights) from GitHub Releases, or opens the
// app when it is installed (t3lab://open, which only brings it to the front). Nothing is sent to the
// site's Worker: the release is read from GitHub's public API in the browser.

export const REPO = "thanhtranarch/t3lab_harness";
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
export const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const OPEN_LINK = "t3lab://open";

/**
 * The Windows installer of a GitHub release (the API's JSON): the per-user setup exe, never its
 * updater signature, the MSI (per machine, needs admin) or the portable zip. Undefined when none.
 */
export function pickInstaller(release) {
  if (!release || release.draft || !Array.isArray(release.assets)) return undefined;
  const exes = release.assets.filter((a) => typeof a?.name === "string" && typeof a.browser_download_url === "string" && /\.exe$/i.test(a.name));
  const asset = exes.find((a) => /-setup-win-x64\.exe$/i.test(a.name)) ?? exes.find((a) => /setup\.exe$/i.test(a.name));
  if (!asset || !asset.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`)) return undefined;
  const version = String(release.tag_name ?? "").replace(/^v/, "");
  return { url: asset.browser_download_url, name: asset.name, version, size: Number(asset.size) || 0 };
}

/** "84 MB" from a byte count, or "" when unknown. */
export function sizeLabel(bytes) {
  if (!bytes) return "";
  return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
}

/** The newest installer, or undefined (no release yet, GitHub's rate limit, offline). Never throws. */
export async function latestInstaller(fetchImpl = globalThis.fetch) {
  try {
    const r = await fetchImpl(LATEST_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return undefined;
    return pickInstaller(await r.json());
  } catch {
    return undefined;
  }
}

/** Wires the dialog: every [data-desktop] button opens it; it fills in the download link when GitHub answers. */
export function setupDesktopDialog(doc = document) {
  const dialog = doc.querySelector("#desktop-dialog");
  if (!dialog || typeof dialog.showModal !== "function") return;
  const download = dialog.querySelector("[data-desktop-download]");
  const meta = dialog.querySelector("[data-desktop-meta]");
  const open = dialog.querySelector("[data-desktop-open]");
  open.href = OPEN_LINK;
  download.href = RELEASES_PAGE;
  let asked;
  const ask = () => {
    asked ??= latestInstaller().then((found) => {
      if (!found) return;
      download.href = found.url;
      download.setAttribute("download", found.name);
      meta.textContent = [found.version && `v${found.version}`, sizeLabel(found.size)].filter(Boolean).join(", ");
    });
    return asked;
  };
  doc.querySelectorAll("[data-desktop]").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    void ask();
    dialog.showModal();
  }));
  dialog.querySelector("[data-desktop-close]").addEventListener("click", () => dialog.close());
  // A click on the backdrop closes it, as Escape does.
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
}
