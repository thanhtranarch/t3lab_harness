import { describe, expect, it } from "vitest";
import {
  ARTIFACT_FRAME_CANARY_ROUTE,
  ARTIFACT_FRAME_ROUTE,
  ARTIFACT_MAX_BYTES,
  ARTIFACT_MAX_BYTES_MERMAID,
  ARTIFACT_TYPES,
  ArtifactCreateArgsSchema,
  ArtifactEventPayloadSchema,
  ArtifactExportArgsSchema,
  ArtifactRequestSchemas,
  ArtifactShellMessageSchema,
  ArtifactUpdateArgsSchema,
  applyReplace,
  fenceArtifactTitle,
  fenceArtifactType,
  artifactFileName,
  checkArtifactText,
  htmlWithMetaCsp,
} from "./artifacts.js";
import { EVENT_TYPES } from "./events.js";

const ID = "art_01JF0000000000000000000000";

describe("applyReplace", () => {
  it("applies a patch with one match", () => {
    expect(applyReplace("a b c", [{ old: "b", new: "B" }])).toEqual({ ok: true, text: "a B c" });
  });

  it("fails on 0 matches and names the entry", () => {
    const r = applyReplace("a b c", [{ old: "b", new: "B" }, { old: "x", new: "y" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.index).toBe(1);
      expect(r.matches).toBe(0);
      expect(r.error).toContain("replace[1]");
    }
  });

  it("fails on 2 matches and changes nothing", () => {
    const text = "x y x";
    const r = applyReplace(text, [{ old: "x", new: "z" }]);
    expect(r).toMatchObject({ ok: false, index: 0, matches: 2 });
    expect(text).toBe("x y x");
  });

  it("counts overlapping matches as more than one", () => {
    expect(applyReplace("aaa", [{ old: "aa", new: "b" }])).toMatchObject({ ok: false, matches: 2 });
  });

  it("applies edits in order", () => {
    // The second edit only matches the text the first one wrote.
    expect(applyReplace("one", [{ old: "one", new: "two" }, { old: "two", new: "three" }])).toEqual({ ok: true, text: "three" });
  });

  it("treats $ in the new text literally", () => {
    expect(applyReplace("price", [{ old: "price", new: "$& $1" }])).toEqual({ ok: true, text: "$& $1" });
  });
});

describe("limits", () => {
  it("allows 256 KB and refuses 256 KB + 1 byte", () => {
    const ok = "a".repeat(ARTIFACT_MAX_BYTES);
    expect(checkArtifactText("html", ok)).toBeNull();
    expect(ArtifactCreateArgsSchema.safeParse({ title: "T", type: "html", text: ok }).success).toBe(true);
    const big = ok + "a";
    expect(checkArtifactText("html", big)).not.toBeNull();
    expect(ArtifactCreateArgsSchema.safeParse({ title: "T", type: "html", text: big }).success).toBe(false);
    expect(ArtifactUpdateArgsSchema.safeParse({ id: ID, text: big }).success).toBe(false);
  });

  it("counts UTF-8 bytes, not characters", () => {
    const vi = "ệ".repeat(Math.floor(ARTIFACT_MAX_BYTES / 3) + 1); // 3 bytes each
    expect(checkArtifactText("markdown", vi)).not.toBeNull();
  });

  it("uses 32 KB for mermaid", () => {
    expect(checkArtifactText("mermaid", "a".repeat(ARTIFACT_MAX_BYTES_MERMAID))).toBeNull();
    expect(ArtifactCreateArgsSchema.safeParse({ title: "T", type: "mermaid", text: "a".repeat(ARTIFACT_MAX_BYTES_MERMAID + 1) }).success).toBe(false);
  });

  it("refuses a title over 120 characters or on two lines", () => {
    expect(ArtifactCreateArgsSchema.safeParse({ title: "x".repeat(121), type: "csv", text: "a" }).success).toBe(false);
    expect(ArtifactCreateArgsSchema.safeParse({ title: "a\nb", type: "csv", text: "a" }).success).toBe(false);
  });
});

describe("schemas", () => {
  it("update takes either text or replace", () => {
    expect(ArtifactUpdateArgsSchema.safeParse({ id: ID, text: "x" }).success).toBe(true);
    expect(ArtifactUpdateArgsSchema.safeParse({ id: ID, replace: [{ old: "a", new: "b" }] }).success).toBe(true);
    expect(ArtifactUpdateArgsSchema.safeParse({ id: ID }).success).toBe(false);
    expect(ArtifactUpdateArgsSchema.safeParse({ id: ID, text: "x", replace: [{ old: "a", new: "b" }] }).success).toBe(false);
  });

  it("event payload has no text", () => {
    const p = { artifactId: ID, title: "T", type: "svg", version: 2, bytes: 10, sha256: "0".repeat(64) };
    const parsed = ArtifactEventPayloadSchema.parse({ ...p, text: "secret" });
    expect(parsed).toEqual(p);
  });

  it("shell messages are checked", () => {
    expect(ArtifactShellMessageSchema.safeParse({ t3art: 1, kind: "size", height: 300 }).success).toBe(true);
    expect(ArtifactShellMessageSchema.safeParse({ t3art: 1, kind: "navigate" }).success).toBe(false);
    expect(ArtifactShellMessageSchema.safeParse({ kind: "ready" }).success).toBe(false);
  });

  it("has the seven types, the route, the three events and the RPCs (restore: A10)", () => {
    expect(ARTIFACT_TYPES).toEqual(["markdown", "code", "csv", "svg", "mermaid", "html", "family"]);
    expect(ARTIFACT_FRAME_ROUTE).toBe("/artifact-frame");
    expect(EVENT_TYPES).toEqual(expect.arrayContaining(["artifact.created", "artifact.updated", "artifact.deleted"]));
    expect(Object.keys(ArtifactRequestSchemas).sort()).toEqual(["artifact.create", "artifact.delete", "artifact.edit", "artifact.exportPdf", "artifact.get", "artifact.list", "artifact.probeCanary", "artifact.restore"]);
    expect(ARTIFACT_FRAME_CANARY_ROUTE).toBe("/artifact-frame/canary");
  });
});

describe("artifactFileName", () => {
  it("gives a safe file name for a Vietnamese title", () => {
    const name = artifactFileName("Bảng thống kê cửa tầng 2: Đợt 1/2026?", "csv");
    expect(name).toBe("Bang-thong-ke-cua-tang-2-Dot-1-2026.csv");
    expect(name).toMatch(/^[A-Za-z0-9_-]+\.[a-z0-9]+$/);
  });

  it("uses the type's extension or the language's", () => {
    expect(artifactFileName("R", "markdown")).toBe("R.md");
    expect(artifactFileName("R", "mermaid")).toBe("R.mmd");
    expect(artifactFileName("R", "html")).toBe("R.html");
    expect(artifactFileName("R", "svg")).toBe("R.svg");
    expect(artifactFileName("Rename sheets", "code", "Python")).toBe("Rename-sheets.py");
    expect(artifactFileName("R", "code", "unknown-lang")).toBe("R.txt");
    expect(artifactFileName("R", "code")).toBe("R.txt");
  });

  it("handles empty, path-like and reserved titles", () => {
    expect(artifactFileName("???", "html")).toBe("artifact.html");
    expect(artifactFileName("../../etc/passwd", "html")).toBe("etc-passwd.html");
    expect(artifactFileName("CON", "csv")).toBe("CON_.csv");
    expect(artifactFileName("x".repeat(300), "csv").length).toBeLessThanOrEqual(84);
  });
});

describe("Open as artifact on a fenced block (A16)", () => {
  it("maps only the five languages, any case", () => {
    expect(["html", "HTML", "htm", "svg", "mermaid", "mmd", "markdown", "md", "csv", " Csv "].map(fenceArtifactType)).toEqual(
      ["html", "html", "html", "svg", "mermaid", "mermaid", "markdown", "markdown", "csv", "csv"],
    );
    for (const l of ["", "ts", "python", "json", "xml", "code", "toString", "__proto__", "constructor"]) expect(fenceArtifactType(l), l).toBeUndefined();
  });

  it("takes a title the block names itself", () => {
    expect(fenceArtifactTitle("markdown", "intro\n\n## Door schedule ##\n# Later")).toBe("Door schedule");
    expect(fenceArtifactTitle("html", "<html><head><title>Fire &amp; doors</title></head></html>")).toBe("Fire & doors");
    expect(fenceArtifactTitle("svg", "<svg><title>\n  Plan\n  L2 </title></svg>")).toBe("Plan L2");
    expect(fenceArtifactTitle("mermaid", "---\ntitle: Flow of sheets\n---\ngraph TD")).toBe("Flow of sheets");
    expect(fenceArtifactTitle("markdown", "no heading here")).toBeUndefined();
    expect(fenceArtifactTitle("html", "<title>  </title>")).toBeUndefined();
    expect(fenceArtifactTitle("csv", "# a,b")).toBeUndefined();
    expect(fenceArtifactTitle("markdown", `# ${"x".repeat(300)}`)!.length).toBe(120);
  });
});

describe("export (A17)", () => {
  it("checks the export arguments", () => {
    const id = "art_00000000000000000000000001";
    expect(ArtifactExportArgsSchema.parse({ id, path: " out/report.md " })).toEqual({ id, path: "out/report.md" });
    expect(ArtifactExportArgsSchema.safeParse({ id, path: "" }).success).toBe(false);
    expect(ArtifactExportArgsSchema.safeParse({ id, path: "a.md", version: 0 }).success).toBe(false);
    expect(ArtifactExportArgsSchema.safeParse({ id, path: "a.md", extra: 1 }).success).toBe(true);
  });

  it("puts the meta CSP first in the head, or adds a head", () => {
    const csp = "default-src 'none'";
    const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
    expect(htmlWithMetaCsp('<html lang="vi"><head><title>T</title></head><body>x</body></html>', csp)).toBe(`<html lang="vi"><head>${meta}<title>T</title></head><body>x</body></html>`);
    expect(htmlWithMetaCsp("<html><body>x</body></html>", csp)).toBe(`<html><head>${meta}</head><body>x</body></html>`);
    expect(htmlWithMetaCsp("<p>x</p>", csp)).toBe(`<!doctype html><html><head>${meta}</head><body><p>x</p></body></html>`);
    expect(htmlWithMetaCsp("<p>x</p>", 'a"b')).toContain('content="a&quot;b"');
  });
});
