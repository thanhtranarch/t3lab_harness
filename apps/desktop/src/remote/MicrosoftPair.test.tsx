import { MS_PAIR_POLL_ROUTE, MS_PAIR_START_ROUTE, type MicrosoftPairStart } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { pollMicrosoftPair, startMicrosoftPair } from "./deviceAuth";
import { MicrosoftPairCode } from "./MicrosoftPair";

const start: MicrosoftPairStart = { pairId: "x".repeat(24), userCode: "ABCD1234", verificationUri: "https://microsoft.com/devicelogin", expiresAt: "2026-01-01T10:15:00Z" };

describe("phone: pair with the Microsoft account", () => {
  it("shows the code, Microsoft's page, the steps and the honest notes", () => {
    const html = renderToStaticMarkup(<MicrosoftPairCode start={start} stage="sign-in" />);
    expect(html).toContain("ABCD1234");
    expect(html).toContain('href="https://microsoft.com/devicelogin"');
    expect(html).toContain("Sign in with the same work account as the PC");
    expect(html).toContain("Waiting for the Microsoft sign-in");
    expect(html).toContain("Microsoft only proves who you are");
    expect(html).toContain("use the pairing code instead");
    expect(html).toContain("Use a pairing code");
  });

  it("after the sign-in it waits for Allow on the PC; a refusal shows the PC's reason and Try again", () => {
    expect(renderToStaticMarkup(<MicrosoftPairCode start={start} stage="confirm" />)).toContain("press Allow on the PC");
    const html = renderToStaticMarkup(<MicrosoftPairCode start={start} stage="sign-in" error="The PC did not allow this phone." />);
    expect(html).toContain("The PC did not allow this phone.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("ABCD1234");
  });

  it("talks to the PC only: POST to the two pairing routes on the page's own origin, and passes the PC's error on", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      if (url.endsWith(MS_PAIR_START_ROUTE)) return new Response(JSON.stringify(start), { status: 200 });
      return new Response(JSON.stringify({ error: "Pairing with a Microsoft account is off on this PC." }), { status: 403 });
    }) as typeof fetch;
    await expect(startMicrosoftPair("http://192.168.1.5:7800", "iPhone", fake)).resolves.toEqual(start);
    await expect(pollMicrosoftPair("http://192.168.1.5:7800", start.pairId, fake)).rejects.toThrow("is off on this PC");
    expect(calls).toEqual([
      { url: `http://192.168.1.5:7800${MS_PAIR_START_ROUTE}`, body: { name: "iPhone" } },
      { url: `http://192.168.1.5:7800${MS_PAIR_POLL_ROUTE}`, body: { pairId: start.pairId } },
    ]);
  });
});
