import { renderToStaticMarkup } from "react-dom/server";
import { CORE_PORTS, WEB_API_LEVEL, WEB_PAIR_START_ROUTE, webPairLink } from "@t3lab/protocol";
import { describe, expect, it, vi } from "vitest";
import { askPairCode, findCore, isWebShell, loadPairing, portsToTry, savePairing, sendPairCode, takePairingFromLink } from "./pairing";
import { desktopOs, latestInstaller, newer, pickInstaller, RELEASES_PAGE } from "./release";
import { pageBuildChanged } from "./WebShellNotices";
import { DownloadAgain, InstallCommand, OpenSteps, Setup } from "./WebShellApp";
import { downloadWithProgress, installCommand, mb, overallPercent, siteDownloadUrl, type Progress } from "./install";

const pairing = { id: "w_abcdefgh", token: "t3ws_abcdefghijklmnopqrstu", port: 47393 };

function memory(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
}

/** A fetch that answers /health on the given ports. */
function healthOn(answers: Record<number, object>) {
  return vi.fn(async (url: string) => {
    const port = Number(/127\.0\.0\.1:(\d+)\/health/.exec(url)?.[1]);
    const body = answers[port];
    if (!body) throw new TypeError("connection refused");
    return { ok: true, json: async () => body };
  });
}

describe("web shell pairing", () => {
  it("is the web shell only at /app outside the desktop window", () => {
    expect(isWebShell({ location: { pathname: "/app" } }, true)).toBe(true);
    expect(isWebShell({ location: { pathname: "/app/" } }, true)).toBe(true);
    expect(isWebShell({ location: { pathname: "/pair" } }, true)).toBe(false);
    expect(isWebShell({ location: { pathname: "/application" } }, true)).toBe(false);
    const tauri: { location: { pathname: string } } & object = { location: { pathname: "/app" }, __TAURI_INTERNALS__: {} } as never;
    expect(isWebShell(tauri, true)).toBe(false);
  });

  it("takes the pairing from the link's fragment and removes it from the address bar", () => {
    const storage = memory();
    const link = new URL(webPairLink(pairing));
    const replaceState = vi.fn();
    const got = takePairingFromLink({ location: { hash: link.hash, pathname: "/app", search: "" }, history: { replaceState } }, storage);
    expect(got).toEqual(pairing);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app");
    expect(loadPairing(storage)).toEqual(pairing);
    // A broken link is removed too, and changes nothing.
    const again = vi.fn();
    expect(takePairingFromLink({ location: { hash: "#core=xx", pathname: "/app", search: "" }, history: { replaceState: again } }, storage)).toBeUndefined();
    expect(again).toHaveBeenCalled();
    expect(loadPairing(storage)).toEqual(pairing);
    // No pairing in the link: the address stays.
    const none = vi.fn();
    expect(takePairingFromLink({ location: { hash: "", pathname: "/app", search: "" }, history: { replaceState: none } }, storage)).toBeUndefined();
    expect(none).not.toHaveBeenCalled();
  });

  it("tries the last port first, then the Core's usual ports", () => {
    expect(portsToTry(pairing)[0]).toBe(47393);
    expect(new Set(portsToTry(pairing))).toEqual(new Set(CORE_PORTS));
    expect(portsToTry(undefined)).toEqual([...CORE_PORTS]);
  });

  it("finds its own Core by web id, on any of the ports", async () => {
    const f = healthOn({ 47381: { ok: true, version: "0.2.1", webApi: WEB_API_LEVEL, webId: "w_otheruser" }, 47395: { ok: true, version: "0.2.2", webApi: WEB_API_LEVEL, webId: pairing.id } });
    expect(await findCore(pairing, f)).toEqual({ kind: "ready", port: 47395, token: pairing.token, version: "0.2.2" });
  });

  it("says unpaired, too old or none", async () => {
    const other = healthOn({ 47381: { ok: true, version: "0.2.2", webApi: WEB_API_LEVEL, webId: "w_otheruser" } });
    expect(await findCore(pairing, other)).toEqual({ kind: "unpaired", version: "0.2.2", port: 47381, codePair: false });
    expect(await findCore(undefined, other)).toEqual({ kind: "unpaired", version: "0.2.2", port: 47381, codePair: false });
    const withCode = healthOn({ 47394: { ok: true, version: "0.2.3", webApi: WEB_API_LEVEL, webId: "w_otheruser", webPair: 1 } });
    expect(await findCore(pairing, withCode)).toEqual({ kind: "unpaired", version: "0.2.3", port: 47394, codePair: true });
    const old = healthOn({ 47381: { ok: true, version: "0.2.0" } });
    expect(await findCore(pairing, old)).toEqual({ kind: "old", version: "0.2.0" });
    const lowLevel = healthOn({ 47381: { ok: true, version: "0.2.1", webApi: 0, webId: pairing.id } });
    expect(await findCore(pairing, lowLevel)).toEqual({ kind: "old", version: "0.2.1" });
    expect(await findCore(pairing, healthOn({}))).toEqual({ kind: "none" });
  });

  it("keeps a broken saved pairing out", () => {
    const storage = memory();
    storage.setItem("t3lab.core", "{not json");
    expect(loadPairing(storage)).toBeUndefined();
    savePairing(pairing, storage);
    expect(loadPairing(storage)).toEqual(pairing);
  });
});

describe("web shell downloads and updates", () => {
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/thanhtranarch/t3lab_harness/releases/download/v0.2.2/${name}` });

  it("picks the per-user setup.exe, never a signature, an MSI or another host", () => {
    const r = { tag_name: "v0.2.2", assets: [asset("T3Lab-Harness-0.2.2-setup-win-x64.exe.sig"), asset("T3Lab-Harness-0.2.2-win-x64.msi"), asset("T3Lab-Harness-0.2.2-setup-win-x64.exe")] };
    expect(pickInstaller(r)).toMatchObject({ name: "T3Lab-Harness-0.2.2-setup-win-x64.exe", version: "0.2.2" });
    expect(pickInstaller({ assets: [{ name: "x-setup.exe", browser_download_url: "https://evil.example/x-setup.exe" }] })).toBeUndefined();
    expect(pickInstaller(undefined)).toBeUndefined();
  });

  it("picks the Mac .dmg and the Linux AppImage, never their update archives", () => {
    const r = { tag_name: "v0.2.2", assets: [asset("T3Lab-Harness-0.2.2-setup-win-x64.exe"), asset("T3Lab-Harness-0.2.2-macos-arm64.app.tar.gz"), asset("T3Lab-Harness-0.2.2-macos-arm64.dmg"), asset("T3Lab-Harness-0.2.2-linux-amd64.deb"), asset("T3Lab-Harness-0.2.2-linux-x86_64.AppImage"), asset("T3Lab-Harness-0.2.2-linux-x86_64.AppImage.sig")] };
    expect(pickInstaller(r, "mac")?.name).toBe("T3Lab-Harness-0.2.2-macos-arm64.dmg");
    expect(pickInstaller(r, "linux")?.name).toBe("T3Lab-Harness-0.2.2-linux-x86_64.AppImage");
    expect(pickInstaller({ assets: [asset("T3Lab-Harness-0.2.2-setup-win-x64.exe")] }, "mac")).toBeUndefined();
  });

  it("tells Windows, Mac and Linux apart, and takes Windows when unsure", () => {
    expect(desktopOs({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130" })).toBe("windows");
    expect(desktopOs({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605" })).toBe("mac");
    expect(desktopOs({ userAgentData: { platform: "macOS" }, userAgent: "" })).toBe("mac");
    expect(desktopOs({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130" })).toBe("linux");
    expect(desktopOs({ userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)" })).toBe("windows");
    expect(desktopOs({ userAgent: "Mozilla/5.0 (Linux; Android 14)" })).toBe("windows");
    expect(desktopOs({})).toBe("windows");
  });

  it("falls back when GitHub does not answer", async () => {
    expect(await latestInstaller("windows", async () => { throw new TypeError("offline"); })).toBeUndefined();
    expect(await latestInstaller("windows", async () => ({ ok: false, json: async () => ({}) }))).toBeUndefined();
  });

  it("compares versions", () => {
    expect(newer("0.2.10", "0.2.9")).toBe(true);
    expect(newer("0.2.1", "0.2.1")).toBe(false);
    expect(newer("0.3.0", "0.2.9")).toBe(true);
    expect(newer("0.2.0", "0.2.1")).toBe(false);
    // A pre-release comes before its release, and beta.10 after beta.9.
    expect(newer("0.2.1-beta.1", "0.2.1")).toBe(false);
    expect(newer("0.2.1", "0.2.1-beta.1")).toBe(true);
    expect(newer("0.2.1-beta.10", "0.2.1-beta.9")).toBe(true);
    expect(newer("0.2.1-beta.1", "0.2.0")).toBe(true);
  });

  it("takes the newest beta while there is no stable release, never a local test tag", async () => {
    const dl = (n: string) => `https://github.com/thanhtranarch/t3lab_harness/releases/download/${n}`;
    const releases = [
      { tag_name: "channel-beta", prerelease: true, assets: [{ name: "latest.json", browser_download_url: dl("channel-beta/latest.json") }] },
      { tag_name: "v0.2.2-beta.1", draft: true, assets: [{ name: "T3Lab-Harness-0.2.2-beta.1-setup-win-x64.exe", browser_download_url: dl("v0.2.2-beta.1/a.exe") }] },
      { tag_name: "v0.2.1-beta.1", prerelease: true, assets: [{ name: "T3Lab-Harness-0.2.1-beta.1-setup-win-x64.exe", browser_download_url: dl("v0.2.1-beta.1/T3Lab-Harness-0.2.1-beta.1-setup-win-x64.exe") }] },
      { tag_name: "v0.2.0-local.20261209.2344", prerelease: true, assets: [{ name: "T3Lab-Harness-0.2.0-setup-win-x64.exe", browser_download_url: dl("v0.2.0-local.20261209.2344/T3Lab-Harness-0.2.0-setup-win-x64.exe") }] },
    ];
    const f = async (url: string) => (url.endsWith("/releases/latest") ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => releases });
    expect(await latestInstaller("windows", f)).toMatchObject({ version: "0.2.1-beta.1", name: "T3Lab-Harness-0.2.1-beta.1-setup-win-x64.exe" });
    // With only the local test tag, nothing: the releases page.
    const onlyLocal = async (url: string) => (url.endsWith("/releases/latest") ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => [releases[3]] });
    expect(await latestInstaller("windows", onlyLocal)).toBeUndefined();
  });

  it("offers a reload only when version.json names another build", async () => {
    const f = (build: unknown) => async () => ({ ok: true, json: async () => ({ build }) });
    expect(await pageBuildChanged("a", f("b"))).toBe(true);
    expect(await pageBuildChanged("a", f("a"))).toBe(false);
    expect(await pageBuildChanged("", f("b"))).toBe(false);
    expect(await pageBuildChanged("a", async () => { throw new Error("offline"); })).toBe(false);
  });
});

describe("web shell setup screen", () => {
  it("offers one button, Use on desktop, when no Core answers", () => {
    const html = renderToStaticMarkup(<Setup search={{ kind: "none" }} />);
    expect(html).toContain(">Use on desktop</button>");
    expect(html).not.toContain(RELEASES_PAGE);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain(">Connect</button>");
  });

  it("connects at once when a Core answers without this page's pairing", () => {
    const html = renderToStaticMarkup(<Setup search={{ kind: "unpaired", version: "0.2.2", port: 47381, codePair: false }} />);
    expect(html).toContain("Connect this page to T3Lab");
    expect(html).toContain('href="t3lab://web"');
    expect(html).toContain(">Connect</a>");
    expect(html).not.toContain("Use on desktop");
    expect(html).not.toContain("webshell-steps");
    expect(html).not.toContain("Show a code on this PC");
  });

  it("offers a code when the Core can show one on this PC", () => {
    const html = renderToStaticMarkup(<Setup search={{ kind: "unpaired", version: "0.2.3", port: 47381, codePair: true }} />);
    expect(html).toContain(">Connect</a>");
    expect(html).toContain(">Show a code on this PC</button>");
  });

  it("shows the mark, the three steps and the language and theme switches", () => {
    const html = renderToStaticMarkup(<Setup search={{ kind: "none" }} />);
    expect(html).toContain('class="webshell-mark"');
    expect(html).toContain("<li>Download</li><li>Install</li><li>Connect</li>");
    expect(html).toContain('aria-label="English"');
    expect(html).toContain('aria-label="Vietnamese"');
    expect(html).toContain('aria-label="dark"');
  });

  it("lists what is left after the download, with the Keep line only on Windows", () => {
    const windows = renderToStaticMarkup(<OpenSteps name="x-setup.exe" windows />);
    expect(windows.match(/<li>/g)).toHaveLength(3);
    expect(windows).toContain("x-setup.exe");
    expect(windows).toContain("Keep");
    const other = renderToStaticMarkup(<OpenSteps name="x.dmg" windows={false} />);
    expect(other.match(/<li>/g)).toHaveLength(2);
    expect(other).not.toContain("Keep");
  });

  it("says which version is too old", () => {
    expect(renderToStaticMarkup(<Setup search={{ kind: "old", version: "0.2.0" }} />)).toContain("T3Lab 0.2.0 on this PC is too old");
  });
});

describe("web shell code pairing", () => {
  it("asks the Core on loopback to show a code, and says when it cannot", async () => {
    const calls: string[] = [];
    const ok = vi.fn(async (u: string) => (calls.push(u), { ok: true, status: 200, json: async () => ({ expiresInMs: 120000 }) }));
    expect(await askPairCode(47395, ok)).toEqual({ ok: true });
    expect(calls).toEqual([`http://127.0.0.1:47395${WEB_PAIR_START_ROUTE}`]);
    const noShell = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
    expect(await askPairCode(47395, noShell)).toEqual({ ok: false, error: "no-shell" });
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await askPairCode(47395, down)).toEqual({ ok: false, error: "offline" });
  });

  it("saves the pairing for a right code, and says wrong or expired otherwise", async () => {
    const storage = memory();
    let sent: unknown;
    const right = vi.fn(async (_u: string, i: RequestInit) => ((sent = JSON.parse(String(i.body))), { ok: true, status: 200, json: async () => ({ id: "w_abcdefgh", token: "t3ws_tok" }) }));
    expect(await sendPairCode(47395, "012 345", right, storage)).toEqual({ ok: true, pairing: { id: "w_abcdefgh", token: "t3ws_tok", port: 47395 } });
    expect(sent).toEqual({ code: "012345" });
    expect(loadPairing(storage)).toEqual({ id: "w_abcdefgh", token: "t3ws_tok", port: 47395 });
    const wrong = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: "wrong" }) }));
    expect(await sendPairCode(47395, "000000", wrong, storage)).toEqual({ ok: false, error: "wrong" });
    const gone = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: "none" }) }));
    expect(await sendPairCode(47395, "000000", gone, storage)).toEqual({ ok: false, error: "expired" });
  });
});

describe("web shell install", () => {
  it("downloads installers from this site, only for GitHub release files", () => {
    expect(siteDownloadUrl("https://github.com/thanhtranarch/t3lab_harness/releases/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe")).toBe("/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe");
    expect(siteDownloadUrl("https://evil.example/releases/download/v1/x.exe")).toBeUndefined();
    expect(siteDownloadUrl(RELEASES_PAGE)).toBeUndefined();
  });

  function stream(parts: number[], length?: number, type = "application/octet-stream") {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const n of parts) c.enqueue(new Uint8Array(n));
        c.close();
      },
    });
    const headers = new Headers({ "Content-Type": type, ...(length !== undefined ? { "Content-Length": String(length) } : {}) });
    return vi.fn(async () => ({ ok: true, status: 200, headers, body, blob: async () => new Blob() }));
  }

  it("reports each chunk and returns the whole file", async () => {
    const seen: Progress[] = [];
    const blob = await downloadWithProgress("/download/x", (p) => seen.push(p), { fetch: stream([3, 4, 5], 12) });
    expect(blob.size).toBe(12);
    expect(seen.at(-1)).toEqual({ got: 12, total: 12 });
    expect(seen.map((p) => p.got)).toEqual([0, 3, 7, 12]);
  });

  it("takes the release size when the server sends none, and fails on a short or wrong file", async () => {
    const seen: Progress[] = [];
    await downloadWithProgress("/download/x", (p) => seen.push(p), { fetch: stream([5], undefined), sizeHint: 5 });
    expect(seen.at(-1)).toEqual({ got: 5, total: 5 });
    await expect(downloadWithProgress("/download/x", () => {}, { fetch: stream([5], 10) })).rejects.toThrow(/stopped at 5 of 10/);
    await expect(downloadWithProgress("/download/x", () => {}, { fetch: stream([5], 5, "text/html; charset=utf-8") })).rejects.toThrow(/web page/);
  });

  it("offers the file again as a plain link the browser downloads itself", () => {
    const html = renderToStaticMarkup(<DownloadAgain href="/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe" name="T3Lab-Harness-0.2.1-setup-win-x64.exe" />);
    expect(html).toContain('href="/download/v0.2.1/T3Lab-Harness-0.2.1-setup-win-x64.exe"');
    expect(html).toContain('download="T3Lab-Harness-0.2.1-setup-win-x64.exe"');
    expect(html).toContain("Download it again");
  });

  it("builds the PowerShell command for a plain version only", () => {
    expect(installCommand("0.2.1-beta.3")).toBe("$env:T3LAB_VERSION='0.2.1-beta.3'; irm https://harness.t3lab.space/install.ps1 | iex");
    for (const bad of [undefined, "", "0.2", "0.2.1'; calc; '", "0.2.1-beta.3 ", "0.2.1\n"]) expect(installCommand(bad)).toBeUndefined();
  });

  it("keeps the command folded", () => {
    const folded = renderToStaticMarkup(<InstallCommand command="irm x | iex" />);
    expect(folded).toContain("<code>irm x | iex</code>");
    expect(folded).toContain("Copy command");
    expect(folded).not.toMatch(/<details[^>]* open/);
  });

  it("fills the bar in steps: download to 60, install 60, connect 90", () => {
    expect(overallPercent("downloading", { got: 50, total: 100 })).toBe(30);
    expect(overallPercent("downloading", { got: 100, total: 100 })).toBe(60);
    expect(overallPercent("install", undefined)).toBe(60);
    expect(overallPercent("connect", undefined)).toBe(90);
    expect(mb(49595352)).toBe("47.3");
  });
});
