import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListDetail, StatusLine, moveFocus, type ListDetailGroup, type ListDetailProps } from "./ListDetail";

const groups: ListDetailGroup[] = [
  {
    id: "ready",
    label: "Ready",
    items: [
      { id: "a", title: "Alpha", icon: "terminal", status: <StatusLine status={{ cls: "t3-status--ok", key: "conn.ready" }} />, end: <button type="button" role="switch" aria-checked="true" aria-label="Switch for Alpha" /> },
      { id: "b", title: "Beta", icon: "globe", status: <StatusLine status={{ cls: "t3-status--err", key: "common.failed", detail: "401" }} /> },
    ],
  },
  { id: "off", label: "Off", items: [{ id: "c", title: "Gamma", icon: "key", status: <StatusLine status={{ cls: "t3-status--ok", key: "conn.connected", count: 12 }} /> }] },
];
const render = (p: Partial<ListDetailProps> = {}) =>
  renderToStaticMarkup(<ListDetail label="Agents" groups={groups} selected="b" onSelect={() => {}} detail={<p>settings of it</p>} footer={<button>Add</button>} {...p} />);

describe("ListDetail markup", () => {
  it("is a list of rows with one button each; the selected row has aria-current", () => {
    const html = render();
    expect(html.match(/<li class="ld-row"/g)).toHaveLength(3);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="true"[^>]*>(?:(?!<\/button>).)*Beta/);
    expect(html).not.toContain('role="listbox"');
  });

  it("shows the first item when nothing (or an unknown id) is selected", () => {
    expect(render({ selected: undefined })).toMatch(/aria-current="true"[^>]*>(?:(?!<\/button>).)*Alpha/);
    expect(render({ selected: "zzz" })).toMatch(/<h2[^>]*>Alpha<\/h2>/);
  });

  it("keeps the switch beside the row button, never inside it", () => {
    const html = render();
    const row = /<li class="ld-row"[^>]*data-ld-id="a">(.*?)<\/li>/.exec(html)![1]!;
    const button = /<button[^>]*data-ld-row[^>]*>.*?<\/button>/.exec(row)![0];
    expect(button).not.toContain("switch");
    expect(row).toContain('role="switch"');
    expect(row.indexOf('role="switch"')).toBeGreaterThan(row.indexOf(button) + button.length);
  });

  it("groups under their labels, with the footer under the list", () => {
    const html = render();
    expect(html).toContain("Ready");
    expect(html.match(/<ul /g)).toHaveLength(2);
    expect(html.indexOf("Add")).toBeGreaterThan(html.indexOf("Gamma"));
  });

  it("names the detail region after the item, with an h2, and shows the detail", () => {
    const html = render();
    expect(html).toMatch(/<section class="ld-detail" aria-labelledby="([^"]+)-title"/);
    expect(html).toMatch(/<h2 class="ld-detail-title" id="[^"]+-title"[^>]*>Beta<\/h2>/);
    expect(html).toContain("settings of it");
  });

  it("two panes: no Back button, both panes visible", () => {
    const html = render({ narrow: false });
    expect(html).not.toContain("ld--narrow");
    expect(html).not.toContain("ld-back");
    expect(html).not.toMatch(/\shidden[\s=>]/);
  });

  it("one pane: the list first, the detail hidden, and a Back button above the heading", () => {
    const html = render({ narrow: true });
    expect(html).toContain("ld--narrow");
    expect(html).toMatch(/<section class="ld-detail"[^>]*hidden/);
    expect(html).not.toMatch(/<div class="ld-list"[^>]*hidden/);
    expect(html.indexOf("ld-back")).toBeLessThan(html.indexOf("<h2"));
    expect(html).toContain("Back");
  });
});

describe("StatusLine", () => {
  it("writes the dot class, the state, then ' · ' and the detail or the model count", () => {
    const ok = renderToStaticMarkup(<StatusLine status={{ cls: "t3-status--ok", key: "conn.connected", count: 12 }} />);
    expect(ok).toContain("t3-status t3-status--ok");
    expect(ok).toContain("Connected · 12 models");
    expect(renderToStaticMarkup(<StatusLine status={{ cls: "t3-status--err", key: "common.failed", detail: "401 bad key" }} />)).toContain("Failed · 401 bad key");
    expect(renderToStaticMarkup(<StatusLine status={{ cls: "t3-status--ring", key: "mcp.off" }} />)).toContain(">Off<");
  });
});

describe("moveFocus: Up and Down between row buttons", () => {
  it("steps by one and stops at the ends; Home and End jump", () => {
    expect(moveFocus(0, 3, "ArrowDown")).toBe(1);
    expect(moveFocus(2, 3, "ArrowDown")).toBe(2);
    expect(moveFocus(1, 3, "ArrowUp")).toBe(0);
    expect(moveFocus(0, 3, "ArrowUp")).toBe(0);
    expect(moveFocus(1, 3, "Home")).toBe(0);
    expect(moveFocus(1, 3, "End")).toBe(2);
    expect(moveFocus(1, 3, "Enter")).toBeUndefined();
    expect(moveFocus(0, 0, "ArrowDown")).toBeUndefined();
  });
});
