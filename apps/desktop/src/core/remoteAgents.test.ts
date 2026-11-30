import type { A2aCardTest } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { authToSave, canAdd, initialAuth, nameAfterTest, SCHEME_KEY } from "./remoteAgents";
import { en } from "../i18n/en";

const card = (schemes: NonNullable<A2aCardTest["card"]>["authSchemes"]): A2aCardTest => ({
  ok: true,
  cardUrl: "https://a.example/.well-known/agent-card.json",
  endpoint: { url: "https://a.example/rpc", protocolVersion: "1.0" },
  where: "cloud",
  host: "a.example",
  warnings: [],
  card: { name: "A", description: "", version: "1", streaming: true, pushNotifications: false, skills: [], inputModes: [], outputModes: [], authSchemes: schemes, authRequired: schemes.length > 0, requiredExtensions: [], signed: false },
});

describe("remote agent form helpers", () => {
  it("starts with the card's first scheme we can send", () => {
    expect(initialAuth(undefined)).toEqual({ kind: "none", header: "" });
    expect(initialAuth(card([{ name: "o", kind: "oauth2", usable: false }]))).toEqual({ kind: "none", header: "" });
    expect(initialAuth(card([{ name: "o", kind: "oauth2", usable: false }, { name: "k", kind: "apiKey", header: "X-Key", location: "header", usable: true }]))).toEqual({ kind: "apiKey", header: "X-Key" });
    expect(initialAuth(card([{ name: "b", kind: "bearer", usable: true }]))).toEqual({ kind: "bearer", header: "" });
  });

  it("checks the key and header before saving", () => {
    expect(authToSave("none", "", "ignored")).toEqual({ ok: true, auth: { kind: "none" } });
    expect(authToSave("bearer", "", "  ")).toEqual({ ok: false, reason: "remote.needKey" });
    expect(authToSave("bearer", "", " tok ")).toEqual({ ok: true, auth: { kind: "bearer" }, apiKey: "tok" });
    expect(authToSave("apiKey", "Bad Header", "k")).toEqual({ ok: false, reason: "remote.needHeader" });
    expect(authToSave("apiKey", "X-API-Key", "k")).toEqual({ ok: true, auth: { kind: "apiKey", header: "X-API-Key" }, apiKey: "k" });
    // A key header may not replace a header the client sets itself.
    for (const h of ["Content-Type", "accept", "A2A-Version", " a2a-version "]) expect(authToSave("apiKey", h, "k")).toEqual({ ok: false, reason: "remote.reservedHeader" });
    expect(en.remote.reservedHeader).toBeTruthy();
  });

  it("the name follows the last card tested unless the user typed one", () => {
    const named = (n: string): A2aCardTest => ({ ...card([]), card: { ...card([]).card!, name: n } });
    // Filled in from the first card, then another URL is tested: the second card's name.
    const first = nameAfterTest("", false, named("First agent"));
    expect(first).toBe("First agent");
    expect(nameAfterTest(first, false, named("Second agent"))).toBe("Second agent");
    expect(nameAfterTest(first, false, { ok: false, error: "x", warnings: [] })).toBe("");
    // A name the user typed stays.
    expect(nameAfterTest("My checker", true, named("Second agent"))).toBe("My checker");
    expect(nameAfterTest("  ", true, named("Second agent"))).toBe("Second agent");
  });

  it("can add only a card that was read with an endpoint", () => {
    expect(canAdd(undefined)).toBe(false);
    expect(canAdd({ ok: false, error: "x", warnings: [] })).toBe(false);
    expect(canAdd(card([]))).toBe(true);
  });

  it("every scheme kind has a label", () => {
    for (const key of Object.values(SCHEME_KEY)) expect(en.remote[key.split(".")[1] as keyof typeof en.remote]).toBeTruthy();
  });
});
