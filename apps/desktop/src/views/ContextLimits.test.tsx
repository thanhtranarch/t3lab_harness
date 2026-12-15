import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContextSnapshot, MessageAttachment } from "@t3lab/protocol";
import { chipMeta, limitNote } from "../core/composer";
import { fmtTokens } from "../core/context";
import { serverKeyHint } from "../core/secrets";
import { DraftChips } from "./ComposerParts";
import { ContextPanel, ModelLimitsForm } from "./ContextPanel";

const cut: MessageAttachment = { kind: "file", format: "text", name: "Spec.md", path: "Spec.md", size: 200_000, text: "x".repeat(8192), chars: 200_000, truncated: true, tokens: 2060, fullTokens: 50_000, limitTokens: 2048 };

describe("attachment limit note", () => {
  it("says how large the file is and what this model allows, only when it was cut", () => {
    expect(limitNote(cut, fmtTokens)).toBe(`Spec.md is about ${fmtTokens(50_000)} tokens; this model allows about ${fmtTokens(2048)} per file, so the model gets the first ${fmtTokens(2048)} and can read the rest with its tools.`);
    expect(limitNote({ ...cut, truncated: false }, fmtTokens)).toBeUndefined();
    // Without a model there is no model limit to name.
    expect(limitNote({ ...cut, limitTokens: undefined }, fmtTokens)).toBeUndefined();
    const html = renderToStaticMarkup(<DraftChips items={[{ key: "f:Spec.md", ref: { kind: "file", path: "Spec.md" }, resolved: cut }]} onRemove={() => {}} />);
    expect(html).toContain(`this model allows about ${fmtTokens(2048)} per file`);
    expect(html).toContain(", cut");
  });

  it("a PDF that goes natively says so instead", () => {
    const pdf: MessageAttachment = { ...cut, format: "pdf", name: "Spec.pdf", pages: 3, native: { mediaType: "application/pdf", blob: "a".repeat(64), bytes: 9000, pages: 3, tokens: 11_604 }, tokens: 11_604 };
    expect(chipMeta(pdf, fmtTokens)).toContain("sent as PDF");
    expect(chipMeta(pdf, fmtTokens)).not.toContain("cut");
    expect(limitNote(pdf, fmtTokens)).toBeUndefined();
  });
});

const snap = (patch: Partial<ContextSnapshot> = {}): ContextSnapshot => ({
  blocks: [{ kind: "tools", label: "Tool definitions", tokens: 3000, count: 40 }, { kind: "history", label: "Conversation", tokens: 200, count: 1 }],
  tokens: 3200, window: 8192, windowSource: "model", compactAt: 6553, at: "2026-11-27T00:00:00Z",
  limits: { perFileTokens: 2048, totalTokens: 2496, maxAttachments: 2, keepTurns: 2, nativePdf: false },
  ...patch,
});

describe("Context Inspector notes", () => {
  it("warns about tool definitions in a small window and shows the derived limits", () => {
    const html = renderToStaticMarkup(<ContextPanel snap={snap({ warnings: [{ code: "tools_small_window", text: "This model has a small window (8,192 tokens). The 40 tool definitions take about 3,000 tokens (37%) of every request." }] })} onClose={() => {}} />);
    expect(html).toContain('role="note"');
    expect(html).toContain("The 40 tool definitions take about 3,000 tokens (37%)");
    expect(html).toContain("One attachment");
    expect(html).toContain(`up to ${fmtTokens(2496)}, 2 files`);
    expect(html).toContain("Sent as their text layer");
  });

  it("marks an assumed window and has no note for a large one", () => {
    expect(renderToStaticMarkup(<ContextPanel snap={snap({ windowSource: "assumed" })} onClose={() => {}} />)).toContain("(assumed: not reported)");
    expect(renderToStaticMarkup(<ContextPanel snap={snap({ window: 200_000 })} onClose={() => {}} />)).not.toContain('role="note"');
  });

  it("the per-model form has the window, the attachment share and the PDF choice", () => {
    const html = renderToStaticMarkup(<ModelLimitsForm label="qwen" value={{ window: 4096, attachmentShare: 0.3, nativePdf: false }} onSave={() => {}} />);
    expect(html).toContain("Limits for qwen");
    expect(html).toContain('value="4096"');
    expect(html).toContain('value="30"');
    expect(html).toContain("Max attachment share");
    expect(html).toContain("Use the defaults");
  });

  it("server key hint: keychain in the desktop app, memory in the browser", () => {
    expect(serverKeyHint(true)).toMatch(/Windows Credential Manager.*Never written to accounts.json/);
    expect(serverKeyHint(false)).toMatch(/no keychain.*memory/);
  });
});
