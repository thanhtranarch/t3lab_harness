import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makeT, setLanguagePref } from "../i18n";
import { formFrom, settingsFrom } from "./NetworkSettings";
import { policyLines } from "./PolicyNote";

describe("Settings → Network form", () => {
  it("splits a saved address into address and user; the password is never shown", () => {
    const f = formFrom({ mode: "manual", url: "http://alice:••••@proxy.example.com:8080", noProxy: ["a.example", "b.example"], caFile: "C:\\ca.pem", hasPassword: true });
    expect(f).toEqual({ mode: "manual", address: "http://proxy.example.com:8080", user: "alice", password: "", noProxy: "a.example\nb.example", caFile: "C:\\ca.pem", systemCa: false });
  });

  it("keeps a saved password with ••••, sends a new one, and adds http:// to a bare address", () => {
    const base = { mode: "manual" as const, address: "proxy.example.com:8080", user: "alice", password: "", noProxy: "a.example, b.example\n*.corp", caFile: "", systemCa: true };
    expect(settingsFrom(base, true)).toEqual({ mode: "manual", url: "http://alice:%E2%80%A2%E2%80%A2%E2%80%A2%E2%80%A2@proxy.example.com:8080", noProxy: ["a.example", "b.example", "*.corp"], systemCa: true });
    expect(settingsFrom({ ...base, password: "s3cret" }, true).url).toBe("http://alice:s3cret@proxy.example.com:8080");
    expect(settingsFrom({ ...base, user: "" }, true).url).toBe("http://proxy.example.com:8080");
    expect(settingsFrom({ ...base, mode: "system", caFile: " C:\\ca.pem " }, false)).toEqual({ mode: "system", caFile: "C:\\ca.pem", systemCa: true });
  });

  it("the policy summary names a managed proxy, without its password", async () => {
    const t = makeT("en");
    expect(policyLines({ proxy: { mode: "manual", url: "http://it:pw@proxy.corp:3128", caFile: "C:\\corp.pem" } }, t)).toEqual(["Proxy: http://it:••••@proxy.corp:3128", "Root certificate: C:\\corp.pem"]);
    expect(policyLines({ proxy: { mode: "system" } }, t)).toEqual(["Proxy: the system proxy of this PC"]);
    await setLanguagePref("vi", { remember: false });
    try {
      expect(renderToStaticMarkup(<p>{policyLines({ proxy: { mode: "system" } }, makeT("vi"))[0]}</p>)).toContain("proxy hệ thống");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});
