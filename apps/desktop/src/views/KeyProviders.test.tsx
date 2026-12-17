import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { KeyProviderDetail } from "./KeyProviders";

describe("an API-key provider's detail (U11: Remove asks once)", () => {
  it("offers Replace key and a plain Remove; the destructive Remove {name} shows only after the first press", () => {
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={{} as CoreClient}>
        <KeyProviderDetail kind="openai" connected onChange={() => {}} />
      </CoreContext.Provider>,
    );
    expect(html).toContain("Replace key");
    expect(html).toMatch(/<button[^>]*t3-btn--ghost[^>]*>Remove<\/button>/);
    expect(html).not.toContain("t3-btn--danger");
  });
});
