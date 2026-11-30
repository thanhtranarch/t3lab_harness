import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { ErrorBoundary, StartupError } from "./StartupError";

afterEach(() => setLanguagePref("en", { remember: false }));

describe("start-up error screen", () => {
  it("says the Core did not start, shows the reason and offers a restart", () => {
    const html = renderToStaticMarkup(<StartupError kind="core" detail={"The Core stopped before it was ready (exit code: 1).\n\nLast lines from the Core:\nError: EACCES"} />);
    expect(html).toContain("The Core did not start");
    expect(html).toContain("Error: EACCES");
    expect(html).toContain("Start the Core again");
    expect(html).toContain('role="alert"');
  });

  it("is translated", async () => {
    await setLanguagePref("vi", { remember: false });
    const html = renderToStaticMarkup(<StartupError kind="ui" detail="TypeError: x" />);
    expect(html).toContain("Cửa sổ ứng dụng gặp lỗi");
    expect(html).toContain("Tải lại cửa sổ");
  });

  it("the boundary shows the screen instead of an empty window", () => {
    const state = ErrorBoundary.getDerivedStateFromError(new TypeError("cannot read x"));
    expect(state.error).toContain("TypeError: cannot read x");
    const b = new ErrorBoundary({ children: null });
    b.state = state;
    expect(renderToStaticMarkup(<>{b.render()}</>)).toContain("The app window hit an error");
  });
});
