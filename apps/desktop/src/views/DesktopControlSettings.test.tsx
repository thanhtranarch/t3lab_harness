import type { DesktopControlState } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { setLanguagePref } from "../i18n";
import { DesktopControlSettings } from "./DesktopControlSettings";

afterEach(() => setLanguagePref("en", { remember: false }));

const core = { call: () => new Promise(() => {}) } as unknown as CoreClient;
const render = (over: Partial<DesktopControlState>) =>
  renderToStaticMarkup(<CoreContext.Provider value={core}><DesktopControlSettings initial={{ mode: "off", unavailable: null, session: null, last: null, ...over }} /></CoreContext.Provider>);

describe("Settings → Desktop control", () => {
  it("shows the three modes, and Stop only while a session runs", () => {
    const off = render({});
    expect(off).toMatch(/aria-pressed="true"[^>]*>Off</);
    expect(off).not.toContain("Stop now");
    const on = render({ mode: "live", session: { mode: "live", goal: "Click Save", conversationId: "c", startedAt: "2026-12-22T00:00:00Z" } });
    expect(on).toContain("Click Save");
    expect(on).toContain("Stop now");
  });

  it("says why it cannot run here, and only Off can be pressed then", () => {
    const html = render({ mode: "live", unavailable: "policy" });
    expect(html).toContain("policy");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });

  it("says how the last session ended, also in Vietnamese", async () => {
    const last = { reason: "esc" as const, at: "2026-12-22T00:00:00Z" };
    expect(render({ mode: "live", last })).toContain("Esc");

    await setLanguagePref("vi", { remember: false });
    expect(render({ mode: "live", last })).toContain("Phiên trước dừng vì bạn nhấn Esc hai lần");
  });
});
