import type { LocalModelState, LocalPackView } from "@t3lab/protocol";
import { DEFAULT_LOCAL_MODEL_SETTINGS } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { setLanguagePref } from "../i18n";
import { LocalModelChoice, LocalModelSettings, localBusy, packStateText } from "./LocalModelSettings";
import { chipPercent } from "./LocalPackChip";

afterEach(() => setLanguagePref("en", { remember: false }));

const GB = 1024 ** 3;
const pack = (over: Partial<LocalPackView>): LocalPackView => ({ id: "starter", title: "Starter", kind: "chat", stage: "starter", license: { name: "Apache-2.0" }, minRamGb: 8, size: 3 * GB, fits: true, allowed: true, state: "not-installed", done: 0, ...over });
const state = (over: Partial<LocalModelState> = {}): LocalModelState => ({
  settings: { ...DEFAULT_LOCAL_MODEL_SETTINGS },
  advice: null,
  manifest: { source: "release", at: "2026-12-17T00:00:00Z" },
  packs: [pack({}), pack({ id: "standard", title: "Standard", stage: "background", size: 5 * GB, minRamGb: 16 })],
  builtin: { state: "not-installed" },
  pulls: [],
  policy: { allowed: true, source: "internet" },
  ...over,
});
const fakeCore = { call: () => new Promise(() => {}) } as unknown as CoreClient;
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore}>{node}</CoreContext.Provider>);

describe("Settings → Local model (LM03, LM05, LM17)", () => {
  it("lists the packs with size, licence, state and the actions each state allows", () => {
    const html = render(<LocalModelSettings initial={state({ packs: [pack({ state: "downloading", done: 1.5 * GB }), pack({ id: "pro", title: "Pro", stage: "optional", fits: false, state: "installed", done: 12 * GB, size: 12 * GB })] })} />);
    expect(html).toContain("Starter");
    expect(html).toContain("3.0 GB");
    expect(html).toContain("Licence Apache-2.0, needs 8 GB RAM");
    expect(html).toContain("Downloading: 50 %");
    expect(html).toContain(">Pause<");
    expect(html).toContain("too big for this PC");
    expect(html).toContain("Installed");
    expect(html).toContain(">Remove<");
    expect(html).toContain("Pack list from the newest release");
    expect(html).toContain("Load the model when a chat opens");
    expect(html).toContain("Built-in runtime: not installed");
  });

  it("says so when the IT policy turns the local model off or allows packs only from a share", () => {
    expect(render(<LocalModelSettings initial={state({ policy: { allowed: false, source: "internet" } })} />)).toContain("policy turns the local model off");
    const share = render(<LocalModelSettings initial={state({ policy: { allowed: true, source: "share" }, shareFolder: "\\\\server\\t3lab" })} />);
    expect(share).toContain("Import from the team folder");
    expect(share).toMatch(/<button[^>]*disabled=""[^>]*>Check for packs</);
  });

  it("first run: offers Local, Both and Cloud with the Starter size, and hides itself when the policy says no", () => {
    const html = render(<LocalModelChoice initial={state()} />);
    expect(html).toContain("Free local model");
    expect(html).toContain("Both (local first, cloud for hard tasks)");
    expect(html).toContain("Starter download: 3.0 GB.");
    // The background question comes after a choice of Local or Both, once.
    expect(html).not.toContain("in the background?");
    const chose = render(<LocalModelChoice initial={state({ settings: { ...DEFAULT_LOCAL_MODEL_SETTINGS, choice: "both" } })} />);
    expect(chose).toContain("Download the Standard pack (5.0 GB) in the background?");
    expect(render(<LocalModelChoice initial={state({ settings: { ...DEFAULT_LOCAL_MODEL_SETTINGS, choice: "both", backgroundPacks: "no" } })} />)).not.toContain("in the background?");
    expect(render(<LocalModelChoice initial={state({ policy: { allowed: false, source: "internet" } })} />)).toBe("");
  });

  it("works out the rail chip's percent and when to read again", () => {
    expect(chipPercent(state())).toBeUndefined();
    expect(chipPercent(state({ packs: [pack({ state: "downloading", done: GB }), pack({ id: "b", state: "queued", size: GB })] }))).toBe(25);
    expect(localBusy(state({ packs: [pack({ state: "queued" })] }))).toBe(true);
    expect(localBusy(state({ pulls: [{ accountId: "ollama", model: "m", state: "pulling", status: "" }] }))).toBe(true);
    expect(localBusy(state())).toBe(false);
    expect(packStateText(pack({ state: "paused", done: GB }))).toBe("Paused at 33 %");
  });
});
