// Third-party notices and the licence check (scripts/third-party.mjs): node --test scripts/test/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { collect, fillTexts, licenseProblems, noticesJson, noticesText, parseUvLock, repoRoot, spdxAllowed, uvRuntimePackages } from "../third-party.mjs";

const lock = readFileSync(join(repoRoot, "apps/knowledge-py/uv.lock"), "utf8");
const noGpl = (id) => !/^(A?GPL|LGPL)/i.test(id);
const pkg = (license, extra = {}) => ({ name: "x", version: "1.0.0", license, parts: ["UI"], texts: [{ file: "LICENSE", text: "…" }], ...extra });

describe("licence check", () => {
  it("SPDX expressions: OR needs one allowed side, AND both, WITH keeps the id", () => {
    assert.equal(spdxAllowed("MIT", noGpl), true);
    assert.equal(spdxAllowed("GPL-3.0-only", noGpl), false);
    assert.equal(spdxAllowed("(MIT OR GPL-3.0-or-later)", noGpl), true);
    assert.equal(spdxAllowed("MIT AND GPL-2.0-only", noGpl), false);
    assert.equal(spdxAllowed("BSD-2-Clause AND Apache-2.0 WITH LLVM-exception", noGpl), true);
    assert.equal(spdxAllowed("", noGpl), false);
  });

  it("fails on no licence, GPL, AGPL, LGPL in a shipped part, a missing text, and LGPL downloaded in-process", () => {
    const problems = licenseProblems({
      shipped: [pkg("MIT"), pkg(""), pkg("GPL-3.0-only"), pkg("AGPL-3.0-or-later"), pkg("LGPL-2.1-only"), pkg("MIT", { texts: [] }), pkg("MPL-2.0")],
      downloaded: [
        { group: "g", name: "ifcopenshell", version: "1", license: "LGPL-3.0-or-later", separateProcess: true },
        { group: "g", name: "in-process", version: "1", license: "LGPL-3.0-or-later" },
        { group: "g", name: "agpl", version: "1", license: "AGPL-3.0-only", separateProcess: true },
        { group: "g", name: "nothing", version: "1", license: "" },
      ],
    });
    assert.deepEqual(problems.map((p) => p.replace(/^x 1\.0\.0 \(UI\): /, "")), [
      "no licence entry",
      "GPL-3.0-only may not ship with the app (GPL, AGPL and LGPL are not allowed in shipped parts)",
      "AGPL-3.0-or-later may not ship with the app (GPL, AGPL and LGPL are not allowed in shipped parts)",
      "LGPL-2.1-only may not ship with the app (GPL, AGPL and LGPL are not allowed in shipped parts)",
      "no licence text in the package",
      "in-process 1 (downloaded: g): LGPL-3.0-or-later is not allowed (LGPL only for a part that runs as a separate process)",
      "agpl 1 (downloaded: g): AGPL-3.0-only is not allowed",
      "nothing 1 (downloaded: g): no licence entry in scripts/third-party/downloaded.json",
    ]);
  });

  it("per-platform binaries take the main package's licence text", () => {
    const [main, bin] = fillTexts([pkg("MIT", { name: "@napi-rs/canvas" }), pkg("MIT", { name: "@napi-rs/canvas-win32-x64-msvc", texts: [] })]);
    assert.equal(bin.texts[0].text, main.texts[0].text);
    assert.match(bin.texts[0].file, /of @napi-rs\/canvas/);
  });
});

describe("uv.lock", () => {
  it("lists the worker's packages and all extras, not the dev group", () => {
    const pkgs = parseUvLock(lock);
    const root = pkgs.find((p) => p.name === "t3lab-knowledge");
    assert.deepEqual(Object.keys(root.optional).sort(), ["formats", "llm", "umap"]);
    assert.deepEqual(root.dev.dev.map((d) => d.name).sort(), ["pytest", "reportlab"]);
    const names = new Set(uvRuntimePackages(lock, "t3lab-knowledge").map((p) => p.name));
    for (const n of ["rapidocr", "onnxruntime", "onnxruntime-genai", "ifcopenshell", "umap-learn", "numba", "llvmlite", "scipy", "ezdxf"]) assert.ok(names.has(n), n);
    for (const n of ["pytest", "reportlab", "pluggy", "iniconfig", "t3lab-knowledge"]) assert.ok(!names.has(n), n);
  });
});

describe("this repo", () => {
  const c = collect();
  it("has no licence problem (the CI check)", () => {
    assert.deepEqual(licenseProblems(c), []);
  });

  it("lists the UI bundle, the downloaded parts and the fonts, with texts", () => {
    const by = (n) => c.shipped.find((p) => p.name === n);
    assert.equal(by("web-ifc")?.license, "MPL-2.0");
    assert.equal(by("three")?.license, "MIT");
    assert.equal(by("pdfjs-dist")?.license, "Apache-2.0");
    assert.equal(by("qrcode-generator")?.license, "MIT");
    assert.ok(by("web-ifc").parts.includes("UI"));
    assert.ok(by("ws").parts.includes("Core"));
    assert.equal(by("mermaid")?.license, "MIT"); // served to the artifact frame (A11)
    assert.ok(by("mermaid").parts.includes("Core"));
    assert.equal(by("khroma")?.license, "MIT"); // from npmLicenses: its package.json has no licence field
    assert.ok(by("khroma").texts.length > 0);
    assert.match(by("Noto Sans (Latin + Vietnamese subset, PDF reports)").texts[0].text, /SIL OPEN FONT LICENSE Version 1\.1/);
    const d = (n) => c.downloaded.find((x) => x.name === n);
    assert.equal(d("ifcopenshell").license, "LGPL-3.0-or-later");
    assert.match(d("ifcopenshell").note, /separate Python process/);
    assert.equal(d("intfloat/multilingual-e5-small").license, "MIT");
    assert.match(d("Autodesk Platform Services Viewer").note, /not redistributed/);
    assert.ok(c.downloaded.some((x) => x.group.startsWith("MCP catalogue")));
    const json = noticesJson(c);
    assert.equal(json.format, "t3lab-third-party");
    assert.ok(json.shipped.every((p) => p.texts.every((t) => typeof json.texts[t.text] === "string")));
    assert.doesNotMatch(JSON.stringify(json), new RegExp(repoRoot.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))); // no local paths
    const txt = noticesText(c);
    assert.match(txt, /PART 2\. DOWNLOADED ON YOUR CLICK/);
  });
});
