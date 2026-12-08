import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadLanguage, makeT } from "../i18n";
import type { LinkNote, LinkRefusal } from "../core/promptLink";
import { PromptLinkBanner, noteText } from "./PromptLinkBanner";

const noop = () => {};

describe("PromptLinkBanner", () => {
  it("says the draft came from a link and that nothing was sent", () => {
    const html = renderToStaticMarkup(<PromptLinkBanner banner={{ kind: "opened", notes: [] }} onDismiss={noop} />);
    expect(html).toContain("Opened from a link — check before sending");
    expect(html).toContain("Nothing was sent");
    expect(html).toContain('role="status"');
  });

  it("lists what was ignored and shows the suggested agent without applying it", () => {
    const html = renderToStaticMarkup(
      <PromptLinkBanner banner={{ kind: "opened", agent: "claude-code", notes: [{ code: "project-unknown", value: "Secret" }, { code: "prompt-truncated", limit: 4000 }] }} agentName="Your Claude Code" onDismiss={noop} />,
    );
    expect(html).toContain("Secret");
    expect(html).toContain("4000 characters");
    expect(html).toContain("Your Claude Code");
    expect(html).toContain("Your agent choice is unchanged");
  });

  it("shows why a link was refused", () => {
    const html = renderToStaticMarkup(<PromptLinkBanner banner={{ kind: "refused", reason: "unknown-action" }} onDismiss={noop} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("t3lab://new?prompt=");
  });

  it("has English and Vietnamese text for every note and refusal", async () => {
    const notes: LinkNote[] = [{ code: "prompt-truncated", limit: 4000 }, { code: "project-unknown", value: "X" }, { code: "project-ambiguous", value: "X" }, { code: "agent-invalid" }];
    const reasons: LinkRefusal[] = ["not-a-link", "unknown-action", "too-long", "empty-prompt", "malformed"];
    await loadLanguage("vi");
    for (const lang of ["en", "vi"] as const) {
      const t = makeT(lang);
      for (const n of notes) expect(noteText(t, n)).not.toMatch(/promptLink\.|\{/);
      for (const r of reasons) {
        const html = renderToStaticMarkup(<PromptLinkBanner banner={{ kind: "refused", reason: r }} onDismiss={noop} />);
        expect(html).not.toContain("promptLink.");
      }
    }
    expect(makeT("vi")("promptLink.banner")).toBe("Mở từ một liên kết — kiểm tra trước khi gửi");
  });
});
