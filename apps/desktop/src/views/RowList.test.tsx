import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RowList } from "./RowList";

const groups = [
  { id: "claude", label: "Claude", items: [{ id: "anthropic", title: "Claude API", icon: "key", kind: "API key", status: <span className="t3-status ok">Connected</span> }] },
  { id: "local", label: "Local", items: [{ id: "ollama", title: "Ollama", icon: "server", status: <span className="t3-status">Not checked</span> }] },
];

describe("RowList", () => {
  it("shows one line per entry with its status on the right, settings closed", () => {
    const html = renderToStaticMarkup(<RowList label="Providers" groups={groups} onToggle={() => {}} detail={<p>KEY FIELD</p>} />);
    expect(html).toMatch(/Claude API<span class="rl-kind t3-faint">API key<\/span><\/span><span class="rl-status"><span class="t3-status ok">Connected</);
    expect(html).not.toContain("KEY FIELD");
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(4);
  });

  it("shows the open row's settings under that row only", () => {
    const html = renderToStaticMarkup(<RowList label="Providers" groups={groups} open="anthropic" onToggle={() => {}} detail={<p>KEY FIELD</p>} />);
    expect(html.match(/KEY FIELD/g)).toHaveLength(1);
    expect(html.indexOf("KEY FIELD")).toBeLessThan(html.indexOf("Ollama"));
    expect(html).toContain('class="rl-item rl-item--open"');
    expect(html).toContain("Close the settings of Claude API");
  });
});
