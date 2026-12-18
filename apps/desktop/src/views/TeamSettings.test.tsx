import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_TEAM_SETTINGS, type TeamState } from "@t3lab/protocol";
import { TeamSettingsView, type TeamSettingsViewProps } from "./TeamSettings";

const noop = () => {};
const lan = { user: "lan", machine: "PC-LAN" };
const state = (p: Partial<TeamState> = {}): TeamState => ({
  settings: { ...DEFAULT_TEAM_SETTINGS, enabled: true, folder: "\\\\srv\\bim\\team", role: "publish", kinds: { ...DEFAULT_TEAM_SETTINGS.kinds, extension: true } },
  role: "publish",
  folder: "\\\\srv\\bim\\team",
  me: { user: "minh", machine: "PC-MINH" },
  policy: { off: false, followOnly: false },
  running: false,
  lastSync: { at: "2026-11-30T08:00:00Z", pulled: 2, pushed: 1, conflicts: 1, problems: [{ file: "items/skill/broken.json", message: "Not used: not valid JSON." }] },
  items: [{ kind: "skill", key: "sheet-naming", label: "Sheet naming", version: 3, by: lan, at: "2026-11-30T07:00:00Z", status: "synced" }],
  conflicts: [{ id: "skill.rfi.1", kind: "skill", key: "rfi", label: "RFI", keptAt: "2026-11-30T08:00:00Z", copyOf: "mine", copyBy: { user: "minh", machine: "PC-MINH" }, winnerBy: lan, winnerAt: "2026-11-30T07:30:00Z" }],
  offered: [{ id: "revit-mcp", label: "Revit MCP", host: "revit", command: "uvx", args: ["revit-mcp==1.2.0"], envNames: ["REVIT_API_KEY"], headerNames: [], readTools: [], by: lan, at: "2026-11-30T07:00:00Z", version: 1, installed: false }],
  ...p,
});
const view = (s: TeamState, p: Partial<TeamSettingsViewProps> = {}) =>
  renderToStaticMarkup(<TeamSettingsView state={s} draft={s.settings} projects={[{ id: "p1", name: "Tower A" }]} busy={false} onDraft={noop} onSave={noop} onSync={noop} onConflict={noop} onAdd={noop} {...p} />);

describe("Settings → Team", () => {
  it("shows the folder, role, who changed each item, the last sync with its problems, conflicts and offered extensions", () => {
    const html = view(state());
    expect(html).toContain("\\\\srv\\bim\\team");
    expect(html).toContain("lan @ PC-LAN");
    expect(html).toContain("Your changes are written as minh @ PC-MINH");
    expect(html).toContain("items/skill/broken.json");
    expect(html).toContain("Not used: not valid JSON.");
    expect(html).toContain(">Use this<");
    expect(html).toContain(">Dismiss<");
    expect(html).toContain("Keys to fill in: REVIT_API_KEY");
    expect(html).toContain("uvx revit-mcp==1.2.0");
    expect(html).toContain("In sync");
  });

  it("a follower cannot use a conflict copy; the IT policy disables what it decides", () => {
    const follow = view(state({ role: "follow", settings: { ...state().settings, role: "follow" } }));
    expect(follow).not.toContain(">Use this<");
    const managed = view(state({ policy: { off: false, followOnly: true, folder: "\\\\it\\team" } }), { policy: { policy: { teamSync: "follow", teamFolder: "\\\\it\\team" }, source: "machine", managed: true } });
    expect(managed).toContain("Managed by your organization");
    expect(managed).toContain("This PC may only follow the team");
    expect(managed).toMatch(/<input type="radio" name="team-role"[^>]*disabled=""/);
    expect(managed).toMatch(/<input class="t3-input t3-data"[^>]*disabled=""[^>]*value="\\\\it\\team"/);
    const off = view(state({ policy: { off: true, followOnly: true } }), { policy: { policy: { teamSync: "off" }, source: "machine", managed: true } });
    expect(off).toContain("Team sync is turned off.");
    expect(off).toMatch(/role="switch" aria-checked="true" aria-label="Sync with the team folder" disabled=""/);
  });

  it("team learning (LM28): a member turns on offering what they accept; a lead sees how many offers wait", () => {
    const member = view(state({ role: "follow", settings: { ...state().settings, role: "follow", shareLearning: true } }));
    expect(member).toMatch(/role="switch" aria-checked="true" aria-label="Offer what I accept to the team lead"/);
    const lead = view(state({ learning: { waiting: 2, problems: [] } }));
    expect(lead).not.toContain("Offer what I accept");
    expect(lead).toContain("2 offers from the team wait in Skills and Memories.");
  });
});
