import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { SetupCheckRow } from "../core/shell";
import { setLanguagePref } from "../i18n";
import { SetupCheckTable, restartsCore } from "./SetupCheck";

afterEach(() => setLanguagePref("en", { remember: false }));

const rows: SetupCheckRow[] = [
  { id: "core", state: "fail", detail: "The Core stopped.", fix: "restartCore" },
  { id: "port", state: "skip", detail: null, fix: null },
  { id: "disk", state: "ok", detail: "20.0 GB", fix: null },
];

describe("Check set-up", () => {
  it("shows every check, with one Fix for the failed one only", () => {
    const html = renderToStaticMarkup(<SetupCheckTable rows={rows} busy={false} onFix={() => {}} />);
    expect(html).toContain("The Core stopped.");
    expect(html).toContain("Restart Core");
    expect(html).toContain("20.0 GB");
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it("is translated", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(renderToStaticMarkup(<SetupCheckTable rows={rows} busy={false} onFix={() => {}} />)).toContain("Khởi động lại Core");
  });

  it("knows which fixes start a new Core", () => {
    expect(restartsCore("restartCore")).toBe(true);
    expect(restartsCore("unblockNode")).toBe(true);
    expect(restartsCore("pairAgain")).toBe(false);
  });
});
