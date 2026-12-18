import type { ProviderAccount } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { SlotRow } from "./ModelSlotsPanel";

const fakeCore = { call: () => new Promise(() => {}) } as unknown as CoreClient;
const accounts: ProviderAccount[] = [{ id: "ollama", kind: "ollama", label: "Ollama", credential: "local", where: "this-pc" }];
const row = (view: Parameters<typeof SlotRow>[0]["view"]) =>
  renderToStaticMarkup(<CoreContext.Provider value={fakeCore}><table><tbody><SlotRow view={view} accounts={accounts} onSave={() => {}} /></tbody></table></CoreContext.Provider>);

describe("Settings → Local model → Model slots (LM19)", () => {
  it("shows each slot's model, a borrowed one, and a missing one", () => {
    expect(row({ slot: "vision", config: { targets: [{ accountId: "ollama", model: "v" }], keepLoadedMinutes: 2 }, resolved: { slot: "vision", target: { accountId: "ollama", model: "v" }, loaded: true } })).toContain("v, loaded");
    const borrowed = row({ slot: "router", config: { targets: [] }, resolved: { slot: "helper", target: { accountId: "ollama", model: "h" }, loaded: false } });
    expect(borrowed).toContain("Router");
    expect(borrowed).toContain("Uses Helper: h");
    expect(row({ slot: "ocr", config: { targets: [{ accountId: "ollama", model: "gone" }] }, missing: "x" })).toContain("not listed by their servers now");
    expect(row({ slot: "speech", config: { targets: [] }, missing: "no model set" })).toContain(">None<");
  });
});
