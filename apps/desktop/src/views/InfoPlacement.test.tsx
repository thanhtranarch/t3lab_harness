import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makeT } from "../i18n";
import { DeviceRules } from "./DevicesSettings";

const dir = new URL(".", import.meta.url);

describe("UI10: an ⓘ sits in a heading, label or row", () => {
  it("no view puts a plain <Info> on a line of its own (with `short`, its sentence is the row)", () => {
    const lone = /^\s*(\{[^<]*&& )?<Info (?!short )[^\n]*\/>\}?\s*$/;
    // These sit on their own source line, but inside a row element that opens above.
    const inRow = ["ocr.lead", "hx.measureHow", "dev.tsAccount", "keys.lead", "imp.winHint", "kb.pickerHint", "auto.localFirstHint", "asst.enabledHint", "asst.retentionHint", "welcome.showAgainHint", "srcs.registerHint", "nav.cliLead", "connector.savedAs", "diagnostics.probeHint", "prov.dispHint", "ext.pasteHint", "find.lead", "price.note"];
    const found = readdirSync(dir)
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
      .flatMap((f) => readFileSync(new URL(f, dir), "utf8").split("\n").filter((l) => lone.test(l) && !inRow.some((k) => l.includes(`"${k}"`))).map((l) => `${f}: ${l.trim()}`));
    expect(found).toEqual([]);
  });
});

describe("UI12: the device rules are a short list", () => {
  it("shows Send, Approve and Never, one short line each", () => {
    const html = renderToStaticMarkup(<DeviceRules />);
    expect(html.match(/<dt /g)).toHaveLength(3);
    expect(html).toContain(">Never</dt>");
    const t = makeT("en");
    for (const key of ["dev.ruleSend", "dev.ruleApprove", "dev.ruleNever"] as const) expect(t(key).length).toBeLessThanOrEqual(50);
  });
});
