import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { approvalKey, PermissionCard } from "./PermissionCard";

const noop = () => {};
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const walls = { server: "revit", name: "set_parameter", risk: "write" as const, args: { instance: "Revit 2", category: "Walls", element_ids: [1, 2, 3, 4, 5, 6], level: "Level 2", parameter: "Mark", value: "W-01" } };

afterEach(() => setLanguagePref("en", { remember: false }));

describe("the approval card, readable in two seconds", () => {
  it("says what the call does in plain words, with its scope in mono and how to undo it", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} />);
    const text = plain(html);
    expect(text).toContain("Edits 6 walls in Revit 2 . You can undo it in Revit.");
    expect(html).toMatch(/<p id="[^"]+" class="perm-title">/);
    expect(html).toContain('<span class="t3-data">Revit 2</span><span class="t3-data">6 walls</span><span class="t3-data">Level 2</span>');
    expect(text).toContain("The assistant wants to run set_parameter on revit");
  });

  it("the first line: a Needs approval tag in the warning colour, the risk and who asks; no coloured border, no middle dot", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} where="Revit agent" />);
    expect(html).toContain('<span class="t3-tag tag-write">Needs approval</span><span class="t3-tag">Changes data</span>');
    expect(plain(html)).toContain("Revit agent wants to run set_parameter on revit");
    expect(html).not.toContain(" · ");
    expect(html).not.toContain("perm-args");
  });

  it("keeps the args under Details, closed, with the raw JSON under Raw", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} />);
    expect(html).toMatch(/class="t3-btn t3-btn--sm t3-btn--ghost perm-details-btn" aria-expanded="false"/);
    expect(plain(html)).toContain("Details");
    expect(html).toContain('class="disclose"');
    // Closed: the args are not drawn until Details opens.
    expect(html).not.toContain("W-01");
  });

  it("keeps the buttons and their rules: Allow once first, Deny on the right; no Allow for… for destructive calls", () => {
    const text = plain(renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} />));
    expect(text.indexOf("Allow once")).toBeLessThan(text.indexOf("Allow for this chat"));
    expect(text.indexOf("Allow for this chat")).toBeLessThan(text.indexOf("Always allow in this project"));
    expect(text.indexOf("Always allow in this project")).toBeLessThan(text.indexOf("Deny"));
    const del = renderToStaticMarkup(<PermissionCard tool={{ server: "revit", name: "delete_elements", risk: "destructive", args: { element_ids: [1, 2, 3] } }} onDecide={noop} />);
    expect(plain(del)).toContain("Deletes 3 elements in Revit . You can undo it in Revit.");
    expect(del).not.toContain("Allow for this chat");
    expect(del).not.toContain("Always allow");
  });

  it("takes focus for its keys, and never focuses a button by itself", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} />);
    expect(html).toMatch(/<section class="perm t3-card" role="alertdialog" aria-labelledby="[^"]+" tabindex="0">/);
    expect(html).toContain('aria-keyshortcuts="A"');
    expect(html).toContain('aria-keyshortcuts="D"');
    expect(html).not.toMatch(/autofocus/i);
  });

  it("A allows once and D denies; Enter, modifiers, held keys and fields do nothing", () => {
    const button = { tagName: "BUTTON" };
    expect(approvalKey({ key: "a", target: button })).toBe("allow_once");
    expect(approvalKey({ key: "A", target: button })).toBe("allow_once");
    expect(approvalKey({ key: "d", target: { tagName: "SECTION" } })).toBe("deny");
    expect(approvalKey({ key: "Enter", target: button })).toBeUndefined();
    expect(approvalKey({ key: " ", target: button })).toBeUndefined();
    expect(approvalKey({ key: "a", ctrlKey: true, target: button })).toBeUndefined();
    expect(approvalKey({ key: "d", metaKey: true, target: button })).toBeUndefined();
    expect(approvalKey({ key: "a", altKey: true, target: button })).toBeUndefined();
    expect(approvalKey({ key: "a", repeat: true, target: button })).toBeUndefined();
    expect(approvalKey({ key: "a", target: { tagName: "INPUT" } })).toBeUndefined();
    expect(approvalKey({ key: "d", target: { tagName: "textarea" } })).toBeUndefined();
    expect(approvalKey({ key: "a", target: { tagName: "DIV", isContentEditable: true } })).toBeUndefined();
  });

  it("a call it cannot put in words keeps a readable line and the tool's name", () => {
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "web", name: "fetch", risk: "network", args: { url: "https://example.com/a" } }} onDecide={noop} />);
    expect(plain(html)).toContain("Reading a web page example.com .");
    expect(plain(html)).toContain("fetch on web");
    // No scope line for a call outside a design app.
    expect(html).not.toContain("perm-scope");
  });

  it("in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    const text = plain(renderToStaticMarkup(<PermissionCard tool={walls} onDecide={noop} />));
    expect(text).toContain("Sửa 6 Walls trong Revit 2 . Bạn có thể hoàn tác trong Revit.");
    expect(text).toContain("Cần phê duyệt");
    expect(text).toContain("set_parameter trên revit");
  });
});
