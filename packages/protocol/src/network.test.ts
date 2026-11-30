import { describe, expect, it } from "vitest";
import { ProxySettingsSchema, bypassesProxy, isProxyUrl, maskProxyUrl, proxyCredentials, proxyWithPassword, proxyWithoutCredentials } from "./network.js";

describe("proxy settings", () => {
  it("accepts http and https proxies without a path, and needs an address in manual mode", () => {
    expect(isProxyUrl("http://proxy.example.com:8080")).toBe(true);
    expect(isProxyUrl("https://u:p@proxy.example.com")).toBe(true);
    expect(isProxyUrl("http://proxy.example.com:8080/")).toBe(true);
    expect(isProxyUrl("socks5://proxy:1080")).toBe(false);
    expect(isProxyUrl("http://proxy:8080/wpad.dat")).toBe(false);
    expect(isProxyUrl("proxy:8080")).toBe(false);
    expect(ProxySettingsSchema.safeParse({ mode: "manual" }).success).toBe(false);
    expect(ProxySettingsSchema.safeParse({ mode: "system" }).success).toBe(true);
    expect(ProxySettingsSchema.safeParse({ mode: "system", extra: 1 }).success).toBe(false);
    expect(ProxySettingsSchema.safeParse({ mode: "manual", url: "http://p:1", noProxy: ["a, b"] }).success).toBe(false);
  });

  it("masks, removes and puts back the password", () => {
    const url = "http://alice:s%40cret@proxy.example.com:8080";
    expect(maskProxyUrl(url)).toBe("http://alice:••••@proxy.example.com:8080");
    expect(maskProxyUrl("http://proxy:8080")).toBe("http://proxy:8080");
    expect(proxyCredentials(url)).toEqual({ username: "alice", password: "s@cret" });
    expect(proxyCredentials("http://proxy:8080")).toBeUndefined();
    expect(proxyWithoutCredentials(url)).toBe("http://proxy.example.com:8080");
    expect(proxyWithPassword("http://alice@proxy.example.com:8080", "s@cret")).toBe(url);
    expect(proxyWithPassword("http://proxy.example.com:8080", "x")).toBe("http://proxy.example.com:8080");
  });

  it("no-proxy entries: host, domain suffixes, ports, IPv6 and *; this PC is always direct", () => {
    const list = ["corp.example", "*.office.lan", ".intra", "build.example:8443", "10.1.2.3", "[fd00::1]:80"];
    expect(bypassesProxy("corp.example", 443, list)).toBe(true);
    expect(bypassesProxy("git.corp.example", 443, list)).toBe(true);
    expect(bypassesProxy("notcorp.example", 443, list)).toBe(false);
    expect(bypassesProxy("srv.office.lan", 80, list)).toBe(true);
    expect(bypassesProxy("wiki.intra", 80, list)).toBe(true);
    expect(bypassesProxy("build.example", 8443, list)).toBe(true);
    expect(bypassesProxy("build.example", 443, list)).toBe(false);
    expect(bypassesProxy("10.1.2.3", 80, list)).toBe(true);
    expect(bypassesProxy("[fd00::1]", 80, list)).toBe(true);
    expect(bypassesProxy("fd00::1", 81, list)).toBe(false);
    expect(bypassesProxy("api.anthropic.com", 443, list)).toBe(false);
    expect(bypassesProxy("localhost", 11434, [])).toBe(true);
    expect(bypassesProxy("127.0.0.1", 1234, [])).toBe(true);
    expect(bypassesProxy("[::1]", 1234, [])).toBe(true);
    expect(bypassesProxy("anything.example", 1, ["*"])).toBe(true);
  });
});
