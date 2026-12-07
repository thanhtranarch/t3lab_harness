import { agentLanguageInstruction, DEFAULT_UI_SETTINGS, DEVICE_NEVER_METHODS, type AgentLanguage, type ChatRequest, type ProviderAdapter } from "@t3lab/protocol";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLI_METHODS } from "../src/api/server.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { UiSettingsStore } from "../src/ui/settings.js";

describe("UI language and the agent's answer language (12.2)", () => {
  it("keeps the settings in ui.json, with defaults and validation", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ui-"));
    const file = join(dir, "ui.json");
    const s = new UiSettingsStore(file);
    expect(s.get()).toEqual(DEFAULT_UI_SETTINGS);
    expect(s.set({ language: "vi" })).toEqual({ language: "vi", agentLanguage: "same", welcomeDone: false });
    expect(new UiSettingsStore(file).get()).toEqual({ language: "vi", agentLanguage: "same", welcomeDone: false });
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ language: "vi" });
    expect(() => s.set({ language: "fr" as "vi" })).toThrow();
  });

  it("welcome screen: closed once, kept; an install from before it counts as done when it has chats", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ui-"));
    const file = join(dir, "ui.json");
    expect(new UiSettingsStore(file, () => false).get().welcomeDone).toBe(false);
    expect(new UiSettingsStore(file, () => true).get().welcomeDone).toBe(true);
    // An old ui.json (language only) and chats: done, and saved as done with the next change.
    writeFileSync(file, JSON.stringify({ language: "vi", agentLanguage: "same" }));
    const old = new UiSettingsStore(file, () => true);
    expect(old.get()).toEqual({ language: "vi", agentLanguage: "same", welcomeDone: true });
    old.set({ agentLanguage: "vi" });
    expect(new UiSettingsStore(file, () => false).get().welcomeDone).toBe(true);
    // A new install: Start closes it for good.
    const fresh = new UiSettingsStore(join(dir, "new.json"), () => false);
    expect(fresh.set({ welcomeDone: true }).welcomeDone).toBe(true);
    expect(new UiSettingsStore(join(dir, "new.json"), () => false).get().welcomeDone).toBe(true);
  });

  it("adds one line to the native agent's instructions only when the user picked a language", async () => {
    let seen: ChatRequest | undefined;
    const spy: ProviderAdapter = { ...new MockAdapter(), kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat(req) { seen = req; yield { type: "finish", reason: "stop" }; } };
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, spy);
    const store = new Store(openDatabase(":memory:"));
    let lang: AgentLanguage = "same";
    const runner = new Runner(store, new EventBus(store), providers, undefined, undefined, {
      nativeSettings: () => ({ instructions: "Use metric units.", maxSteps: 4, toolResultChars: 4000, reasoning: "off" }),
      answerLanguage: () => agentLanguageInstruction(lang),
    });
    const c = store.createConversation();
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "Tường này dày bao nhiêu?" }).done;
    expect(seen!.messages[0]).toEqual({ role: "system", parts: [{ type: "text", text: "Use metric units." }] });
    lang = "vi";
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "How thick is this wall?" }).done;
    expect(seen!.messages[0]).toEqual({ role: "system", parts: [{ type: "text", text: `Use metric units.\n\n${agentLanguageInstruction("vi")}` }] });
    lang = "en";
    await runner.send({ conversationId: c.id, accountId: "p", model: "m", text: "again" }).done;
    expect((seen!.messages[0]!.parts[0] as { text: string }).text).toContain("Answer in English");
    expect(agentLanguageInstruction("same")).toBeUndefined();
  });

  it("is for the UI token only: not for the CLI and never for a device", () => {
    for (const m of ["ui.settings", "ui.setSettings"] as const) {
      expect(CLI_METHODS.has(m)).toBe(false);
      expect(DEVICE_NEVER_METHODS).toContain(m);
    }
  });
});
