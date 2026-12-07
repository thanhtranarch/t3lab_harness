/**
 * The `t3lab` CLI on PATH (cli.pathStatus / cli.addToPath): the bundled folder is found, the
 * saved Windows user PATH counts, Add to PATH writes the current user's PATH only (a fake here),
 * and nothing is offered when the IT policy turns CLI access off or on other systems.
 */
import { describe, expect, it } from "vitest";
import { APPEND_SCRIPT, CliPathService, parseRegPath, samePathDir } from "../src/clients/cliPath.js";

const DIR = "C:\\Users\\me\\AppData\\Local\\T3Lab Harness\\resources\\cli";

function winService(o: { userPath?: string; processPath?: string; allowed?: boolean; files?: string[] } = {}) {
  let userPath = o.userPath ?? "%USERPROFILE%\\bin;C:\\Tools";
  const writes: string[] = [];
  const files = new Set((o.files ?? [`${DIR}\\t3lab.cmd`]).map((f) => f.toLowerCase()));
  const svc = new CliPathService({
    dir: DIR,
    allowed: () => o.allowed ?? true,
    platform: "win32",
    env: { Path: o.processPath ?? "C:\\Windows\\system32", PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: "C:\\Users\\me" },
    // path.join on Linux keeps the backslashes; the fake file check folds the separator.
    isFile: (p) => files.has(p.replace(/\//g, "\\").toLowerCase()),
    readUserPath: async () => userPath,
    appendUserPath: async (dir) => {
      writes.push(dir);
      userPath = `${userPath};${dir}`;
    },
  });
  return { svc, writes };
}

describe("t3lab on PATH", () => {
  it("reads the Path value from reg query output", () => {
    expect(parseRegPath("\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;C:\\Tools\r\n\r\n")).toBe("%USERPROFILE%\\bin;C:\\Tools");
    expect(parseRegPath("    Path    REG_SZ    C:\\a")).toBe("C:\\a");
    expect(parseRegPath("ERROR: The system was unable to find the specified registry key or value.")).toBeUndefined();
  });

  it("compares PATH folders as the system does", () => {
    expect(samePathDir("C:\\A\\cli\\", "c:\\a\\CLI", "win32")).toBe(true);
    expect(samePathDir("\"C:\\A\\cli\"", "C:\\A\\cli", "win32")).toBe(true);
    expect(samePathDir("/opt/T3/cli/", "/opt/t3/cli", "linux")).toBe(false);
    expect(samePathDir("/opt/t3/cli/", "/opt/t3/cli", "linux")).toBe(true);
  });

  it("Windows, not on PATH: offers Add to PATH", async () => {
    const { svc } = winService();
    const s = await svc.status();
    expect(s).toMatchObject({ dir: DIR, onPath: false, canAdd: true, policyOff: false, platform: "win32" });
    expect(s.found).toBeUndefined();
  });

  it("Add to PATH appends the folder to the user PATH once, and then it is on PATH", async () => {
    const { svc, writes } = winService();
    const s = await svc.addToPath();
    expect(writes).toEqual([DIR]);
    expect(s).toMatchObject({ onPath: true, canAdd: false });
    expect(s.found?.toLowerCase()).toContain("t3lab.cmd");
    await svc.addToPath();
    expect(writes).toHaveLength(1);
  });

  it("a folder already in the saved user PATH (other case, trailing slash) counts as on PATH", async () => {
    const { svc, writes } = winService({ userPath: `C:\\Tools;${DIR.toUpperCase()}\\` });
    expect(await svc.status()).toMatchObject({ onPath: true, canAdd: false });
    await svc.addToPath();
    expect(writes).toEqual([]);
  });

  it("another t3lab found first is reported, and the bundled folder can still be added", async () => {
    const { svc } = winService({ userPath: "%USERPROFILE%\\bin", files: [`${DIR}\\t3lab.cmd`, "C:\\Users\\me\\bin\\t3lab.cmd"] });
    const s = await svc.status();
    expect(s.found?.replace(/\//g, "\\").toLowerCase()).toBe("c:\\users\\me\\bin\\t3lab.cmd");
    expect(s).toMatchObject({ onPath: false, canAdd: true });
  });

  it("the IT policy turning CLI access off: nothing is offered and Add is refused", async () => {
    const { svc, writes } = winService({ allowed: false });
    expect(await svc.status()).toMatchObject({ policyOff: true, canAdd: false });
    await expect(svc.addToPath()).rejects.toMatchObject({ code: "forbidden" });
    expect(writes).toEqual([]);
  });

  it("a build without the bundled CLI has nothing to add", async () => {
    const { svc, writes } = winService({ files: [] });
    const s = await svc.status();
    expect(s.dir).toBeUndefined();
    expect(s.canAdd).toBe(false);
    await expect(svc.addToPath()).rejects.toMatchObject({ code: "not_found" });
    expect(writes).toEqual([]);
  });

  it("macOS and Linux: shows the folder, never writes a profile", async () => {
    const svc = new CliPathService({ dir: "/opt/t3lab/cli", allowed: () => true, platform: "linux", env: { PATH: "/usr/bin" }, isFile: (p) => p === "/opt/t3lab/cli/t3lab" });
    expect(await svc.status()).toEqual({ dir: "/opt/t3lab/cli", onPath: false, canAdd: false, policyOff: false, platform: "linux" });
    await expect(svc.addToPath()).rejects.toMatchObject({ code: "bad_request" });
    const on = new CliPathService({ dir: "/opt/t3lab/cli", allowed: () => true, platform: "linux", env: { PATH: "/usr/bin:/opt/t3lab/cli" }, isFile: (p) => p === "/opt/t3lab/cli/t3lab" });
    expect(await on.status()).toMatchObject({ onPath: true, found: "/opt/t3lab/cli/t3lab" });
  });

  it("the PowerShell script writes only the user's PATH and takes the folder from the environment", () => {
    expect(APPEND_SCRIPT).toContain("HKCU:\\Environment");
    expect(APPEND_SCRIPT).not.toMatch(/HKLM|Machine|setx/i);
    expect(APPEND_SCRIPT).toContain("$env:T3LAB_CLI_DIR");
    expect(APPEND_SCRIPT).toContain("DoNotExpandEnvironmentNames");
    expect(APPEND_SCRIPT).toContain("ExpandString");
  });
});
