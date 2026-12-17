import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pairingUrl } from "@t3lab/protocol";
import { qrPath } from "../views/QrCode";
import { codeFromHash, guessDeviceName, loadDevice, saveDevice } from "./deviceAuth";
import { installRoute, isWebClient } from "./pwa";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pub = join(root, "public");

type Rule = (req: { method: string; url: string; mode?: string }, origin: string) => "asset" | "page" | "none";

/** Loads public/sw.js with a fake `self` and returns its cache rule. */
function loadRule(): Rule {
  const self: Record<string, unknown> = { addEventListener: () => {}, location: { origin: "https://pc.tail1.ts.net" } };
  new Function("self", "caches", readFileSync(join(pub, "sw.js"), "utf8"))(self, {});
  return self.t3CacheRule as Rule;
}

describe("service worker cache rules", () => {
  const rule = loadRule();
  const o = "https://pc.tail1.ts.net";
  const get = (path: string, mode = "cors") => rule({ method: "GET", url: `${o}${path}`, mode }, o);

  it("caches only Vite's hashed build files and the app page", () => {
    expect(get("/assets/index-_tmgpU0w.js")).toBe("asset");
    expect(get("/assets/index-B377kosq.css")).toBe("asset");
    expect(get("/assets/inter-latin-wght-normal-Dx4kXJAl.woff2")).toBe("asset");
    expect(get("/", "navigate")).toBe("page");
    // The web shell on the web (roadmap/ws-web-shell.md).
    expect(get("/app", "navigate")).toBe("page");
    expect(get("/application", "navigate")).toBe("none");
  });

  it("never caches the API, the socket, drawings, data with a query, other sites or writes", () => {
    for (const p of ["/api/ticket", "/api/pair", "/ws", "/health", "/drawings/file", "/assets/index-_tmgpU0w.js?x=1", "/manifest.webmanifest", "/sw.js", "/icons/icon-192.png", "/assets/notes.txt"]) {
      expect(get(p), p).toBe("none");
    }
    expect(get("/api/pair", "navigate")).toBe("none");
    expect(rule({ method: "POST", url: `${o}/api/pair` }, o)).toBe("none");
    expect(rule({ method: "GET", url: "https://cdn.example/assets/index-_tmgpU0w.js" }, o)).toBe("none");
  });
});

describe("manifest", () => {
  const m = JSON.parse(readFileSync(join(pub, "manifest.webmanifest"), "utf8")) as { name: string; short_name: string; display: string; start_url: string; background_color: string; theme_color: string; icons: { src: string; sizes: string; purpose: string }[] };
  const tokens = readFileSync(join(root, "..", "..", "design", "t3lab-designsystem", "tokens.css"), "utf8");
  const night = tokens.slice(tokens.indexOf(':root[data-theme="night"]')); // the Night block (the default is Light)
  const token = (name: string) => new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(night)![1]!.toUpperCase();

  it("is installable: name, standalone, start URL, 192 and 512 icons and a maskable one, files present", () => {
    expect(m).toMatchObject({ name: "T3Lab Harness", short_name: "T3Lab", display: "standalone", start_url: "/" });
    expect(m.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons.some((i) => i.purpose === "maskable")).toBe(true);
    for (const i of m.icons) expect(existsSync(join(pub, i.src)), i.src).toBe(true);
  });

  it("takes its colours from the design tokens (Night canvas and surface)", () => {
    expect(m.background_color.toUpperCase()).toBe(token("t3-canvas"));
    expect(m.theme_color.toUpperCase()).toBe(token("t3-surface-1"));
    expect(readFileSync(join(root, "index.html"), "utf8")).toContain(`<meta name="theme-color" content="${m.theme_color}"`);
  });
});

describe("device pairing helpers", () => {
  it("reads the code from the QR link and builds the link", () => {
    const url = pairingUrl("http://192.168.1.20:47382/", "ABCD-EFGH");
    expect(url).toBe("http://192.168.1.20:47382/#pair=ABCD-EFGH");
    expect(codeFromHash(new URL(url).hash)).toBe("ABCD-EFGH");
    expect(codeFromHash("#x=1")).toBeUndefined();
  });

  it("names the device from the browser", () => {
    expect(guessDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1")).toBe("iPhone");
    expect(guessDeviceName("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("Android phone");
    expect(guessDeviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge on Windows");
  });

  it("keeps the token in the browser's own storage, and survives storage that throws", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    saveDevice({ token: "t3d_abc", id: "dev_1", name: "iPhone" }, store);
    expect(loadDevice(store)).toEqual({ token: "t3d_abc", id: "dev_1", name: "iPhone" });
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } };
    expect(loadDevice(broken)).toBeUndefined();
    expect(() => saveDevice({ token: "t3d_x", id: "d", name: "n" }, broken)).not.toThrow();
    expect(loadDevice({ getItem: () => JSON.stringify({ token: "not-a-device-token" }) })).toBeUndefined();
  });
});

describe("install and service worker", () => {
  it("registers the service worker only in a secure context (https or this PC)", () => {
    expect(installRoute({ isSecureContext: true })).toBe("secure");
    expect(installRoute({ isSecureContext: false })).toBe("plain-http");
  });

  it("runs as the web app only when served by the Core, not in the desktop app", () => {
    expect(isWebClient({ location: { search: "" } }, false)).toBe(true);
    expect(isWebClient({ location: { search: "" }, __TAURI_INTERNALS__: {} } as never, false)).toBe(false);
    expect(isWebClient({ location: { search: "" } }, true)).toBe(false);
  });

  it("draws a QR code for a pairing link", () => {
    const { size, d } = qrPath("https://office-pc.tail1234.ts.net/#pair=ABCD-EFGH");
    expect(size).toBeGreaterThanOrEqual(25);
    expect(d.length).toBeGreaterThan(100);
  });
});
