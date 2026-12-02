import { describe, expect, it } from "vitest";
import { SECRET_ENV, childEnv } from "../src/security/childEnv.js";

describe("childEnv", () => {
  const base: NodeJS.ProcessEnv = {
    PATH: "/usr/bin",
    HOME: "/home/x",
    ANTHROPIC_API_KEY: "sk-a",
    OPENAI_API_KEY: "sk-o",
    GITHUB_TOKEN: "gh",
    CLIENT_SECRET: "s",
    DB_PASSWORD: "p",
    T3_SERVER_KEY_local: "k1",
    T3_CLOUD_REGION: "us",
    T3_A2A_KEY_peer: "k2",
    T3_TOOL_KEY_x: "k3",
    APS_REFRESH_TOKEN: "r",
    T3_CORE_TOKEN: "core",
    T3_PACKAGED: "1",
    NODE_ENV: "test",
  };

  it("drops every variable that looks like a secret and keeps the rest", () => {
    const env = childEnv(base);
    expect(Object.keys(env).sort()).toEqual(["HOME", "NODE_ENV", "PATH", "T3_PACKAGED"]);
  });

  it("does not change the base", () => {
    const copy = { ...base };
    childEnv(base, { T3_CORE_TOKEN: "x" });
    expect(base).toEqual(copy);
  });

  it("passes the Core token and other extras only when asked", () => {
    expect(childEnv(base).T3_CORE_TOKEN).toBeUndefined();
    const env = childEnv(base, { T3_CORE_TOKEN: "fresh", T3_PORT: "1234" });
    expect(env.T3_CORE_TOKEN).toBe("fresh");
    expect(env.T3_PORT).toBe("1234");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("matches names without regard to case", () => {
    expect(SECRET_ENV.test("anthropic_api_key")).toBe(true);
    expect(childEnv({ aps_client_id: "x", Path: "p" })).toEqual({ Path: "p" });
  });

  it("skips variables with no value", () => {
    expect(childEnv({ A: undefined, B: "b" })).toEqual({ B: "b" });
  });
});
