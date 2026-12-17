import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PacksState } from "@t3lab/protocol";
import { KnowledgePacksView, type KnowledgePacksViewProps } from "./KnowledgePacksSettings";

const noop = () => {};
const pack = (over: object = {}) => ({ id: "vn-core", version: "1.2.0", title: "Vietnam core", licence: "CC-BY-4.0", layer: "builtin" as const, dir: "x", rulePacks: [], glossary: [], skills: [], overrides: [], problems: [], ...over });
const state = (p: Partial<PacksState> = {}): PacksState => ({
  packs: [pack(), pack({ id: "acme", title: "Acme rules", version: "2.0.0", licence: "Company internal", layer: "team", publishedBy: { user: "minh", machine: "PC-MINH" }, publishedAt: "2026-12-10T08:00:00Z", overrides: [{ layer: "builtin", version: "1.0.0" }] }), pack({ id: "upd", title: "Updated", layer: "builtin", updated: true, disabled: true })],
  drafts: [{ id: "acme", version: "2.1.0", title: "Acme rules", licence: "Company internal", dir: "d", published: "2.0.0" }],
  canPublish: true,
  teamFolder: "\\\\srv\\team",
  updates: { feed: "https://packs.example.com/feed.json", pinned: false, policy: "on", autoApply: false, checkedAt: "2026-12-14T08:00:00Z", signed: false, offers: [{ id: "vn-core", title: "Vietnam core", current: "1.2.0", available: "1.3.0", licence: "CC-BY-4.0", files: 2 }], rollback: [{ id: "upd", version: "1.0.0" }] },
  ...p,
});
const view = (s: PacksState, p: Partial<KnowledgePacksViewProps> = {}) =>
  renderToStaticMarkup(<KnowledgePacksView state={s} projects={[{ id: "p1", name: "Tower A" }]} projectId="p1" busy={false} feedDraft={s.updates.feed} autoDraft={false} onProject={noop} onToggle={noop} onCreate={noop} onPublish={noop} onFeed={noop} onSaveFeed={noop} onCheck={noop} onApply={noop} onRollback={noop} {...p} />);

describe("Settings → Knowledge packs", () => {
  it("lists each pack with version, licence and source, who published it, and that a team pack is read-only", () => {
    const html = view(state());
    expect(html).toContain("Vietnam core");
    expect(html).toContain("CC-BY-4.0");
    expect(html).toContain(">Built in<");
    expect(html).toContain(">Team folder<");
    expect(html).toContain(">Update<");
    expect(html).toContain("minh @ PC-MINH");
    expect(html).toContain("Read-only here");
    expect(html).toContain("Replaces Built in 1.0.0");
  });

  it("shows the review state and stale or unconfirmed sources (BK19)", () => {
    const html = view(state({ packs: [
      pack({ id: "a", title: "Draft pack" }),
      pack({ id: "b", title: "Reviewed pack", review: { state: "reviewed", by: "Lan", on: "2026-12-01" }, freshness: { checkedOn: "2026-01-01", dueOn: "2026-07-01", stale: true, staleSources: [], unconfirmed: [{ id: "x", title: "Decree X" }] } }),
    ] }));
    expect(html).toContain("Draft: not reviewed by a named person yet.");
    expect(html).toContain("Reviewed by Lan on 2026-12-01.");
    expect(html).toContain("Sources are due a new check (since 2026-07-01).");
    expect(html).toContain("Not confirmed in the original yet: Decree X.");
  });

  it("per-project switches: on unless disabled; no project means they cannot be changed", () => {
    const html = view(state());
    expect(html).toMatch(/aria-checked="true" aria-label="Use Vietnam core in this project"/);
    expect(html).toMatch(/aria-checked="false" aria-label="Use Updated in this project"/);
    const none = view(state(), { projectId: "" });
    expect(none).toMatch(/aria-label="Use Vietnam core in this project" disabled=""/);
    expect(none).toContain("Pick a project");
  });

  it("company packs: publish is offered with the team version, and blocked with the reason", () => {
    const html = view(state());
    expect(html).toContain(">Publish<");
    expect(html).toContain("2.0.0");
    const blocked = view(state({ canPublish: false, publishBlocked: "This PC only follows the team." }));
    expect(blocked).toContain("This PC only follows the team.");
    expect(blocked).toMatch(/<button class="t3-btn t3-btn--sm"[^>]*disabled=""[^>]*>Publish</);
  });

  it("updates: shows what is offered, hash-only note, rollback; a click applies, so the button is there", () => {
    const html = view(state());
    expect(html).toContain("1.3.0");
    expect(html).toContain("files are checked by hash only");
    expect(html).toContain("Go back to 1.0.0");
    expect(html).toContain(">Update<");
    expect(html).toContain(">Check for updates<");
  });

  it("the IT policy: off disables checks; a pin fixes the feed; auto-apply needs the policy", () => {
    const off = view(state({ updates: { ...state().updates, policy: "off" } }), { policy: { policy: { packUpdates: "off" }, source: "machine", managed: true } });
    expect(off).toContain("Managed by your organization");
    expect(off).toContain("Pack updates are turned off.");
    expect(off).toMatch(/<button class="t3-btn t3-btn--sm"[^>]*disabled=""[^>]*>Check for updates</);
    const pinned = view(state({ updates: { ...state().updates, pinned: true } }), { policy: { policy: { packFeed: "https://packs.example.com/feed.json" }, source: "machine", managed: true } });
    expect(pinned).toContain("The update feed is set to https://packs.example.com/feed.json.");
    expect(pinned).toMatch(/<input class="t3-input t3-data"[^>]*disabled=""/);
    expect(view(state())).toMatch(/aria-label="Apply new versions by themselves" disabled=""/);
    expect(view(state({ updates: { ...state().updates, policy: "auto" } }))).not.toMatch(/aria-label="Apply new versions by themselves" disabled=""/);
  });

  it("a feed error is shown as an alert", () => {
    expect(view(state({ updates: { ...state().updates, error: "The feed is not valid JSON.", offers: [] } }))).toContain('role="alert">The feed is not valid JSON.');
  });
});
