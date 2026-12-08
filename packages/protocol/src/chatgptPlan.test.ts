import { describe, expect, it } from "vitest";
import {
  CHATGPT_API_BASE,
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_PLAN_KIND,
  CHATGPT_SCOPES,
  RequestSchemas,
  UNKNOWN_WINDOW,
  chatgptAuthorizeUrl,
  chatgptAvailability,
  chatgptCallbackUrl,
  classifyChatgptTokenError,
  clientIdFromFile,
  parseChatgptModels,
  policyAllowsCloudAccount,
  resolveChatgptClientId,
} from "./index.js";

describe("Sign in with ChatGPT: switched off without a client id (QX4)", () => {
  it("has no client id unless one is configured", () => {
    expect(resolveChatgptClientId({})).toBeUndefined();
    expect(resolveChatgptClientId({ env: "  ", file: "" })).toBeUndefined();
    expect(resolveChatgptClientId({ env: "bad id with spaces" })).toBeUndefined();
    expect(resolveChatgptClientId({ env: "app_abc123" })).toBe("app_abc123");
    // The environment wins over the shipped file.
    expect(resolveChatgptClientId({ env: "from-env", file: "from-file" })).toBe("from-env");
    expect(resolveChatgptClientId({ file: CHATGPT_DYNAMIC_CLIENT_ID })).toBe(CHATGPT_DYNAMIC_CLIENT_ID);
  });

  it("reads chatgpt-client.json leniently and safely", () => {
    expect(clientIdFromFile(undefined)).toBeUndefined();
    expect(clientIdFromFile("not json")).toBeUndefined();
    expect(clientIdFromFile('{"clientId": 5}')).toBeUndefined();
    expect(clientIdFromFile('﻿{"clientId":"app_1"}')).toBe("app_1");
  });

  it("checks the client id first, then the kill switch, then the IT policy", () => {
    expect(chatgptAvailability({ clientId: undefined, killed: true, policyAllows: false })).toBe("no-client");
    expect(chatgptAvailability({ clientId: "x", killed: true, policyAllows: false })).toBe("killed");
    expect(chatgptAvailability({ clientId: "x", killed: false, policyAllows: false })).toBe("policy");
    expect(chatgptAvailability({ clientId: "x", killed: false, policyAllows: true })).toBe("ok");
  });

  it("is covered by the IT policy's cloudProviders list by its own kind, not by openai", () => {
    const plan = { id: "chatgpt-plan", kind: CHATGPT_PLAN_KIND };
    expect(policyAllowsCloudAccount({}, plan)).toBe(true);
    expect(policyAllowsCloudAccount({ cloudProviders: "off" }, plan)).toBe(false);
    expect(policyAllowsCloudAccount({ cloudProviders: ["openai"] }, plan)).toBe(false);
    expect(policyAllowsCloudAccount({ cloudProviders: ["chatgpt-plan"] }, plan)).toBe(true);
  });

  it("has a conservative window like every other provider kind", () => {
    expect(UNKNOWN_WINDOW[CHATGPT_PLAN_KIND]).toBeGreaterThan(0);
  });
});

describe("the authorize URL", () => {
  const base = { hostId: "urn:uuid:1", redirectUri: chatgptCallbackUrl(5123), state: "st", nonce: "no", codeChallenge: "ch" };

  it("sends exactly the documented parameters, PKCE S256, on 127.0.0.1", () => {
    const u = new URL(chatgptAuthorizeUrl({ ...base, clientId: CHATGPT_DYNAMIC_CLIENT_ID, register: true }));
    expect(u.origin + u.pathname).toBe("https://auth.openai.com/api/accounts/authorize");
    const q = Object.fromEntries(u.searchParams);
    expect(q).toEqual({
      response_type: "code",
      client_id: CHATGPT_DYNAMIC_CLIENT_ID,
      agent_name_hint: "T3Lab Harness",
      ext_agent_host_id: "urn:uuid:1",
      redirect_uri: "http://127.0.0.1:5123/auth/callback",
      scope: CHATGPT_SCOPES.join(" "),
      resource: CHATGPT_API_BASE,
      state: "st",
      nonce: "no",
      code_challenge_method: "S256",
      code_challenge: "ch",
    });
    expect(q.scope).toContain("chatgpt.tokens.use.direct");
    expect(q.redirect_uri).not.toContain("localhost");
  });

  it("omits agent_name_hint when re-authorizing with the issued client id", () => {
    const u = new URL(chatgptAuthorizeUrl({ ...base, clientId: "issued_1", register: false }));
    expect(u.searchParams.get("client_id")).toBe("issued_1");
    expect(u.searchParams.has("agent_name_hint")).toBe(false);
  });
});

describe("token endpoint errors", () => {
  it("asks for a new sign-in only on terminal refresh errors", () => {
    for (const code of ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]) {
      expect(classifyChatgptTokenError(400, { error: code })).toBe("reauth");
    }
    expect(classifyChatgptTokenError(401, { error: { code: "subscription_sharing_invalid_user" } })).toBe("reauth");
    expect(classifyChatgptTokenError(401, { error: "invalid_client" })).toBe("client");
  });

  it("keeps the credentials on network failures and server errors", () => {
    expect(classifyChatgptTokenError("network", {})).toBe("transient");
    expect(classifyChatgptTokenError(503, { error: "invalid_grant" })).toBe("transient");
    expect(classifyChatgptTokenError(400, { error: "something_else" })).toBe("other");
  });
});

describe("the model list", () => {
  it("keeps visible models in the server's order with their display names", () => {
    const models = parseChatgptModels({
      models: [
        { slug: "model-b", display_name: "Model B", visibility: "list" },
        { slug: "hidden", display_name: "Hidden", visibility: "hide" },
        { slug: "model-a", visibility: "list", context_window: 100000, input_modalities: ["text", "image"] },
        { slug: "model-b", display_name: "dup", visibility: "list" },
        { display_name: "no slug", visibility: "list" },
      ],
    });
    expect(models).toEqual([
      { slug: "model-b", displayName: "Model B" },
      { slug: "model-a", displayName: "model-a", contextWindow: 100000, vision: true },
    ]);
  });

  it("reads a standard data list too, and nothing from garbage", () => {
    expect(parseChatgptModels({ data: [{ id: "m1" }, { nope: 1 }] })).toEqual([{ slug: "m1", displayName: "m1" }]);
    expect(parseChatgptModels(null)).toEqual([]);
    expect(parseChatgptModels({ models: "x" })).toEqual([]);
  });
});

describe("RPC schemas", () => {
  it("needs nothing but booleans to sign in, and accepts the notice explicitly", () => {
    expect(RequestSchemas["chatgpt.signIn"].parse({})).toEqual({ open: false, acceptNotice: false, newAccount: false });
    expect(RequestSchemas["chatgpt.signIn"].parse({ acceptNotice: true }).acceptNotice).toBe(true);
  });
});
