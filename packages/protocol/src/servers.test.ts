import { describe, expect, it } from "vitest";
import { classifyHost, isLocalWhere, parseServerUrl } from "./servers.js";

describe("classifyHost", () => {
  it.each([
    ["localhost", "this-pc"],
    ["127.0.0.1", "this-pc"],
    ["127.5.0.9", "this-pc"],
    ["[::1]", "this-pc"],
    ["::ffff:127.0.0.1", "this-pc"],
    ["0.0.0.0", "this-pc"],
    ["10.0.4.12", "lan"],
    ["172.16.0.1", "lan"],
    ["172.31.255.255", "lan"],
    ["192.168.1.20", "lan"],
    ["169.254.10.10", "lan"],
    ["100.100.1.2", "lan"],
    ["fd12:3456::1", "lan"],
    ["fe80::1", "lan"],
    ["gpu-server", "lan"],
    ["gpu01.local", "lan"],
    ["llm.corp.internal", "lan"],
    ["172.32.0.1", "cloud"],
    ["8.8.8.8", "cloud"],
    ["api.openai.com", "cloud"],
    ["gateway.example.com", "cloud"],
    ["2001:db8::1", "cloud"],
  ] as const)("%s is %s", (host, where) => {
    expect(classifyHost(host)).toBe(where);
  });

  it("counts this PC and the office network as local", () => {
    expect([isLocalWhere("this-pc"), isLocalWhere("lan"), isLocalWhere("cloud"), isLocalWhere(undefined)]).toEqual([true, true, false, false]);
  });
});

describe("parseServerUrl", () => {
  it("normalises the address and finds where it runs", () => {
    expect(parseServerUrl(" http://192.168.1.20:8000/v1/ ")).toEqual({ ok: true, value: { baseUrl: "http://192.168.1.20:8000/v1", host: "192.168.1.20", where: "lan" } });
    expect(parseServerUrl("https://LLM.Example.com/v1")).toMatchObject({ ok: true, value: { baseUrl: "https://llm.example.com/v1", where: "cloud" } });
    expect(parseServerUrl("http://[::1]:1234/v1")).toMatchObject({ ok: true, value: { host: "::1", where: "this-pc" } });
    expect(parseServerUrl("http://localhost:8080")).toMatchObject({ ok: true, value: { baseUrl: "http://localhost:8080", where: "this-pc" } });
  });

  it.each([
    ["", /Enter the server address/],
    ["192.168.1.20:8000", /not a valid address|Only http/],
    ["not a url", /not a valid address/],
    ["ftp://files.example.com/v1", /Only http/],
    ["file:///C:/models", /Only http/],
    ["http://user:pass@10.0.0.2/v1", /user name or password/],
    ["http://10.0.0.2/v1?key=abc", /query/],
  ])("rejects %j", (input, msg) => {
    const r = parseServerUrl(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});
