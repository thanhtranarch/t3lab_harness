import type { ChatgptPlanStatus } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatGptPlanCard } from "./ChatGptPlanPanel";

const st = (over: Partial<ChatgptPlanStatus>): ChatgptPlanStatus => ({ availability: "ok", state: "signed-out", noticeAccepted: false, persistence: "keychain", usageUrl: "https://chatgpt.com/#settings", ...over });

describe("Sign in with ChatGPT in Connections", () => {
  it("is disabled with a short note when this build has no client id, and offers nothing to press", () => {
    const html = renderToStaticMarkup(<ChatGptPlanCard st={st({ availability: "no-client", state: "off" })} />);
    expect(html).toContain("Off in this build");
    expect(html).toContain("registers this app with OpenAI");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sign in with ChatGPT<\/button>/);
    expect(html).not.toContain("Accept and sign in");
    expect(html).not.toContain("Credential Manager");
  });

  it("says when the remote switch turned it off, and keeps the button disabled", () => {
    const html = renderToStaticMarkup(<ChatGptPlanCard st={st({ availability: "killed" })} />);
    expect(html).toContain("Turned off for now by T3Lab");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sign in with ChatGPT<\/button>/);
  });

  it("shows the notice (rule 5) with OpenAI's wording before the first sign-in", () => {
    const html = renderToStaticMarkup(<ChatGptPlanCard st={st({})} notice />);
    expect(html).toContain("You&#x27;re using your ChatGPT plan");
    expect(html).toContain("Eligible usage in this app uses your ChatGPT plan");
    expect(html).toContain("never in scheduled or background runs");
    expect(html).toContain("Accept and sign in");
  });

  it("signed in: the account, Manage usage, Sign out, and the usage-limit message", () => {
    const html = renderToStaticMarkup(<ChatGptPlanCard st={st({ state: "signed-in", email: "a@example.com", noticeAccepted: true, usageLimited: true })} />);
    expect(html).toContain("Signed in as a@example.com");
    expect(html).toContain("Manage usage");
    expect(html).toContain("Sign out");
    expect(html).toContain("usage limit for this app was reached");
    expect(html).toContain("Windows Credential Manager");
  });
});
