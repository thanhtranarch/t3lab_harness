import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { classifyPaste, htmlTableToRows, planFiles, rowsToMarkdown, rowsToTsv, splitBlocks, tsvToRows } from "./clipboard";
import { uploadKind, uploadRefusal } from "./composer";
import { AnswerTable, CodeBlock } from "../views/AnswerBlocks";
import { CopyButton } from "../views/CopyButton";

describe("Paste into the composer", () => {
  it("an image or a file on the clipboard becomes an attachment", () => {
    expect(classifyPaste({ files: 1, text: "", html: "" })).toEqual({ kind: "files" });
  });

  it("long text becomes a text chip, short text pastes as it is", () => {
    const long = Array.from({ length: 312 }, (_, i) => `line ${i}`).join("\n");
    expect(classifyPaste({ files: 0, text: long, html: "" })).toEqual({ kind: "long", text: long, lines: 312 });
    expect(classifyPaste({ files: 0, text: "x".repeat(4001), html: "" }).kind).toBe("long");
    expect(classifyPaste({ files: 0, text: "Check sheet A-101", html: "" })).toEqual({ kind: "plain" });
  });

  it("an Excel or web table pastes as a Markdown table", () => {
    const html = '<html><body><table style="x"><tr><td class=xl65>Sheet</td><td>Title</td></tr><tr><td>A-101</td><td>Ground&nbsp;floor &amp; site</td></tr></table></body></html>';
    expect(htmlTableToRows(html)).toEqual([["Sheet", "Title"], ["A-101", "Ground floor & site"]]);
    expect(classifyPaste({ files: 0, text: "Sheet\tTitle\nA-101\tGround floor & site", html })).toEqual({
      kind: "table",
      markdown: "| Sheet | Title |\n| --- | --- |\n| A-101 | Ground floor & site |",
    });
    // Tab-separated text alone (no HTML) is a table too.
    expect(tsvToRows("a\tb\r\n1\t2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(classifyPaste({ files: 0, text: "a\tb\n1\t2", html: "" }).kind).toBe("table");
  });
});

describe("Drop and paste files: limits", () => {
  const rules = { refusal: uploadRefusal, isImage: (n: string, t: string) => uploadKind(n, t) === "image", tooMany: (n: string) => `${n}: too many images` };
  it("attaches what fits and says why the rest is refused", () => {
    const plan = planFiles([
      { name: "a.png", type: "image/png", size: 1000 },
      { name: "setup.exe", type: "application/x-msdownload", size: 1000 },
      { name: "b.png", type: "image/png", size: 1000 },
      { name: "spec.pdf", type: "application/pdf", size: 1000 },
    ], 3, 4, rules);
    expect(plan.accept).toEqual([0, 3]);
    expect(plan.refused).toHaveLength(2);
    expect(plan.refused[0]).toContain("setup.exe");
    expect(plan.refused[1]).toBe("b.png: too many images");
  });

  it("the desktop window leaves drag and drop to the page, so dropped files arrive as files", () => {
    const conf = JSON.parse(readFileSync(join(__dirname, "../../src-tauri/tauri.conf.json"), "utf8")) as { app: { windows: { label: string; dragDropEnabled?: boolean }[] } };
    expect(conf.app.windows.find((w) => w.label === "main")?.dragDropEnabled).toBe(false);
  });
});

describe("Copy in answers", () => {
  it("splits an answer into text, code and tables", () => {
    const text = "Here is the list:\n\n| Sheet | Title |\n| --- | --- |\n| A-101 | Plan |\n\nRun this:\n```powershell\nGet-ChildItem\n```\nDone.";
    expect(splitBlocks(text)).toEqual([
      { kind: "text", text: "Here is the list:\n" },
      { kind: "table", rows: [["Sheet", "Title"], ["A-101", "Plan"]], markdown: "| Sheet | Title |\n| --- | --- |\n| A-101 | Plan |" },
      { kind: "text", text: "\nRun this:" },
      { kind: "code", lang: "powershell", code: "Get-ChildItem" },
      { kind: "text", text: "Done." },
    ]);
    expect(splitBlocks("No blocks here | just a pipe")).toEqual([{ kind: "text", text: "No blocks here | just a pipe" }]);
  });

  it("a table copies as cells for Excel and back to Markdown", () => {
    expect(rowsToTsv([["Sheet", "Title"], ["A-101", "Plan\tview"]])).toBe("Sheet\tTitle\r\nA-101\tPlan view");
    expect(rowsToMarkdown([["a", "b|c"]])).toBe("| a | b\\|c |\n| --- | --- |");
  });

  it("code blocks and tables have their Copy buttons", () => {
    expect(renderToStaticMarkup(<CodeBlock lang="ts" code="let a = 1;" />)).toMatch(/let a = 1;[\s\S]*Copy|Copy[\s\S]*let a = 1;/);
    expect(renderToStaticMarkup(<AnswerTable rows={[["Sheet"], ["A-101"]]} />)).toContain("Copy table");
    expect(renderToStaticMarkup(<CopyButton text="x" />)).toContain("Copy");
  });
});
