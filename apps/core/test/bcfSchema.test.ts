// The BCF 2.1 export (src/reports/bcf.ts) against buildingSMART's own XSDs, with xmllint.
// The XSDs are not in this repo: the release_2_1 branch of github.com/buildingSMART/BCF-XML has no
// licence file, and the repository's LICENSE (on main, for BCF 3.0) is CC BY-ND 4.0, so their
// licence for redistribution here is unclear (docs/architecture.md 5.8). CI fetches them at a
// pinned commit and sets T3_BCF_XSD_DIR; without it, or without xmllint, this file is skipped and
// the structural tests in checksReports.test.ts still run.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { IssueReport } from "@t3lab/protocol";
import { issuesBcf } from "../src/reports/bcf.js";
import { readZip } from "../src/reports/zip.js";

const dir = process.env.T3_BCF_XSD_DIR;
const xmllint = spawnSync("xmllint", ["--version"], { encoding: "utf8" });
const ready = !!dir && existsSync(join(dir, "markup.xsd")) && xmllint.status === 0;

const REPORT: IssueReport = {
  id: "r1",
  title: "Kiểm tra bản vẽ — Điều 5 & <PCCC>",
  source: { kind: "issues", id: "p" },
  createdAt: "2026-11-27T10:00:00Z",
  author: "Người kiểm tra",
  issues: [
    { key: "a", title: "Duct vs beam", status: "Open", type: "Issue", category: "Clash", description: "Hard clash 120 mm", where: "MEP.rvt", elementId: 5, ifcGuid: "2GQr2XAwz2MuCrN8ARBKq7", more: [{ ifcGuid: "1kTvXnbbzCWw8lcMd1dR4o" }], assignee: "Lê Văn A <a@x.vn>", discipline: "mep", dueDate: "2026-12-31" },
    { key: "b", title: "Phòng cháy chữa cháy", status: "Closed", type: "Check", description: "", path: "a.json", line: 3 },
    { key: "c", title: "No element", status: "Info", type: "Change", description: "x" },
  ],
};

describe.skipIf(!ready)("BCF 2.1 against the buildingSMART XSDs (xmllint)", () => {
  it("bcf.version, project.bcfp, markup.bcf and viewpoint.bcfv are valid", () => {
    const out = mkdtempSync(join(tmpdir(), "t3-bcfxsd-"));
    const zip = readZip(issuesBcf(REPORT));
    const schema: Record<string, string> = { "bcf.version": "version.xsd", "project.bcfp": "project.xsd", "markup.bcf": "markup.xsd", "viewpoint.bcfv": "visinfo.xsd" };
    let n = 0;
    for (const [name, data] of zip) {
      const xsd = schema[name.split("/").pop()!];
      expect(xsd, name).toBeDefined();
      const file = join(out, name.replace(/\//g, "_"));
      writeFileSync(file, data);
      const r = spawnSync("xmllint", ["--noout", "--nonet", "--schema", join(dir!, xsd!), file], { encoding: "utf8" });
      expect(r.status, `${name}: ${r.stderr}`).toBe(0);
      n++;
    }
    expect(n).toBe(2 + 2 * REPORT.issues.length);
  });
});
