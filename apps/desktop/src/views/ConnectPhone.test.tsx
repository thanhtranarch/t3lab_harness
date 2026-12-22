import type { RemoteStatus } from "@t3lab/protocol";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConnectPhone, phoneRoutes } from "./ConnectPhone";

const status = (o: { lan?: Partial<RemoteStatus["lan"]>; ts?: Partial<RemoteStatus["tailscale"]> } = {}): RemoteStatus => ({
  loopbackUrl: "http://127.0.0.1:1/",
  lan: { enabled: false, port: 7843, addresses: ["192.168.1.5"], ...o.lan },
  tailscale: { found: false, command: "tailscale serve", ...o.ts },
});
const on = { lan: false, remote: false };

describe("Connect a phone (UX07)", () => {
  it("uses a way that is open; else offers Tailscale first, then Wi-Fi", () => {
    expect(phoneRoutes(status({ lan: { url: "http://192.168.1.5:7843/" } }), on).open).toBe("lan");
    expect(phoneRoutes(status({ ts: { found: true, url: "https://pc.ts.net/" } }), on).open).toBe("tailscale");
    expect(phoneRoutes(status({ ts: { found: true } }), on)).toEqual({ offer: ["tailscale", "lan"] });
    expect(phoneRoutes(status(), on)).toEqual({ offer: ["lan"] });
    expect(phoneRoutes(status({ lan: { addresses: [] } }), on)).toEqual({ offer: [] });
  });

  it("never offers what the IT policy turned off", () => {
    expect(phoneRoutes(status({ ts: { found: true } }), { lan: true, remote: false })).toEqual({ offer: ["tailscale"] });
    expect(phoneRoutes(status({ lan: { url: "http://192.168.1.5:7843/" }, ts: { found: true } }), { lan: true, remote: true })).toEqual({ offer: [] });
  });

  const html = (s: RemoteStatus, asking?: "lan" | "tailscale", off = on) => renderToStaticMarkup(<ConnectPhone status={s} off={off} {...(asking ? { asking } : {})} onOpen={async () => s} onCode={async () => {}} />);

  it("says what opening the PC means before it does it", () => {
    const lan = html(status(), "lan");
    expect(lan).toContain("port 7843");
    expect(lan).toContain("Firewall");
    expect(lan).toContain("Plain http");
    expect(lan).toContain("Open and show the code");
    expect(lan).not.toContain("Use Tailscale instead");
    expect(html(status({ ts: { found: true } }), "tailscale")).toContain("Use Wi-Fi instead");
  });

  it("one main button; it is off, with the reason, when there is no way", () => {
    expect(html(status())).toMatch(/t3-btn--primary">Connect a phone/);
    const none = html(status({ lan: { addresses: [] } }));
    expect(none).toMatch(/t3-btn--primary" disabled="">Connect a phone/);
    expect(none).toContain("Tailscale is not installed");
  });

  it("draws the QR code dark on its white paper in the light and the dark theme", () => {
    const css = readFileSync(new URL("../app.css", import.meta.url), "utf8");
    expect(css).toMatch(/^\.qr-ink \{ fill: var\(--t3-text\); \}/m);
    expect(css).toMatch(/data-theme="night"\] \.qr-ink, :root\[data-theme="dark"\] \.qr-ink \{ fill: var\(--t3-text-inverse\)/);
  });
});
