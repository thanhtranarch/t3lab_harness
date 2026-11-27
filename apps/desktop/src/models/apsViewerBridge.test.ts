import { describe, expect, it } from "vitest";
import { viewerBridge, viewerFrameUrl } from "./apsViewerBridge";

/** The APS Viewer wrapper without a browser: a fake frame window and message events. */
describe("APS Viewer bridge", () => {
  const origin = "http://127.0.0.1:47471";
  const setup = (token = async () => ({ accessToken: "tok-1", expiresIn: 3000 })) => {
    const posted: { m: unknown; to: string }[] = [];
    const frame = { postMessage: (m: unknown, to: string) => posted.push({ m, to }) } as unknown as Window;
    const states: unknown[] = [];
    const picks: unknown[] = [];
    const b = viewerBridge({ frame: () => frame, origin, urn: "dXJuOnRlc3Q", token, onState: (s) => states.push(s), onSelection: (i) => picks.push(i) });
    const msg = (data: unknown, from = origin, source: unknown = frame) => b.onMessage({ data, origin: from, source } as MessageEvent);
    return { b, posted, states, picks, msg, frame };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("sends the URN and a token to the Core's origin when the frame is ready, and a fresh token on request", async () => {
    const { posted, states, msg } = setup();
    msg({ type: "t3-aps-ready" });
    await tick();
    expect(states).toEqual([{ state: "loading" }]);
    expect(posted).toEqual([{ m: { type: "t3-aps-open", urn: "dXJuOnRlc3Q", token: "tok-1", expiresIn: 3000 }, to: origin }]);
    msg({ type: "t3-aps-token" });
    await tick();
    expect(posted[1]!.m).toMatchObject({ type: "t3-aps-token", token: "tok-1" });
    msg({ type: "t3-aps-loaded" });
    expect(states.at(-1)).toEqual({ state: "loaded" });
  });

  it("ignores messages from another origin or window", async () => {
    const { posted, msg } = setup();
    msg({ type: "t3-aps-ready" }, "https://evil.example");
    msg({ type: "t3-aps-ready" }, origin, {});
    msg("not an object");
    await tick();
    expect(posted).toEqual([]);
  });

  it("reports token errors and passes selections and isolate calls through", async () => {
    const { states, picks, msg, b, posted } = setup(async () => Promise.reject(new Error("Not signed in to Autodesk")));
    msg({ type: "t3-aps-ready" });
    await tick();
    expect(states.at(-1)).toEqual({ state: "error", text: "Not signed in to Autodesk" });
    msg({ type: "t3-aps-selection", items: [{ dbId: 4, externalId: "abc-1" }] });
    expect(picks).toEqual([[{ dbId: 4, externalId: "abc-1" }]]);
    b.isolate(["abc-1"]);
    expect(posted.at(-1)).toEqual({ m: { type: "t3-aps-isolate", externalIds: ["abc-1"] }, to: origin });
    expect(viewerFrameUrl(origin)).toBe(`${origin}/aps/viewer`);
  });
});
