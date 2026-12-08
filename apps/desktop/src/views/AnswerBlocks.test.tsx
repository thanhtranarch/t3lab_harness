import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadLanguage, t, translate } from "../i18n";
import { CodeBlock } from "./AnswerBlocks";

const OPEN = t("artifact.openAs");
const open = () => Promise.resolve();
const html = (lang: string, onOpen = true) => renderToStaticMarkup(<CodeBlock lang={lang} code="x" {...(onOpen ? { onOpenArtifact: open } : {})} />);

describe("CodeBlock: Open as artifact (A16)", () => {
  it("shows the button for html, svg, mermaid, markdown and csv blocks", () => {
    for (const lang of ["html", "svg", "mermaid", "markdown", "csv", "MD", "htm"]) {
      const out = html(lang);
      expect(out, lang).toContain(OPEN);
      expect(out, lang).toContain(t("common.copy"));
    }
  });

  it("shows no button for other languages, a block with no language, or code", () => {
    for (const lang of ["", "ts", "python", "json", "xml", "code", "bash"]) expect(html(lang), lang).not.toContain(OPEN);
  });

  it("shows no button where the caller does not offer it (the artifact panel's source view)", () => {
    for (const lang of ["html", "svg", "mermaid", "markdown", "csv"]) expect(html(lang, false), lang).not.toContain(OPEN);
  });

  it("has a Vietnamese label", async () => {
    await loadLanguage("vi");
    expect(translate("vi", "artifact.openAs")).toBe("Mở thành artifact");
  });
});
