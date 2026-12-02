// The local release gate (scripts/preflight.mjs): node --test scripts/test/
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSteps, crlfFiles, dirtyProblems, gitCheck, runSteps, summary } from "../preflight.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("preflight steps", () => {
  it("run in the order of the pre-build checklist, release-check last", () => {
    const steps = buildSteps({ version: "1.2.3" });
    assert.deepEqual(steps.map((s) => s.name), ["git is clean", "pnpm install --frozen-lockfile", "protocol build", "typecheck", "test protocol", "test core", "test cli", "test desktop", "test scripts", "cargo test", "release-check"]);
    assert.deepEqual(steps.at(-1).args.slice(-2), ["--version", "1.2.3"]);
  });

  it("--skip-rust leaves out cargo test only", () => {
    const names = buildSteps({ skipRust: true }).map((s) => s.name);
    assert.ok(!names.includes("cargo test"));
    assert.equal(names.length, 10);
  });

  it("stops at the first failing step and runs nothing after it", () => {
    const steps = buildSteps({});
    const ran = [];
    const results = runSteps(
      steps,
      (s) => {
        ran.push(s.name);
        return s.name === "typecheck" ? { ok: false, detail: "exit code 2" } : { ok: true };
      },
      () => {},
    );
    assert.deepEqual(ran, ["git is clean", "pnpm install --frozen-lockfile", "protocol build", "typecheck"]);
    assert.equal(results.at(-1).ok, false);
    const text = summary(steps, results);
    assert.match(text, /FAILED\s+typecheck/);
    assert.match(text, /not run\s+test core/);
  });

  it("a step that throws is a failure, not a crash", () => {
    const results = runSteps(
      buildSteps({}),
      () => {
        throw new Error("spawn pnpm ENOENT");
      },
      () => {},
    );
    assert.equal(results.length, 1);
    assert.match(results[0].detail, /ENOENT/);
  });
});

describe("work tree check", () => {
  it("refuses untracked source under apps, packages and scripts, and changed tracked files", () => {
    const porcelain = [" M apps/core/src/a.ts", "?? scripts/new.mjs", "?? release-out/x.txt", "?? notes.txt", "A  packages/protocol/src/b.ts"].join("\n");
    assert.deepEqual(dirtyProblems(porcelain), ["changed: apps/core/src/a.ts", "untracked: scripts/new.mjs", "changed: packages/protocol/src/b.ts"]);
    assert.deepEqual(dirtyProblems(porcelain, { allowDirty: true }), ["untracked: scripts/new.mjs"]);
    assert.deepEqual(dirtyProblems(""), []);
  });

  it("finds CRLF fixtures in the eol listing", () => {
    const out = ["i/lf    w/lf    attr/-text     \tapps/desktop/src-tauri/testdata/a.txt", "i/lf    w/crlf  attr/text eol=crlf\tapps/desktop/src-tauri/testdata/b.txt"].join("\n");
    assert.deepEqual(crlfFiles(out), ["apps/desktop/src-tauri/testdata/b.txt"]);
  });

  it("combines status, line endings and the branch", () => {
    const exec = (args) => ({ status: "", "ls-files": "i/lf w/lf attr/-text \tf", "rev-parse": "feature\n" })[args[0]];
    assert.deepEqual(gitCheck({ allowDirty: false, branch: "" }, exec), []);
    assert.deepEqual(gitCheck({ allowDirty: false, branch: "claude/build-all" }, exec), ["on branch feature, expected claude/build-all"]);
  });

  it("reads the status of a real repository in a folder with spaces", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3 pre flight-"));
    try {
      const run = (args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
      run(["init", "-q"]);
      mkdirSync(join(dir, "scripts"));
      writeFileSync(join(dir, "scripts", "x.mjs"), "1");
      assert.deepEqual(dirtyProblems(run(["status", "--porcelain", "--untracked-files=all"])), ["untracked: scripts/x.mjs"]);
      run(["add", "."]);
      assert.deepEqual(dirtyProblems(run(["status", "--porcelain", "--untracked-files=all"]), { allowDirty: true }), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("preflight --dry-run", () => {
  it("lists the steps and runs nothing", () => {
    const r = spawnSync(process.execPath, [join(root, "scripts", "preflight.mjs"), "--dry-run", "--skip-rust"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /pnpm install --frozen-lockfile/);
    assert.match(r.stdout, /test core: pnpm --filter @t3lab\/core test/);
    assert.match(r.stdout, /release-check: node .*release-check.mjs"? --version \d+\.\d+\.\d+/);
    assert.doesNotMatch(r.stdout, /cargo/);
  });
});

describe("release-local.ps1 gate", () => {
  const ps = readFileSync(join(root, "scripts", "release-local.ps1"), "utf8");
  it("runs preflight before the build and stops when it fails", () => {
    assert.ok(ps.indexOf("preflight.mjs") > 0 && ps.indexOf("preflight.mjs") < ps.indexOf("build-windows.ps1 "), "preflight comes before the build");
    assert.match(ps, /Preflight failed/);
  });
  it("records -SkipChecks in BUILD-INFO.txt and keeps the file ASCII (Windows PowerShell 5.1)", () => {
    assert.match(ps, /\$SkipChecks/);
    assert.match(ps, /BUILD-INFO\.txt/);
    assert.ok(!/[^\x00-\x7f]/.test(ps));
  });
});
