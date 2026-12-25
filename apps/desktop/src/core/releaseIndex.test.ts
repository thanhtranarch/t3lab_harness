import { describe, expect, it } from "vitest";
import { siteInstaller } from "./releaseIndex";

const DL = "https://github.com/thanhtranarch/t3lab_harness/releases/download";
const entry = (version: string, name = `T3Lab-Harness-${version}-setup-win-x64.exe`) => ({ tag: `v${version}`, files: [{ name, url: `${DL}/v${version}/${name}`, size: 5 }] });
const site = (body: unknown, ok = true) => async () => ({ ok, json: async () => body });

describe("siteInstaller", () => {
  it("takes the stable release, else the beta", async () => {
    expect(await siteInstaller("windows", site({ stable: entry("1.0.0"), beta: entry("1.1.0-beta.1") }))).toMatchObject({ kind: "found", installer: { version: "1.0.0", size: 5 } });
    expect(await siteInstaller("windows", site({ stable: null, beta: entry("1.1.0-beta.1") }))).toMatchObject({ kind: "found", installer: { version: "1.1.0-beta.1" } });
  });

  it("tells 'nothing for this system' from 'could not look'", async () => {
    expect(await siteInstaller("mac", site({ stable: null, beta: entry("1.1.0-beta.1") }))).toEqual({ kind: "none" });
    expect(await siteInstaller("windows", site({ error: "x" }, false))).toEqual({ kind: "unreachable" });
    expect(await siteInstaller("windows", async () => { throw new TypeError("offline"); })).toEqual({ kind: "unreachable" });
  });
});
