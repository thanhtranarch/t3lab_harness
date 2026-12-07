import { describe, expect, it } from "vitest";
import { ACCOUNT_LABEL_MAX, ConnSettingsRequestSchemas, RUNTIME_ENV_MAX, RUNTIME_ENV_VALUE_MAX, runtimeEnvNameError } from "./connSettings.js";
import { RequestSchemas } from "./api.js";

const rename = ConnSettingsRequestSchemas["provider.rename"];
const runtime = ConnSettingsRequestSchemas["agents.setRuntime"];
const msg = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues.map((i) => i.message).join("; ");

describe("provider.rename", () => {
  it("trims the name and allows an empty one (back to the default)", () => {
    expect(rename.parse({ accountId: "a", label: "  Office server  " }).label).toBe("Office server");
    expect(rename.parse({ accountId: "a", label: "   " }).label).toBe("");
  });
  it("refuses a name over 80 characters and control characters", () => {
    expect(rename.safeParse({ accountId: "a", label: "x".repeat(ACCOUNT_LABEL_MAX) }).success).toBe(true);
    expect(msg(rename.safeParse({ accountId: "a", label: "x".repeat(ACCOUNT_LABEL_MAX + 1) }))).toMatch(/at most 80/);
    expect(rename.safeParse({ accountId: "a", label: "a\nb" }).success).toBe(false);
  });
});

describe("agents.setRuntime", () => {
  it("takes a program and variables, or nothing (clear)", () => {
    expect(runtime.safeParse({ id: "x" }).success).toBe(true);
    expect(runtime.safeParse({ id: "x", program: "C:\\tools\\agent.cmd", env: { CODEX_HOME: "D:\\data", A_1: "" } }).success).toBe(true);
  });
  it("refuses bad names, PATH, NODE_OPTIONS and T3_ names", () => {
    for (const name of ["path", "1A", "A-B", "A B", "", "PATH", "NODE_OPTIONS", "T3_CORE_TOKEN", "T3_X"]) {
      expect(runtime.safeParse({ id: "x", env: { [name]: "v" } }).success, name).toBe(false);
    }
    expect(runtimeEnvNameError("PATH")).toMatch(/PATH cannot be set here/);
    expect(runtimeEnvNameError("MY_VAR")).toBeUndefined();
  });
  it("limits the count and the length of a value", () => {
    const many = Object.fromEntries(Array.from({ length: RUNTIME_ENV_MAX + 1 }, (_, i) => [`V${i}`, "1"]));
    expect(msg(runtime.safeParse({ id: "x", env: many }))).toMatch(/At most 20/);
    const ok = Object.fromEntries(Array.from({ length: RUNTIME_ENV_MAX }, (_, i) => [`V${i}`, "1"]));
    expect(runtime.safeParse({ id: "x", env: ok }).success).toBe(true);
    expect(runtime.safeParse({ id: "x", env: { A: "x".repeat(RUNTIME_ENV_VALUE_MAX) } }).success).toBe(true);
    expect(msg(runtime.safeParse({ id: "x", env: { A: "x".repeat(RUNTIME_ENV_VALUE_MAX + 1) } }))).toMatch(/A: a value has at most 2000/);
  });
  it("is part of the API schemas", () => {
    expect(RequestSchemas["provider.rename"]).toBe(rename);
    expect(RequestSchemas["agents.setRuntime"]).toBe(runtime);
  });
});
